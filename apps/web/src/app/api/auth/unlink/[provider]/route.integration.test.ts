import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import { closePrisma, prisma, toPrismaDateTime } from "@asm/db";
import { NextRequest } from "next/server";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run account unlink tests with bun run test --integration.");
}

const mockGetSession = mock();
let userId: string;
let googleId: string;
const fetchMock = mock();

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: mockGetSession,
}));

const originalFetch = globalThis.fetch;
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
});
afterAll(closePrisma);

const { POST } = await import("./route");

const googleContext = { params: Promise.resolve({ provider: "google" }) };

describe("POST /api/auth/unlink/:provider", () => {
  beforeEach(async () => {
    mockGetSession.mockReset();
    fetchMock.mockReset();

    userId = crypto.randomUUID();
    googleId = crypto.randomUUID();
    await prisma.orm.public.Users.create({
      displayName: "Unlink fixture",
      email: `${userId}@example.test`,
      googleId,
      id: userId,
      username: userId,
    });
    globalThis.fetch = fetchMock;
    mockGetSession.mockResolvedValue({ user: { id: userId } });
    fetchMock
      .mockResolvedValueOnce(
        Response.json([{ id: "account-1", providerId: "google" }])
      )
      .mockResolvedValueOnce(Response.json({ status: true }));
  });

  test("an unlink racing deletion cannot restore a remaining Google subject", async () => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(
        Response.json([
          { id: "account-1", providerId: "google", accountId: googleId },
          {
            id: "account-2",
            providerId: "google",
            accountId: crypto.randomUUID(),
          },
        ])
      )
      .mockImplementationOnce(async () => {
        await prisma.orm.public.Users.where({ id: userId }).updateFirst({
          accountDeletionAcceptedAt: toPrismaDateTime(new Date()),
          googleId: null,
        });
        return Response.json({ status: true });
      });
    const result = await POST(
      new NextRequest("http://localhost/api/auth/unlink/google", {
        method: "POST",
      }),
      googleContext
    );
    expect(result.status).toBe(200);
    expect(await prisma.orm.public.Users.first({ id: userId })).toMatchObject({
      googleId: null,
    });
  });

  test("requires an authenticated session", async () => {
    mockGetSession.mockResolvedValue(null);

    const response = await POST(
      new NextRequest("http://localhost/api/auth/unlink/google", {
        method: "POST",
      }),
      googleContext
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await prisma.orm.public.Users.first({ id: userId })).toMatchObject({
      googleId,
    });
  });

  test("clears the mirrored provider id only after Better Auth unlinks", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/auth/unlink/google", {
        method: "POST",
      }),
      googleContext
    );

    expect(response.status).toBe(200);
    expect(await prisma.orm.public.Users.first({ id: userId })).toMatchObject({
      googleId: null,
    });
  });

  test("preserves the provider ID if the upstream unlink fails", async () => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        Response.json([{ id: "account-1", providerId: "google" }])
      )
      .mockResolvedValueOnce(
        Response.json({ message: "Provider refused unlink" }, { status: 409 })
      );
    const response = await POST(
      new NextRequest("http://localhost/api/auth/unlink/google", {
        method: "POST",
      }),
      googleContext
    );
    expect(response.status).toBe(409);
    expect(await prisma.orm.public.Users.first({ id: userId })).toMatchObject({
      googleId,
    });
  });
});
