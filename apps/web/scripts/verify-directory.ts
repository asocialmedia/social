import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { decodeJwt } from "jose";

import {
  createSigningKey,
  signCommand,
} from "../src/lib/messages/secure/device-proof";
import {
  directoryLabel,
  verifyDirectory,
} from "../src/lib/messages/secure/directory";
import { privateRequest } from "../src/lib/messages/secure/transport";
import { directoryHeader } from "../src/lib/messages/secure/witness";

const root = await mkdtemp(path.join(tmpdir(), "asm-directory-"));
const secret = () => randomBytes(32).toString("hex");
const relay = secret();
const journal = secret();
const gateway = secret();
const signer = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pin = JSON.stringify(signer.publicKey.export({ format: "jwk" }));
const key = path.join(root, "signing.pem");
const children = new Set<{ kill: () => void; exited: Promise<unknown> }>();
async function start(service: string, env: Record<string, string>) {
  const processHandle = spawn(`.cache/cargo/debug/asm-${service}`, {
    env: {
      NODE_ENV: "test",
      ASM_PRIVATE_TRANSPORT: process.env.ASM_PRIVATE_TRANSPORT,
      ...env,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(processHandle, "exit");
  const child = { kill: () => processHandle.kill(), exited };
  children.add(child);
  const [value] = await Promise.race([
    once(processHandle.stdout, "data"),
    exited,
  ]);
  const line = String(value).trim();
  if (process.env.ASM_PRIVATE_TRANSPORT === "unix") {
    assert.equal(line, "unix");
    return { child, port: service === "relay" ? "9781" : "9782" };
  }
  assert.match(line, /^127\.0\.0\.1:\d+$/u);
  return { child, port: line.slice(10) };
}
try {
  await writeFile(
    key,
    signer.privateKey.export({ format: "pem", type: "pkcs8" }),
    { mode: 0o600 }
  );
  const server = await start("relay", {
    ASM_RELAY_DB: path.join(root, "relay.db"),
    ASM_RELAY_PORT: "0",
    ASM_RELAY_TOKEN: relay,
    ASM_RELAY_JOURNAL_TOKEN: journal,
  });
  const auditDir = path.join(root, "proofs");
  await mkdir(auditDir);
  const witness = await start("directory", {
    ASM_DIRECTORY_AUDIT_DIR: auditDir,
    ASM_DIRECTORY_PORT: "0",
    ASM_DIRECTORY_TOKEN: gateway,
    ASM_DIRECTORY_DB: path.join(root, "witness.db"),
    ASM_DIRECTORY_SIGNING_KEY_FILE: key,
    ASM_DIRECTORY_VRF: secret(),
    ASM_RELAY_PORT: server.port,
    ASM_RELAY_JOURNAL_TOKEN: journal,
  });
  process.env.ASM_DIRECTORY_TOKEN = gateway;
  process.env.ASM_DIRECTORY_PORT = witness.port;
  const owner = "alice";
  const device = {
    device: "test",
    key: randomBytes(32).toString("base64url"),
    fingerprint: secret(),
  };
  const signed = await signCommand(
    await createSigningKey(),
    owner,
    device.device,
    "room",
    { op: "devices", owner }
  );
  const nonce = decodeJwt(signed).jti;
  assert.ok(nonce);
  const get = () => directoryHeader(owner, nonce, relay);
  const send = async (command: object) => {
    const response = await privateRequest("relay", Number(server.port), {
      signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${relay}` },
      body: JSON.stringify({
        actor: owner,
        room: "room",
        command,
        proof: {
          device: device.device,
          key: device.key,
          nonce: crypto.randomUUID(),
        },
      }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const denied = await privateRequest("directory", Number(witness.port), {
    signal: AbortSignal.timeout(5000),
    headers: {
      authorization: `Bearer ${journal}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ label: await directoryLabel(owner), nonce }),
  });
  assert.equal(denied.status, 401);
  await assert.rejects(get());
  await send({ op: "enroll", fingerprint: device.fingerprint });
  assert.deepEqual(await send({ op: "devices", owner }), { devices: [device] });
  const proof = await get();
  const first = await verifyDirectory(pin, proof, signed, owner, [device]);
  assert.ok(first);
  if (process.env.ASM_NATIVE_BINARY) {
    const native = spawn(process.env.ASM_NATIVE_BINARY, {
      env: { ...process.env, ASM_VERIFY_DIRECTORY: "1" },
      stdio: ["pipe", "inherit", "inherit"],
    });
    const done = once(native, "exit");
    const rows = JSON.stringify([
      [device.device, device.key, device.fingerprint],
    ]);
    native.stdin.end([pin, proof, signed, owner, rows, first, ""].join("\n"));
    const [status] = await done;
    assert.equal(status, 0);
    console.log("Kotlin verified Rust evidence and rejected substitutions");
  }
  await assert.rejects(verifyDirectory(pin, proof, signed, "bob", [device]));
  await assert.rejects(verifyDirectory(pin, proof, signed, owner, []));
  await assert.rejects(
    verifyDirectory(
      pin,
      proof,
      await signCommand(await createSigningKey(), owner, "test", "room", {}),
      owner,
      [device]
    )
  );
  await send({ op: "revoke", device: device.device });
  const last = await verifyDirectory(pin, await get(), signed, owner, []);
  assert.ok(last);
  const audit = (before: string, after: string) =>
    promisify(execFile)(
      ".cache/cargo/debug/asm-directory",
      ["audit", auditDir, before, after],
      { env: { NODE_ENV: "test" } }
    );
  await audit(first, last);
  await assert.rejects(audit(last, first));
  server.child.kill();
  await server.child.exited;
  await assert.rejects(get());
  console.log("Directory verification passed");
} finally {
  for (const child of children) {
    child.kill();
  }
  await Promise.all([...children].map((child) => child.exited));
  await rm(root, { recursive: true, force: true });
}
