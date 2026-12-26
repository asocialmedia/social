import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  Decrypter,
  generateIdentity,
  identityToRecipient,
} from "age-encryption";
import { chromium } from "playwright-core";

import { verifyNative } from "./native-fixture.mjs";
import { startRelay } from "./relay-fixture.mjs";

const clearDelivered = async (tab) => {
  await tab.getByText("Manage relay copies", { exact: true }).click();
  const clear = tab.getByRole("button", { name: "Clear delivered copies" });
  await clear.click();
  await tab.getByText("Removed 1 from the relay.", { exact: true }).waitFor();
  await clear.click();
  await tab
    .getByText("No delivered copies left to remove.", { exact: true })
    .waitFor();
};

const engine = new URL(".", import.meta.resolve("@wireapp/core-crypto"));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? undefined,
});
let relay;
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  if (process.env.ASM_RELAY_BINARY) {
    relay = await startRelay(process.env.ASM_RELAY_BINARY);
    await page.exposeFunction("relayPrekey", relay.prekey);
    await page.exposeFunction("deliver", relay.deliver);
  }
  const files = new Map();
  await Promise.all(
    ["corecrypto.js", "worker.js", "core_crypto_ffi.wasm"].map(async (name) => {
      files.set(`/${name}`, await readFile(new URL(name, engine)));
    })
  );
  for (const name of [
    "device-dialog-fixture",
    "archive-fixture",
    "checkpoint",
    "device-proof",
    "roster",
    "device",
    "direct",
    "group",
    "attachment",
    "preview",
    "enrollment",
    "session-storage",
    "legacy-fixture",
  ]) {
    const path = fileURLToPath(
      new URL(
        name.endsWith("-fixture")
          ? `./${name}.${["archive-fixture", "legacy-fixture"].includes(name) ? "ts" : "tsx"}`
          : `../src/lib/messages/secure/${name}.ts`,
        import.meta.url
      )
    );
    files.set(
      `/${name}.js`,
      execFileSync(
        "bun",
        [
          "build",
          "--target",
          "browser",
          "--format",
          "esm",
          "--define",
          "process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY=undefined",
          "--external",
          "@wireapp/core-crypto",
          path,
        ],
        { maxBuffer: 4_000_000 }
      )
    );
  }
  const { groupRoom } = await import(
    `data:text/javascript;base64,${files.get("/roster.js").toString("base64")}`
  );
  const proofBundle = files.get("/device-proof.js").toString("base64");
  const { verifyCommand } = await import(
    `data:text/javascript;base64,${proofBundle}`
  );
  if (process.env.ASM_SECURE_BUNDLE && relay) {
    const { verifyBundle } = await import("./verify-device-bundle.mjs");
    await verifyBundle(
      browser,
      relay,
      verifyCommand,
      process.env.ASM_SECURE_BUNDLE
    );
  }
  let relayRequests = 0;
  const approvalActions = [];
  let signedIn = "owner";
  let deferredProof;
  let retriedClear = false;
  let loseAcknowledgment = true;
  let pauseBatch = false;
  const staged = Promise.withResolvers();
  const revoked = Promise.withResolvers();
  const uploaded = [];
  const filename = "private-fixture-image.png";
  if (relay) {
    await page.exposeFunction("switchAccount", (actor) => {
      signedIn = actor;
    });
  }
  const handleRequest = async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://fixture.invalid") {
      return route.abort();
    }
    if (
      relay &&
      [
        "/api/messages/conversations/dialog-room/secure",
        "/api/messages/conversations/dialog-den/secure",
        `/api/messages/conversations/thread_${"a".repeat(48)}/secure`,
        "/api/messages/conversations/continuity/secure",
        "/api/messages/conversations/den-fixture/secure",
      ].includes(url.pathname)
    ) {
      relayRequests += 1;
      const actor = signedIn;
      const room = url.pathname.split("/").at(-2);
      const verified = await verifyCommand(
        route.request().postDataJSON(),
        actor,
        room
      );
      if (!verified) {
        return route.fulfill({ status: 403 });
      }
      if (room === "dialog-room") {
        if (verified.command.op === "deliveryConsent") {
          assert.equal(verified.command.membershipSeq, 0);
          assert.equal(verified.command.version, 1);
          approvalActions.push(verified.command.action);
          const mine = verified.command.action === "approve";
          return route.fulfill({
            json: { version: 0, approved: mine ? 1 : 0, required: 2, mine },
          });
        }
        if (!retriedClear && verified.command.op === "clearDelivered") {
          if (!deferredProof) {
            deferredProof = verified.proof.nonce;
            return route.fulfill({
              status: 429,
              headers: { "retry-after": "1" },
              body: "",
            });
          }
          assert.equal(verified.proof.nonce, deferredProof);
          retriedClear = true;
        }
        if (pauseBatch && verified.command.op === "append") {
          pauseBatch = false;
          staged.resolve();
          await revoked.promise;
        }
        assert.equal(JSON.stringify(verified).includes(filename), false);
        if (verified.command.op === "upload") {
          const { part, index, data } = verified.command.chunk;
          uploaded.push({ part, index });
          assert.equal(
            Buffer.from(data, "base64url")
              .subarray(1, 4)
              .equals(Buffer.from("PNG")),
            false,
            "unexpected image header"
          );
        }
      }
      const { group: scope, ...signed } = verified;
      const result = await relay.signed(
        actor,
        scope ? await groupRoom(room, scope) : room,
        signed
      );
      if (
        room === "continuity" &&
        verified.command.op === "append" &&
        result.status === 200 &&
        loseAcknowledgment
      ) {
        loseAcknowledgment = false;
        return route.abort("connectionreset");
      }
      return route.fulfill(result);
    }
    if (url.pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: '<script type="importmap">{"imports":{"@wireapp/core-crypto":"/corecrypto.js"}}</script>',
      });
    }
    const body = files.get(url.pathname);
    if (!body) {
      return route.abort();
    }
    return route.fulfill({
      contentType: url.pathname.endsWith(".wasm")
        ? "application/wasm"
        : "text/javascript",
      body,
    });
  };
  await context.route("**/*", handleRequest);
  await page.goto("https://fixture.invalid/");
  page.setDefaultTimeout(15_000);
  if (process.env.ASM_NATIVE_BINARY) {
    await verifyNative(
      page,
      process.env.ASM_NATIVE_BINARY,
      verifyCommand,
      relay
    );
  }
  if (relay) {
    signedIn = "dialog-user";
    const openDialog = async (hash = "") => {
      const isolated = await browser.newContext();
      await isolated.route("**/*", handleRequest);
      const tab = await isolated.newPage();
      tab.setDefaultTimeout(6000);
      await tab.goto(`https://fixture.invalid/${hash}`);
      await tab.evaluate(() => import("/device-dialog-fixture.js"));
      await tab
        .getByRole("button", { name: "Manage encrypted devices" })
        .click();
      await tab
        .getByRole("button", { name: "Set up or open this browser" })
        .click();
      return tab;
    };
    const primary = await openDialog();
    await primary.getByText("This browser", { exact: true }).waitFor();
    const secondary = await openDialog();
    const code = await secondary
      .getByLabel("This browser’s linking code")
      .inputValue();
    await primary
      .getByPlaceholder("Paste the code from your other device")
      .fill(code);
    await primary.getByRole("button", { name: "Approve device" }).click();
    await primary.getByText(/Approved for five minutes/u).waitFor();
    await secondary.getByRole("button", { name: "Refresh devices" }).click();
    await secondary.getByText("This browser", { exact: true }).waitFor();
    await primary.getByRole("button", { name: "Open private test" }).click();
    const senderCode = await primary
      .getByLabel("My verification code")
      .inputValue();
    signedIn = "dialog-peer";
    const partner = await openDialog("#peer");
    await partner.getByRole("button", { name: "Open private test" }).click();
    const recipientCode = await partner
      .getByLabel("My verification code")
      .inputValue();
    await partner.getByLabel("Peer verification code").fill(senderCode);
    await partner.getByRole("button", { name: "Verify peer device" }).click();
    await partner.getByLabel("Private message", { exact: true }).waitFor();
    signedIn = "dialog-user";
    await primary.getByLabel("Peer verification code").fill(recipientCode);
    await primary.getByRole("button", { name: "Verify peer device" }).click();
    await primary
      .getByLabel("Private message", { exact: true })
      .fill("first private message");
    const choose = (name) =>
      primary.getByRole("button", { name, exact: true }).click();
    await choose("Check delivery mode");
    await choose("Allow private delivery only");
    await choose("Cancel");
    assert.deepEqual(approvalActions, ["status"]);
    await choose("Allow private delivery only");
    await choose("Confirm permanent switch");
    await choose("Withdraw approval");
    await primary.getByText(/0 of 2 approved/).waitFor();
    assert.deepEqual(approvalActions, ["status", "approve", "withdraw"]);
    const source = await primary.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext("2d");
      const pixels = ctx.createImageData(512, 512);
      for (let offset = 0; offset < pixels.data.length; offset += 65_536) {
        crypto.getRandomValues(pixels.data.subarray(offset, offset + 65_536));
      }
      ctx.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/png").split(",").at(-1);
    });
    const original = Buffer.from(source, "base64");
    assert.ok(original.length > 524_288);
    await primary.getByLabel(/Attach a private file/u).setInputFiles({
      name: filename,
      mimeType: "image/png",
      buffer: original,
    });
    await primary.getByRole("button", { name: "Send privately" }).click();
    await primary
      .getByRole("list")
      .getByText("first private message", { exact: true })
      .waitFor();
    signedIn = "dialog-peer";
    await partner.getByRole("button", { name: "Refresh messages" }).click();
    await partner
      .getByRole("list")
      .getByText("first private message", { exact: true })
      .waitFor();
    assert.ok(
      uploaded.some((chunk) => chunk.part === "file" && chunk.index === 1)
    );
    assert.ok(uploaded.some((chunk) => chunk.part === "thumbnail"));
    const checkAttachment = async (tab) => {
      await tab.getByRole("button", { name: "Show preview" }).click();
      await tab.getByLabel("Decrypted preview").waitFor();
      const download = tab.waitForEvent("download");
      await tab.getByRole("button", { name: `Download ${filename}` }).click();
      const saved = await download;
      assert.equal(saved.suggestedFilename(), filename);
      const actual = await readFile(await saved.path());
      assert.ok(actual.equals(original));
      await saved.delete();
    };
    await clearDelivered(partner);
    assert.equal(retriedClear, true);
    await checkAttachment(partner);
    await partner
      .getByLabel("Private message", { exact: true })
      .fill("private reply");
    await partner.getByRole("button", { name: "Send privately" }).click();
    await partner
      .getByRole("list")
      .getByText("private reply", { exact: true })
      .waitFor();
    signedIn = "dialog-user";
    const oldPin = await primary.evaluate(
      async ({ senderCode: sender, recipientCode: recipient }) => {
        const { clearSessionStorage } = await import("/session-storage.js");
        const { owner, device, room, peer } = JSON.parse(sender);
        const name = JSON.stringify([
          "asm-direct-pin-v1",
          owner,
          device,
          room,
          peer,
        ]);
        const key = [owner, device, 0, name];
        const { promise, resolve, reject } = Promise.withResolvers();
        const open = indexedDB.open("asm-secure-local-history-v1");
        open.addEventListener("success", () => {
          const db = open.result;
          const tx = db.transaction("lines", "readwrite");
          const store = tx.objectStore("lines");
          const record = store.get(key);
          record.addEventListener("success", () => {
            if (
              !record.result?.ciphertext ||
              localStorage.getItem(name) !== null
            ) {
              tx.abort();
            } else {
              store.delete(key);
            }
          });
          tx.addEventListener("complete", () => {
            db.close();
            resolve();
          });
          tx.addEventListener("abort", () =>
            reject(new Error("Missing encrypted verification"))
          );
        });
        open.addEventListener("error", () => reject(open.error));
        await promise;
        localStorage.setItem(name, recipient);
        localStorage.setItem("draft", "secret");
        localStorage.setItem("asm_msg_secret_older", "old-device-secret");
        localStorage.setItem("asm:privacy:recommendations", "off");
        sessionStorage.setItem("secret", "temporary");
        await clearSessionStorage();
        if (
          localStorage.getItem(name) !== recipient ||
          localStorage.getItem("draft") !== null ||
          localStorage.getItem("asm_msg_secret_older") !== null ||
          sessionStorage.length ||
          localStorage.getItem("asm:privacy:recommendations") !== "off"
        ) {
          throw new Error("Failed sign-out cleanup");
        }
        return name;
      },
      { senderCode, recipientCode }
    );
    await primary.reload();
    await primary.evaluate(async () => {
      const { getStoredAccountSecret, discardLegacyVerifier } =
        await import("/legacy-fixture.js");
      if (
        (await getStoredAccountSecret("other")) !== null ||
        (await getStoredAccountSecret("older")) !== "old-device-secret"
      ) {
        throw new Error("Lost verifier after sign-out");
      }
      await discardLegacyVerifier("older");
      if ((await getStoredAccountSecret("older")) !== null) {
        throw new Error("Verifier remained after migration");
      }
    });
    await primary.evaluate(() => import("/device-dialog-fixture.js"));
    await primary
      .getByRole("button", { name: "Manage encrypted devices" })
      .click();
    await primary
      .getByRole("button", { name: "Set up or open this browser" })
      .click();
    await primary.getByRole("button", { name: "Open private test" }).click();
    await primary
      .getByRole("list")
      .getByText("private reply", { exact: true })
      .waitFor();
    await primary
      .getByRole("list")
      .getByText("first private message", { exact: true })
      .waitFor();
    await checkAttachment(primary);
    assert.equal(
      await primary.evaluate((name) => localStorage.getItem(name), oldPin),
      null
    );
    console.log(
      "Private multi-chunk image and separately encrypted preview passed on recipient and reloaded sender"
    );
    await primary.getByLabel("Search this device").fill("reply");
    await primary
      .getByRole("list")
      .getByText("first private message", { exact: true })
      .waitFor({ state: "detached" });
    await primary
      .getByRole("list")
      .getByText("private reply", { exact: true })
      .waitFor();
    const secret = await generateIdentity();
    const destination = await identityToRecipient(secret);
    const captureExport = (tab = primary) =>
      tab.evaluate(() => {
        const output = Promise.withResolvers();
        window.exported = output.promise;
        const received = [];
        window.showSaveFilePicker = () =>
          Promise.resolve({
            createWritable: () =>
              Promise.resolve(
                new WritableStream({
                  write(chunk) {
                    received.push(...chunk);
                  },
                  close() {
                    output.resolve(received);
                  },
                })
              ),
          });
      });
    await captureExport();
    await primary.getByText("Export my local history", { exact: true }).click();
    await primary.getByLabel("Age public recipient").fill(destination);
    await primary
      .getByRole("button", { name: "Save encrypted history" })
      .click();
    const encryptedCopy = await primary.evaluate(() => window.exported);
    const decryptor = new Decrypter();
    decryptor.addIdentity(secret);
    const exported = new TextDecoder().decode(
      await decryptor.decrypt(Uint8Array.from(encryptedCopy))
    );
    assert.deepEqual(
      exported
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line).text),
      ["private reply", "first private message"]
    );
    console.log(
      "Browser export decrypted with the recipient key and included history outside current search"
    );
    const viewer = await browser.newPage();
    await viewer.route("**/*", handleRequest);
    await viewer.goto("https://fixture.invalid/#transfer");
    await viewer.evaluate(() => import("/device-dialog-fixture.js"));
    await viewer.getByText("Receive an encrypted chat archive").click();
    await viewer.getByText("Create temporary key").click();
    const receiver = await viewer.locator("code").textContent();
    await captureExport();
    await primary.getByLabel("Age public recipient").fill(receiver);
    await primary
      .getByRole("button", { name: "Save encrypted history" })
      .click();
    const transferred = await primary.evaluate(() => window.exported);
    const selectFile = (bytes) =>
      viewer.getByLabel("View a private text export here").setInputFiles({
        name: "copy.age",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(bytes),
      });
    await selectFile(encryptedCopy);
    await viewer.getByRole("alert").waitFor();
    await selectFile(transferred);
    await viewer.getByText("first private message", { exact: true }).waitFor();
    await viewer.getByText("private reply", { exact: true }).waitFor();
    await viewer.getByText("Close history").click();
    await viewer
      .getByText("private reply", { exact: true })
      .waitFor({ state: "detached" });
    await viewer.close();
    console.log(
      "Separate profile rejected wrong recipient and viewed transferred private history"
    );
    await secondary.getByRole("button", { name: "Open private test" }).click();
    const linkedCode = await secondary
      .getByLabel("My verification code")
      .inputValue();
    const pairMore = async (tab, other) => {
      await tab
        .getByRole("button", { name: "Manage verified browsers" })
        .click();
      const input = tab.getByLabel("Peer verification code");
      assert.equal(await input.inputValue(), other);
      await input.fill([other, linkedCode].join("\n"));
      await tab.getByRole("button", { name: "Verify peer device" }).click();
      await tab.getByLabel("Private message", { exact: true }).waitFor();
    };
    await pairMore(primary, recipientCode);
    await secondary
      .getByLabel("Peer verification code")
      .fill([senderCode, recipientCode].join("\n"));
    await secondary.getByRole("button", { name: "Verify peer device" }).click();
    await secondary.getByLabel("Private message", { exact: true }).waitFor();
    assert.equal(
      await secondary.getByText("private reply", { exact: true }).count(),
      0
    );
    signedIn = "dialog-peer";
    await pairMore(partner, senderCode);
    await partner
      .getByLabel("Private message", { exact: true })
      .fill("both browsers");
    await partner.getByRole("button", { name: "Send privately" }).click();
    await partner
      .getByRole("list")
      .getByText("both browsers", { exact: true })
      .waitFor();
    signedIn = "dialog-user";
    await primary.getByLabel("Search this device").fill("");
    await Promise.all([refreshCopy(primary), refreshCopy(secondary)]);
    await secondary
      .getByLabel("Private message", { exact: true })
      .fill("linked reply");
    await secondary.getByRole("button", { name: "Send privately" }).click();
    await secondary
      .getByRole("list")
      .getByText("linked reply", { exact: true })
      .waitFor();
    await primary.getByRole("button", { name: "Refresh messages" }).click();
    await primary
      .getByRole("list")
      .getByText("linked reply", { exact: true })
      .waitFor();
    signedIn = "dialog-peer";
    await partner.getByRole("button", { name: "Refresh messages" }).click();
    await partner
      .getByRole("list")
      .getByText("linked reply", { exact: true })
      .waitFor();
    signedIn = "dialog-user";
    await primary.getByRole("button", { name: "Refresh devices" }).click();
    pauseBatch = true;
    await primary
      .getByLabel("Private message", { exact: true })
      .fill("interrupted by revocation");
    await primary.getByRole("button", { name: "Send privately" }).click();
    await staged.promise;
    await primary.getByRole("button", { name: "Revoke", exact: true }).click();
    await primary.getByRole("button", { name: "Confirm revocation" }).click();
    await primary
      .getByText("Linked device", { exact: true })
      .waitFor({ state: "detached" });
    revoked.resolve();
    await primary.getByText(/Couldn’t finish/u).waitFor();
    await secondary.getByRole("button", { name: "Refresh devices" }).click();
    await secondary.getByText(/needs approval or has been revoked/u).waitFor();
    await secondary.context().close();
    await primary.getByRole("button", { name: "Refresh messages" }).click();
    await primary.getByText(/A device changed/u).waitFor();
    const afterChange = relayRequests;
    await primary.getByText("Read saved text", { exact: true }).click();
    const localCopy = primary.getByLabel("Saved private text");
    await localCopy.getByText("linked reply", { exact: true }).waitFor();
    assert.equal(await primary.getByText("Send privately").count(), 0);
    assert.equal(await localCopy.getByText(/Download/u).count(), 0);
    await localCopy.getByLabel("Search this device").fill("linked");
    await localCopy
      .getByText("private reply", { exact: true })
      .waitFor({ state: "detached" });
    await localCopy.getByText("linked reply", { exact: true }).waitFor();
    await captureExport();
    await localCopy.getByText("Export my local history").click();
    await localCopy.getByLabel("Age public recipient").fill(destination);
    await localCopy.getByText("Save encrypted history").click();
    const backup = await primary.evaluate(() => window.exported);
    const reader = new Decrypter();
    reader.addIdentity(secret);
    const savedText = new TextDecoder().decode(
      await reader.decrypt(Uint8Array.from(backup))
    );
    assert.match(savedText, /linked reply/u);
    assert.match(savedText, /private reply/u);
    assert.doesNotMatch(savedText, /interrupted by revocation/u);
    await localCopy.getByText("Close saved text").click();
    assert.equal(relayRequests, afterChange);
    assert.equal(await primary.getByText("Send privately").count(), 0);
    console.log(
      "After device revocation, saved text remained searchable and exportable with no relay requests"
    );
    await primary.getByLabel("Peer verification code").fill(recipientCode);
    await primary.getByRole("button", { name: "Verify peer device" }).click();
    await primary
      .getByRole("list")
      .getByText("linked reply", { exact: true })
      .waitFor();
    await primary
      .getByLabel("Private message", { exact: true })
      .fill("after revocation");
    await primary.getByRole("button", { name: "Send privately" }).click();
    await primary
      .getByRole("list")
      .getByText("after revocation", { exact: true })
      .waitFor();
    signedIn = "dialog-peer";
    await partner.getByRole("button", { name: "Refresh messages" }).click();
    await partner.getByText(/A device changed/u).waitFor();
    await partner.getByLabel("Peer verification code").fill(senderCode);
    await partner.getByRole("button", { name: "Verify peer device" }).click();
    await partner
      .getByRole("list")
      .getByText("after revocation", { exact: true })
      .waitFor();
    assert.equal(
      await partner
        .getByText("interrupted by revocation", { exact: true })
        .count(),
      0
    );
    console.log(
      "Verified linked browser received and sent encrypted DMs, excluded past history and stopped delivery after revocation"
    );
    await partner.context().close();
    await primary.context().close();
    console.log(
      "Verified browser DM send, reply, reload and local search passed"
    );
    const denBrowser = async (actor) => {
      signedIn = actor;
      const tab = await openDialog(`#${actor}`);
      await tab.getByText("Open private test").click();
      return tab;
    };
    const one = await denBrowser("test-one");
    const first = await one.getByLabel("My verification code").inputValue();
    const two = await denBrowser("test-two");
    const second = await two.getByLabel("My verification code").inputValue();
    const ownerTab = await denBrowser("test-owner");
    const linkedOwner = await openDialog("#test-owner");
    const link = await linkedOwner
      .getByLabel("This browser’s linking code")
      .inputValue();
    await ownerTab
      .getByPlaceholder("Paste the code from your other device")
      .fill(link);
    await ownerTab.getByRole("button", { name: "Approve device" }).click();
    await ownerTab.getByText(/Approved for five minutes/u).waitFor();
    await linkedOwner.getByRole("button", { name: "Refresh devices" }).click();
    await linkedOwner.getByText("Open private test").click();
    const extra = await linkedOwner
      .getByLabel("My verification code")
      .inputValue();
    await verifyDen(ownerTab, [first, first].join("\n"));
    await ownerTab.getByRole("alert").waitFor();
    await verifyDen(ownerTab, [first, second, extra].join("\n"));
    const welcome = await ownerTab.getByLabel("Den invitation").inputValue();
    await ownerTab
      .getByLabel("Private message", { exact: true })
      .fill("encrypted Den greeting");
    await ownerTab.getByText("Send privately").click();
    await ownerTab
      .getByRole("list")
      .getByText("encrypted Den greeting", { exact: true })
      .waitFor();
    const joinDen = async (actor, tab) => {
      signedIn = actor;
      await verifyDen(tab, welcome);
      await tab
        .getByRole("list")
        .getByText("encrypted Den greeting", { exact: true })
        .waitFor();
    };
    await joinDen("test-owner", linkedOwner);
    await joinDen("test-one", one);
    await clearDelivered(one);
    await joinDen("test-two", two);
    await two.getByLabel("Private message", { exact: true }).fill("Den reply");
    await two.getByText("Send privately").click();
    await two
      .getByRole("list")
      .getByText("Den reply", { exact: true })
      .waitFor();
    signedIn = "test-owner";
    await linkedOwner.getByRole("button", { name: "Refresh messages" }).click();
    await linkedOwner
      .getByRole("list")
      .getByText("Den reply", { exact: true })
      .waitFor();
    await linkedOwner.context().close();
    signedIn = "test-one";
    await one.evaluate(async () => {
      const { clearSessionStorage } = await import("/session-storage.js");
      await clearSessionStorage();
      if (
        Object.keys(localStorage).some((name) =>
          name.startsWith('["asm-den-v1"')
        )
      ) {
        throw new Error("Unsealed Den membership");
      }
    });
    await one.reload();
    await one.evaluate(() => import("/device-dialog-fixture.js"));
    await one.getByRole("button", { name: "Manage encrypted devices" }).click();
    await one
      .getByRole("button", { name: "Set up or open this browser" })
      .click();
    await one.getByText("Open private test").click();
    await one
      .getByRole("list")
      .getByText("Den reply", { exact: true })
      .waitFor();
    await one
      .getByRole("list")
      .getByText("encrypted Den greeting", { exact: true })
      .waitFor();
    const prepareGroup = async (actor, tab) => {
      signedIn = actor;
      await tab.getByText("Change verified Den browsers").click();
      await tab.getByRole("button", { name: "Prepare new group" }).click();
      return tab.getByLabel("My verification code").inputValue();
    };
    const beforeReading = relayRequests;
    await one.getByText("Read saved text").click();
    await one
      .getByLabel("Saved private text")
      .getByText("Den reply", { exact: true })
      .waitFor();
    assert.equal(await one.getByText("Send privately").count(), 0);
    await one.getByText("Close saved text").click();
    assert.equal(relayRequests, beforeReading);
    const replacementOne = await prepareGroup("test-one", one);
    await verifyDen(one, welcome);
    await one.getByRole("alert").waitFor();
    const replacementTwo = await prepareGroup("test-two", two);
    signedIn = "test-owner";
    await ownerTab.getByRole("button", { name: "Refresh devices" }).click();
    await ownerTab.getByRole("button", { name: "Revoke", exact: true }).click();
    await ownerTab.getByRole("button", { name: "Confirm revocation" }).click();
    await ownerTab
      .getByText("Linked device", { exact: true })
      .waitFor({ state: "detached" });
    await prepareGroup("test-owner", ownerTab);
    await verifyDen(ownerTab, [replacementOne, replacementTwo].join("\n"));
    const freshWelcome = await ownerTab
      .getByLabel("Den invitation")
      .inputValue();
    assert.notEqual(freshWelcome, welcome);
    await ownerTab
      .getByLabel("Private message", { exact: true })
      .fill("replacement Den");
    await ownerTab.getByText("Send privately").click();
    await ownerTab
      .getByRole("list")
      .getByText("replacement Den", { exact: true })
      .waitFor();
    signedIn = "test-two";
    await verifyDen(two, freshWelcome);
    await two
      .getByRole("list")
      .getByText("replacement Den", { exact: true })
      .waitFor();
    signedIn = "test-one";
    await verifyDen(one, freshWelcome);
    await one
      .getByRole("list")
      .getByText("replacement Den", { exact: true })
      .waitFor();
    assert.equal(await one.getByText("Den reply", { exact: true }).count(), 0);
    console.log(
      "Den rotated after device revocation with the same user membership and refused the previous invitation"
    );
    await one.goto("https://fixture.invalid/?updated#test-one");
    await one.evaluate(() => import("/device-dialog-fixture.js"));
    await one.getByRole("button", { name: "Manage encrypted devices" }).click();
    await one
      .getByRole("button", { name: "Set up or open this browser" })
      .click();
    await one.getByText("Open private test").click();
    await one.getByLabel("My verification code").waitFor();
    await one.getByText("Earlier Den history on this browser").click();
    await one
      .getByRole("button", { name: "Membership 1", exact: true })
      .click();
    await one
      .getByLabel("Earlier Den messages")
      .getByText("replacement Den", { exact: true })
      .waitFor();
    await one.getByRole("button", { name: /Membership 1 · /u }).click();
    await one
      .getByLabel("Earlier Den messages")
      .getByText("Den reply", { exact: true })
      .waitFor();
    const beforeDenExport = relayRequests;
    await captureExport(one);
    const earlier = one.getByLabel("Earlier Den messages");
    await earlier.getByText("Export my local history").click();
    await earlier.getByLabel("Age public recipient").fill(destination);
    await earlier.getByText("Save encrypted history").click();
    const previousExport = await one.evaluate(() => window.exported);
    const groupReader = new Decrypter();
    groupReader.addIdentity(secret);
    const previousText = new TextDecoder().decode(
      await groupReader.decrypt(Uint8Array.from(previousExport))
    );
    assert.match(previousText, /Den reply/u);
    assert.doesNotMatch(previousText, /replacement Den/u);
    assert.equal(relayRequests, beforeDenExport);
    await one
      .getByRole("button", { name: "Membership 1", exact: true })
      .click();
    await earlier.getByText("replacement Den", { exact: true }).waitFor();
    await earlier.getByText("Export my local history").click();
    assert.equal(
      await earlier.getByLabel("Age public recipient").inputValue(),
      ""
    );
    console.log(
      "Earlier Den export excluded the replacement group and reset its recipient on membership change"
    );
    assert.equal(await one.getByText("Send privately").count(), 0);
    console.log(
      "New Den membership required fresh verification while prior text remained readable"
    );
    const beforeDeparture = relayRequests;
    await one.goto("https://fixture.invalid/?departed#test-one");
    await one.evaluate(() => import("/device-dialog-fixture.js"));
    await one.getByRole("button", { name: "Read saved Den history" }).click();
    await one.getByText("Read saved text", { exact: true }).click();
    await one.getByText("Earlier Den history on this browser").click();
    await one
      .getByRole("button", { name: "Membership 1", exact: true })
      .click();
    const departed = one.getByLabel("Earlier Den messages");
    await departed.getByText("replacement Den", { exact: true }).waitFor();
    assert.equal(await one.getByText("Send privately").count(), 0);
    assert.equal(await one.getByText("Set up or open this browser").count(), 0);
    await captureExport(one);
    await departed.getByText("Export my local history").click();
    await departed.getByLabel("Age public recipient").fill(destination);
    await departed.getByText("Save encrypted history").click();
    const departedExport = await one.evaluate(() => window.exported);
    const departedText = new TextDecoder().decode(
      await groupReader.decrypt(Uint8Array.from(departedExport))
    );
    assert.match(departedText, /replacement Den/u);
    assert.doesNotMatch(departedText, /Den reply/u);
    assert.equal(relayRequests, beforeDeparture);
    console.log(
      "Former Den member read and exported saved text with no relay requests"
    );
    const openThread = async (tab, actor) => {
      signedIn = actor;
      await tab.goto(`https://fixture.invalid/?thread#${actor}`);
      await tab.evaluate(() => import("/device-dialog-fixture.js"));
      await tab
        .getByRole("button", { name: "Manage encrypted devices" })
        .click();
      await tab
        .getByRole("button", { name: "Set up or open this browser" })
        .click();
      await tab.getByText("Open private test").click();
      await tab.getByLabel("My verification code").waitFor();
    };
    await openThread(one, "test-one");
    const offer = await one.getByLabel("My verification code").inputValue();
    await openThread(ownerTab, "test-owner");
    await ownerTab.getByLabel("Thread verification").fill(offer);
    await ownerTab.getByRole("button", { name: "Verify thread" }).click();
    const threadInvite = await ownerTab
      .getByLabel("Thread invitation")
      .inputValue();
    assert.equal(await ownerTab.getByText("Check delivery mode").count(), 0);
    await ownerTab
      .getByLabel("Private message", { exact: true })
      .fill("verified thread greeting");
    await ownerTab.getByText("Send privately").click();
    await ownerTab
      .getByRole("list")
      .getByText("verified thread greeting")
      .waitFor();
    signedIn = "test-one";
    await one.getByLabel("Thread verification").fill(threadInvite);
    await one.getByRole("button", { name: "Verify thread" }).click();
    await one.getByRole("list").getByText("verified thread greeting").waitFor();
    assert.equal(await one.getByText("Den reply", { exact: true }).count(), 0);
    console.log(
      "Verified MLS delivery to an invited community browser without mixing Den history"
    );
    await Promise.all([one, two, ownerTab].map((tab) => tab.context().close()));
    console.log(
      "Four verified Den browsers across three accounts rejected duplicate membership, exchanged MLS messages and reopened local history"
    );
    signedIn = "owner";
    console.log(
      "Device dialog enrollment, linking, refresh and revocation passed"
    );
  }
  const identity = await page.evaluate(async () => {
    const { enrollBrowser } = await import("/enrollment.js");
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- This code runs in the browser page.
    const fatal = () => {
      throw new Error("Worker failed");
    };
    const { device, id, delivery, history } = await enrollBrowser(
      "owner",
      fatal
    );
    const duplicate = await enrollBrowser("owner", fatal)
      .then(() => true)
      .catch(() => false);
    const { directSession, issuePrekey } = await import("/direct.js");
    const peer = await enrollBrowser("peer", fatal);
    const fromOwner = directSession(
      device,
      "continuity",
      peer.device.fingerprint
    );
    const fromPeer = directSession(
      peer.device,
      "continuity",
      device.fingerprint
    );
    const prekey = await issuePrekey(peer.device);
    let bundle = prekey.pkb;
    const sender = delivery("continuity");
    const recipient = peer.delivery("continuity");
    if (window.switchAccount) {
      await sender.enroll();
      window.primary = sender;
      await window.switchAccount("peer");
      await recipient.enroll();
      await recipient.publish(bundle.toHex());
      await window.switchAccount("owner");
      const directory = await sender.devices("peer");
      if (directory.devices[0].fingerprint !== peer.device.fingerprint) {
        throw new Error("Peer identity changed");
      }
      const claimed = await sender.claim("peer", peer.id, "first");
      bundle = Uint8Array.fromHex(claimed.prekey);
    }
    const line = {
      sender: "owner",
      senderDevice: id,
      room: "continuity",
      sequence: 1,
      id: "first",
      text: "private local transcript",
      peerFingerprint: peer.device.fingerprint,
    };
    const copy = await history.seal(line);
    const wrongHistory = await peer.history
      .open("continuity", copy)
      .then(() => true)
      .catch(() => false);
    const wrongRoom = await history
      .open("other", copy)
      .then(() => true)
      .catch(() => false);
    if (wrongHistory || wrongRoom) {
      throw new Error("Unscoped local history");
    }
    const first = window.switchAccount
      ? await fromOwner.stage(
          Uint8Array.of(11),
          {
            recipient: "peer",
            device: peer.id,
            expected: 0,
            id: "first",
            copy,
          },
          bundle
        )
      : await fromOwner.send(Uint8Array.of(11), bundle);
    if (window.switchAccount) {
      const batch = {
        expected: 0,
        id: "first",
        packets: [
          { recipient: "peer", device: peer.id, ciphertext: first.toHex() },
        ],
      };
      const lost = await sender
        .append(batch)
        .then(() => false)
        .catch(() => true);
      if (!lost) {
        throw new Error("Expected a lost acknowledgment");
      }
      const refused = await sender
        .append({ ...batch, id: "second" })
        .then(() => false)
        .catch((error) => error.message === "Unresolved encrypted delivery");
      if (!refused) {
        throw new Error("Overwrote pending send");
      }
      await window.switchAccount("peer");
      const inbox = await recipient.read(0);
      if (inbox.items.length !== 1 || inbox.items[0].senderDevice !== id) {
        throw new Error("Unexpected delivery");
      }
      await fromPeer.receive(
        Uint8Array.fromHex(inbox.items[0].ciphertext),
        (payload) =>
          peer.history.seal({
            ...line,
            peerFingerprint: device.fingerprint,
            text: String(payload[0]),
          })
      );
      await window.switchAccount("owner");
    } else {
      await fromPeer.receive(first);
    }
    const pending = await fromPeer.send(Uint8Array.of(12));
    return {
      id,
      fingerprint: device.fingerprint,
      duplicate,
      peerId: peer.id,
      peerFingerprint: peer.device.fingerprint,
      pending: [...pending],
      first: [...first],
    };
  });
  assert.equal(identity.duplicate, false);
  if (relay) {
    const linkedContext = await browser.newContext();
    await linkedContext.route("**/*", handleRequest);
    const tablet = await linkedContext.newPage();
    await tablet.goto("https://fixture.invalid/");
    const link = await tablet.evaluate(async () => {
      const { enrollBrowser } = await import("/enrollment.js");
      const enrolled = await enrollBrowser("owner", () => {
        throw new Error("Worker failed");
      });
      window.linked = enrolled.delivery("continuity");
      const denied = await window.linked
        .enroll()
        .then(() => false)
        .catch((error) => error.status === 403);
      return {
        denied,
        code: await window.linked.pairingCode(),
        id: enrolled.id,
      };
    });
    assert.equal(link.denied, true);
    await page.evaluate((code) => window.primary.approve(code), link.code);
    await tablet.evaluate(() => window.linked.enroll());
    const count = await page.evaluate(async () => {
      const directory = await window.primary.devices("owner");
      return directory.devices.length;
    });
    assert.equal(count, 2);
    await page.evaluate((id) => window.primary.revoke(id), link.id);
    const denied = await tablet.evaluate(() =>
      window.linked
        .read(0)
        .then(() => false)
        .catch((error) => error.status === 403)
    );
    assert.equal(denied, true);
    await linkedContext.close();
    console.log("Secondary browser approval and remote revocation passed");
  }
  const competing = await page.context().newPage();
  await competing.goto("https://fixture.invalid/");
  const conflict = await competing.evaluate(async (id) => {
    const { resumeBrowser } = await import("/enrollment.js");
    try {
      await resumeBrowser("owner", id, () => {
        throw new Error("Worker failed");
      });
      return "Opened concurrent writer";
    } catch (error) {
      return error.message;
    }
  }, identity.id);
  assert.equal(conflict, "Device open in another context");
  await competing.close();
  await page.reload();
  const resumed = await page.evaluate(
    async ({ id, peerId, pending, first, peerFingerprint }) => {
      const { resumeBrowser } = await import("/enrollment.js");
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- This code runs in the browser page.
      const fatal = () => {
        throw new Error("Worker failed");
      };
      const different = await resumeBrowser("other", id, fatal)
        .then(() => true)
        .catch(() => false);
      const stale = await resumeBrowser("owner", "invalid", fatal)
        .then(() => true)
        .catch(() => false);
      const { device, delivery, history } = await resumeBrowser(
        "owner",
        id,
        fatal
      );
      if (window.switchAccount) {
        const resumedClient = delivery("continuity");
        const { recoverDirect, stage } = await import("/checkpoint.js");
        // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this browser callback.
        const noNetwork = () => {
          throw new Error("Cross-room recovery");
        };
        if (
          (await recoverDirect(device, "other", noNetwork, history)) !== null
        ) {
          throw new Error("Unexpected recovery");
        }
        const otherCopy = await history.seal({
          room: "other",
          id: "incoming",
          sequence: 1,
          sender: "sender",
          senderDevice: "sender-device",
          peerFingerprint: "verified",
          text: "independent transcript",
        });
        await device.client.transaction((ctx) =>
          stage(ctx, "other", undefined, otherCopy)
        );
        const duplicate = await device.client
          .transaction((ctx) => stage(ctx, "other", undefined, otherCopy))
          .then(() => false)
          .catch(() => true);
        if (!duplicate) {
          throw new Error("Overwrote pending delivery");
        }
        await recoverDirect(device, "other", noNetwork, history);
        const otherLines = await history.latest("other");
        if (otherLines[0]?.text !== "independent transcript") {
          throw new Error("Lost second transcript");
        }
        const ack = await recoverDirect(
          device,
          "continuity",
          resumedClient.append,
          history
        );
        const completed = await recoverDirect(
          device,
          "continuity",
          resumedClient.append,
          history
        );
        if (completed !== null) {
          throw new Error("Checkpoint retained after delivery");
        }
        if (ack?.seq !== 1 || (await resumedClient.retry()) !== null) {
          throw new Error("Unresolved replay after restart");
        }
        const inbox = await resumedClient.read(0);
        if (inbox.head !== 1 || inbox.items.length) {
          throw new Error("Device did not resume");
        }
        const { directSession: sessionFor } = await import("/direct.js");
        const session = sessionFor(device, "continuity", peerFingerprint);
        await session.stage(Uint8Array.of(18), {
          recipient: "peer",
          device: peerId,
          expected: 0,
          id: "stale",
        });
        const staleRejected = await recoverDirect(
          device,
          "continuity",
          resumedClient.append,
          history
        )
          .then(() => false)
          .catch((error) => error.status === 412);
        if (!staleRejected || (await resumedClient.retry()) !== null) {
          throw new Error("Stale delivery not released");
        }
        await session.stage(Uint8Array.of(19), {
          recipient: "peer",
          device: peerId,
          expected: 1,
          id: "updated",
        });
        const updated = await recoverDirect(
          device,
          "continuity",
          resumedClient.append,
          history
        );
        if (updated?.seq !== 2) {
          throw new Error("Delivery did not resume after conflict");
        }
        await resumedClient.revoke(id);
        const denied = await resumedClient
          .read(0)
          .then(() => false)
          .catch((error) => error.status === 403);
        if (!denied) {
          throw new Error("Revoked device retained access");
        }
      }
      const peer = await resumeBrowser("peer", peerId, fatal);
      if (window.switchAccount) {
        const { recoverDirect } = await import("/checkpoint.js");
        await recoverDirect(
          peer.device,
          "continuity",
          () => {
            throw new Error("Unexpected network send");
          },
          peer.history
        );
        const [sent] = await history.latest("continuity");
        const [received] = await peer.history.latest("continuity");
        if (
          sent.text !== "private local transcript" ||
          received.text !== "11"
        ) {
          throw new Error("History recovery failed");
        }
      }
      const { directSession } = await import("/direct.js");
      const fromOwner = directSession(
        device,
        "continuity",
        peer.device.fingerprint
      );
      const fromPeer = directSession(
        peer.device,
        "continuity",
        device.fingerprint
      );
      const replay = await fromPeer
        .receive(Uint8Array.from(first))
        .then(() => false)
        .catch(() => true);
      const damaged = Uint8Array.from(pending);
      damaged[damaged.length - 1] += 1;
      const tamper = await fromOwner
        .receive(damaged)
        .then(() => false)
        .catch(() => true);
      const plaintext = await fromOwner.receive(Uint8Array.from(pending));
      return {
        different,
        stale,
        fingerprint: device.fingerprint,
        replay,
        tamper,
        value: plaintext[0],
      };
    },
    identity
  );
  assert.deepEqual(resumed, {
    replay: true,
    tamper: true,
    value: 12,
    different: false,
    stale: false,
    fingerprint: identity.fingerprint,
  });
  console.log(
    "Device enrollment, reload, account isolation and stale device rejection passed"
  );
  const androidPreview = await readFile(
    new URL("android-preview.jpg", import.meta.url)
  );
  const result = await page.evaluate(async (jpeg) => {
    const { openDevice } = await import("/device.js");
    const { issuePrekey, directSession } = await import("/direct.js");
    const make = (name) =>
      openDevice(name, crypto.getRandomValues(new Uint8Array(32)), () => {
        throw new Error("Worker failed");
      });
    const a = await make("alice");
    const b = await make("bob");
    const c = await make("charlie");
    const outbound = directSession(a, "room", b.fingerprint);
    const inbound = directSession(b, "room", a.fingerprint);
    const prekey = async (device) => {
      const issued = await issuePrekey(device);
      return issued.pkb;
    };
    const key = await prekey(b);
    const sealed = await outbound.send(
      Uint8Array.of(1),
      window.relayPrekey
        ? Uint8Array.from(await window.relayPrekey([...key]))
        : key
    );
    const [delivered] = window.deliver
      ? await window.deliver("room", 0, "alice", ["bob"], [...sealed])
      : [sealed];
    const first = Uint8Array.from(delivered);
    const opened = await inbound.receive(first);
    const later = await outbound.send(Uint8Array.of(4));
    const latest = await outbound.send(Uint8Array.of(5));
    const five = await inbound.receive(latest);
    const four = await inbound.receive(later);
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this closure into an isolated page.
    const rejected = (task) => task.then(() => false).catch(() => true);
    const replay = await rejected(inbound.receive(first));
    const reply = await outbound.receive(await inbound.send(Uint8Array.of(2)));
    const wrong = await rejected(
      directSession(a, "other", b.fingerprint).send(
        Uint8Array.of(3),
        await prekey(c)
      )
    );
    const { stageDirect } = await import("/direct.js");
    const failedBatch = await rejected(
      stageDirect(
        a,
        "failed-batch",
        Uint8Array.of(1),
        { id: "fail", expected: 0 },
        [
          {
            recipient: "bob",
            device: "bob-device",
            fingerprint: b.fingerprint,
            prekey: await prekey(b),
          },
          {
            recipient: "charlie",
            device: "charlie-device",
            fingerprint: c.fingerprint,
            prekey: await prekey(b),
          },
        ]
      )
    );
    if (
      !failedBatch ||
      (await directSession(a, "failed-batch", b.fingerprint).established()) ||
      (await directSession(a, "failed-batch", c.fingerprint).established())
    ) {
      throw new Error("Partial session after failed multi-device send");
    }
    const crossed = await rejected(
      directSession(c, "different", a.fingerprint).receive(
        await directSession(a, "source", c.fingerprint).send(
          Uint8Array.of(6),
          await prekey(c)
        )
      )
    );
    const { sealAttachment, openAttachment } = await import("/attachment.js");
    const encrypted = await sealAttachment(
      new Blob(["dm upload"]),
      new Blob([jpeg], { type: "image/jpeg" }),
      outbound.send
    );
    const descriptor = await inbound.receive(encrypted.message);
    const thumbnail = await openAttachment(
      descriptor,
      "thumbnail",
      encrypted.thumbnail
    );
    const { displayPreview } = await import("/preview.js");
    const canvas = document.createElement("canvas");
    await displayPreview(thumbnail, canvas);
    const largeCanvas = new OffscreenCanvas(513, 1);
    largeCanvas.getContext("2d");
    const oversized = await largeCanvas.convertToBlob({
      type: "image/jpeg",
    });
    if (
      !(await rejected(
        displayPreview(oversized, document.createElement("canvas"))
      ))
    ) {
      throw new Error("Oversized thumbnail accepted");
    }
    const left = directSession(a, "concurrent", b.fingerprint);
    const right = directSession(b, "concurrent", a.fingerprint);
    const [leftKey, rightKey] = await Promise.all([prekey(a), prekey(b)]);
    const [fromLeft, fromRight] = await Promise.all([
      left.send(Uint8Array.of(11), rightKey),
      right.send(Uint8Array.of(12), leftKey),
    ]);
    const [atLeft, atRight] = await Promise.all([
      left.receive(fromRight),
      right.receive(fromLeft),
    ]);
    const [secondLeft, secondRight] = await Promise.all([
      left.send(Uint8Array.of(13)),
      right.send(Uint8Array.of(14)),
    ]);
    const [againLeft, againRight] = await Promise.all([
      left.receive(secondRight),
      right.receive(secondLeft),
    ]);
    if (
      atLeft[0] !== 12 ||
      atRight[0] !== 11 ||
      againLeft[0] !== 14 ||
      againRight[0] !== 13
    ) {
      throw new Error("Simultaneous direct session mismatch");
    }
    return [
      [canvas.width, canvas.height],
      opened[0],
      reply[0],
      replay,
      wrong,
      four[0],
      five[0],
      crossed,
    ];
  }, new Uint8Array(androidPreview));
  assert.deepEqual(result, [[512, 512], 1, 2, true, true, 4, 5, true]);
  console.log(
    "Proteus simultaneous initiation, round trip, replay rejection and identity mismatch passed"
  );
  const group = await page.evaluate(async () => {
    const { openDevice } = await import("/device.js");
    const { groupDevice, packageFingerprint } = await import("/group.js");
    const commits = [];
    const transport = {
      async sendCommitBundle(bundle) {
        const welcome = await bundle.welcome?.serialize();
        commits.push({ welcome, commit: bundle.commit });
      },
      prepareForTransport() {
        throw new Error("No history sharing");
      },
    };
    const { enrollBrowser } = await import("/enrollment.js");
    const clients = new Map();
    const make = async (name) => {
      if (window.switchAccount) {
        await window.switchAccount(name);
        const account = await enrollBrowser(name, () => {
          throw new Error("Worker failed");
        });
        const transportClient = account.delivery("den-fixture");
        await transportClient.enroll();
        clients.set(name, { id: account.id, transportClient });
        return groupDevice(account.device, crypto.randomUUID(), 1n, transport);
      }
      const device = await openDevice(
        name,
        crypto.getRandomValues(new Uint8Array(32)),
        () => {
          throw new Error("Worker failed");
        }
      );
      return groupDevice(device, crypto.randomUUID(), 1n, transport);
    };
    const sendGroup = async (sender, recipients, bytes, expected) => {
      if (!window.switchAccount) {
        return recipients.map(() => bytes);
      }
      await window.switchAccount(sender);
      const origin = clients.get(sender);
      await origin.transportClient.append({
        expected,
        id: crypto.randomUUID(),
        packets: recipients.map((recipient) => ({
          recipient,
          device: clients.get(recipient).id,
          ciphertext: bytes.toHex(),
        })),
      });
      const received = [];
      for (const recipient of recipients) {
        // oxlint-disable-next-line no-await-in-loop -- Each simulated account has a separate authenticated request.
        await window.switchAccount(recipient);
        // oxlint-disable-next-line no-await-in-loop -- Switch the test session before reading its device inbox.
        const inbox = await clients
          .get(recipient)
          .transportClient.read(expected);
        if (
          inbox.items.length !== 1 ||
          inbox.items[0].senderDevice !== origin.id
        ) {
          throw new Error("Wrong group sender");
        }
        received.push(Uint8Array.fromHex(inbox.items[0].ciphertext));
      }
      return received;
    };
    const a = await make("den-owner");
    const b = await make("den-member");
    const c = await make("den-guest");
    const owner = await a.room("den-fixture");
    const member = await b.room("den-fixture");
    const guest = await c.room("den-fixture");
    await owner.create();
    const [bob, charlie] = await Promise.all([
      b.issuePackage(),
      c.issuePackage(),
    ]);
    const substituted = await owner
      .add([charlie.bytes], [bob.fingerprint])
      .then(() => true)
      .catch(() => false);
    if (substituted || commits.length) {
      throw new Error("Accepted a substituted key package");
    }
    await owner.add(
      [bob.bytes, charlie.bytes],
      [bob.fingerprint, charlie.fingerprint]
    );
    const invitation = commits.shift();
    const pin = await packageFingerprint(invitation.welcome);
    const wrongWelcome = await member
      .join(invitation.welcome, bob.fingerprint)
      .then(() => true)
      .catch(() => false);
    if (wrongWelcome) {
      throw new Error("Accepted a substituted welcome");
    }
    await member.join(invitation.welcome, pin);
    await guest.join(invitation.welcome, pin);
    const first = await owner.send(Uint8Array.of(7));
    const [toMember, toGuest] = await sendGroup(
      "den-owner",
      ["den-member", "den-guest"],
      first,
      0
    );
    const opened = await member.receive(Uint8Array.from(toMember));
    const earlier = await guest.receive(Uint8Array.from(toGuest));
    await owner.remove([c.clientId]);
    const removal = commits.shift();
    const [commit] = await sendGroup(
      "den-owner",
      ["den-member"],
      removal.commit,
      1
    );
    await member.receive(Uint8Array.from(commit));
    const next = await member.send(Uint8Array.of(8));
    const [rotated] = await sendGroup("den-member", ["den-owner"], next, 2);
    const approved = await owner.receive(rotated);
    if (window.switchAccount) {
      await window.switchAccount("den-guest");
      const excluded = await clients.get("den-guest").transportClient.read(1);
      if (excluded.items.length) {
        throw new Error("Removed member received newer ciphertext");
      }
    }
    const removed = await guest
      .receive(next)
      .then(() => false)
      .catch(() => true);
    const replay = await owner
      .receive(next)
      .then(() => false)
      .catch(() => true);
    const { sealAttachment, openAttachment } = await import("/attachment.js");
    const encrypted = await sealAttachment(
      new Blob(["den upload"]),
      null,
      member.send
    );
    const descriptor = await owner.receive(encrypted.message);
    const file = await openAttachment(
      descriptor.inner.plaintext,
      "file",
      encrypted.file
    );
    return [
      await file.text(),
      opened.inner.plaintext[0],
      earlier.inner.plaintext[0],
      approved.inner.plaintext[0],
      removed,
      replay,
    ];
  });
  assert.deepEqual(group, ["den upload", 7, 7, 8, true, true]);
  console.log("MLS welcome, removal, epoch change and replay checks passed");
} finally {
  await browser.close();
  await relay?.close();
}

async function verifyDen(tab, value) {
  await tab.getByLabel("Den verification").fill(value);
  await tab.getByText("Verify Den", { exact: true }).click();
}

async function refreshCopy(tab) {
  await tab.getByRole("button", { name: "Refresh messages" }).click();
  await tab
    .getByRole("list")
    .getByText("both browsers", { exact: true })
    .waitFor();
}
