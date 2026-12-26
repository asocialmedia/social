import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { closePrisma, prisma, redis, toPrismaDateTime } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run signup tests with bun run test --integration.");
}

mock.module("@/auth/config", () => ({
  auth: {
    api: { createVerificationOTP: () => Promise.resolve("123456") },
    $context: Promise.resolve({
      secretConfig: "fixture-secret-for-signup-protection",
    }),
  },
}));
mock.module("@/email/service", () => ({
  sendPasswordResetEmail: () => ({ success: true }),
  sendVerificationEmail: () => ({ success: true }),
  sendVerificationOTP: () => ({ success: true }),
  validateEmailServiceConfig: () => ({ valid: true }),
}));
mock.module("@asm/auth", () => ({
  validateEmailAdvanced: () => Promise.resolve({ isValid: true }),
}));

const { signupRouter } = await import("./index");
const tables = prisma.orm.public;
const invalid = { error: "invalid-otp", success: false } as const;
let email: string;
let lookalike: string;
let username: string;
let token: string;
const ip = "203.0.113.7";
const identifier = (address: string) => `email-verification-otp-${address}`;
const failure = () => `rate:signup:verifyfail:${email}`;
const pendingEmail = () => `pending-signup:email:${email}`;
const pendingToken = () => `pending-signup:${token}`;

beforeEach(() => {
  token = crypto.randomUUID();
  username = `signup-${token.slice(0, 12)}`;
  email = `first_last-${token}@example.test`;
  lookalike = email.replace("_", "x");
});

afterEach(async () => {
  await tables.Users.where((row) =>
    row.email.in([email, lookalike])
  ).deleteAndCount();
  await tables.Verification.where((row) =>
    row.identifier.in([identifier(email), identifier(lookalike), email])
  ).deleteAndCount();
  const rateKeys = ["global", "start", "verify"].flatMap((scope) => [
    `rate:signup:${scope}:email:${email}`,
    `rate:signup:${scope}:ip:${ip}`,
  ]);
  await redis.del(...rateKeys, failure(), pendingEmail(), pendingToken());
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function caller() {
  return signupRouter.createCaller({
    req: new Request("http://localhost/api/trpc/pendingSignupVerify", {
      headers: { "cf-connecting-ip": ip },
    }),
    resHeaders: new Headers(),
    session: null,
    user: null,
  } as Parameters<typeof signupRouter.createCaller>[0]);
}
const verify = (otp: string) =>
  caller().pendingSignupVerify({ email, otp, otpVerified: true });

function seedCode(
  address = email,
  value = "123456",
  expiresIn = 300_000,
  name = identifier(address)
) {
  return tables.Verification.create({
    expiresAt: toPrismaDateTime(new Date(Date.now() + expiresIn)),
    identifier: name,
    value: `${value}:0`,
  });
}

async function pending() {
  await redis.mset(
    pendingEmail(),
    token,
    pendingToken(),
    JSON.stringify({
      displayName: "Signup fixture",
      email,
      password: "fixture-password",
      passwordHash: "fixture-scrypt-hash",
      username,
    })
  );
}

test("a wrong code increments the expiring counter once and leaves the live OTP below the threshold", async () => {
  const code = await seedCode();
  expect(await verify("000000")).toEqual(invalid);
  expect(await redis.get(failure())).toBe("1");
  expect(await redis.ttl(failure())).toBeGreaterThan(0);
  expect(
    await tables.Verification.where({ id: code.id }).first()
  ).not.toBeNull();
});

test("guesses without a live OTP do not spend the failure budget", async () => {
  expect(await verify("000000")).toEqual(invalid);
  expect(await redis.get(failure())).toBeNull();
});

test("an underscored email cannot use a lookalike account's code", async () => {
  const other = await seedCode(lookalike);
  await pending();
  expect(await verify("123456")).toEqual(invalid);
  expect(await tables.Users.first({ email })).toBeNull();
  expect(
    await tables.Verification.where({ id: other.id }).first()
  ).not.toBeNull();
  expect(await redis.get(failure())).toBeNull();
});

test.each([4, 5])(
  "at failure count %i consumes current and legacy OTPs while keeping lookalike OTPs",
  async (failures) => {
    const [code, other, legacy] = await Promise.all([
      seedCode(),
      seedCode(lookalike),
      seedCode(email, "123456", 300_000, email),
    ]);
    await redis.set(failure(), failures);
    await pending();
    expect(await verify(failures === 4 ? "000000" : "123456")).toEqual(invalid);
    expect(await redis.get(failure())).toBe("5");
    expect(await tables.Verification.where({ id: code.id }).first()).toBeNull();
    expect(
      await tables.Verification.where({ id: legacy.id }).first()
    ).toBeNull();
    expect(
      await tables.Verification.where({ id: other.id }).first()
    ).not.toBeNull();
    expect(await tables.Users.first({ email })).toBeNull();
  }
);

test("a correct code still works after a wrong guess and consumes pending state and OTP", async () => {
  const code = await seedCode();
  await pending();
  expect(await verify("000000")).toEqual(invalid);
  expect(await verify("123456")).toMatchObject({ email, success: true });
  expect(await redis.get(failure())).toBeNull();
  expect(await redis.get(pendingToken())).toBeNull();
  expect(await tables.Verification.where({ id: code.id }).first()).toBeNull();
});

test("deletes expired verification records while keeping a live code", async () => {
  const [expired, alive] = await Promise.all([
    seedCode(email, "111111", -5000),
    seedCode(),
  ]);
  expect(await verify("000000")).toEqual(invalid);
  expect(
    await tables.Verification.where({ id: expired.id }).first()
  ).toBeNull();
  expect(
    await tables.Verification.where({ id: alive.id }).first()
  ).not.toBeNull();
});

test("creates one verified user and exactly one canonical credential account", async () => {
  await seedCode();
  await pending();
  await redis.set(failure(), 2);
  const outcome = await verify("123456");
  expect(outcome).not.toHaveProperty("password");
  expect(outcome).toMatchObject({
    email,
    success: true,
  });
  const user = await tables.Users.first({ email });
  if (!user) {
    throw new Error("User was not persisted");
  }
  expect(user.emailVerified).toBe(true);
  expect(await tables.Accounts.where({ userId: user.id }).all()).toEqual([
    expect.objectContaining({
      accountId: user.id,
      issuer: "local:credential",
      password: "fixture-scrypt-hash",
      providerId: "credential",
      userId: user.id,
    }),
  ]);
});

test.each(["credential", "google"])(
  "directs an existing %s account to login",
  async (providerId) => {
    const user = await tables.Users.create({
      displayName: "Existing fixture",
      email,
      passwordHash: providerId === "credential" ? "fixture-scrypt-hash" : null,
      username: `old-${username}`,
    });
    await tables.Accounts.create({
      accountId: user.id,
      providerId,
      userId: user.id,
    });
    const result = await caller().pendingSignupStart({
      displayName: "New signup",
      email,
      password: "SecureFixturePassword#1",
      username,
    });
    expect(result).toEqual({
      error: "user-exists",
      message:
        "An account with this email or username already exists. Try logging in or use Forgot Password.",
      success: false,
    });
    expect(await redis.get(pendingEmail())).toBeNull();
  }
);

test("signup links can sign in with encrypted pending data", async () => {
  const password = "Fixture-Link-Password-123";
  const range = spyOn(globalThis, "fetch").mockResolvedValue(new Response(""));
  try {
    expect(
      await caller().pendingSignupStart({
        displayName: "Link fixture",
        email,
        password,
        username,
      })
    ).toMatchObject({ success: true });
    const pendingId = await redis.get(pendingEmail());
    if (!pendingId) {
      throw new Error("Missing pending signup");
    }
    token = pendingId;
    const raw = await redis.get(pendingToken());
    expect(raw).not.toContain(password);
    expect(raw).toContain("encryptedPassword");
    expect(await caller().pendingSignupVerify({ token })).toMatchObject({
      email,
      password,
      success: true,
    });
  } finally {
    range.mockRestore();
  }
});
