"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";

import { takeReceipt, validReceipt } from "@/lib/users/deletion-receipt";

const progress = z.union([
  z.strictObject({ status: z.literal("completed") }),
  z.strictObject({
    status: z.enum(["scheduled", "finalizing"]),
    acceptedAt: z.iso.datetime(),
    purgeAt: z.iso.datetime(),
    pending: z.boolean(),
  }),
]);

function dateLabel(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function Progress({ result }: { result: z.infer<typeof progress> }) {
  if (result.status === "completed") {
    return (
      <>
        <h2 className="text-base font-semibold">Account deletion complete</h2>
        <p>
          The account and its queued uploads have been removed. Backups expire
          separately. Copies saved by other people may remain.
        </p>
      </>
    );
  }
  return (
    <>
      <h2 className="text-base font-semibold">
        {result.status === "scheduled"
          ? "Deletion scheduled"
          : "Final cleanup pending"}
      </h2>
      <p>
        Accepted on {dateLabel(result.acceptedAt)}. Sign-in is disabled and the
        profile is hidden.
      </p>
      <p>
        {result.pending
          ? "Upload cleanup is in progress."
          : "No uploads are waiting for removal."}
      </p>
      <p>
        {result.status === "scheduled"
          ? `Final removal is scheduled for ${dateLabel(result.purgeAt)}.`
          : `The scheduled time (${dateLabel(result.purgeAt)}) has passed. Check again later for confirmation.`}
      </p>
    </>
  );
}

export function DeletionStatus() {
  const [receipt, setReceipt] = useState("");
  const [result, setResult] = useState<z.infer<typeof progress> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(false);
  const check = useCallback(async (value: string) => {
    setResult(null);
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/users/account-deletion/status", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receipt: value }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 404) {
        setError(
          "No matching request. Check the code. Receipts expire 30 days after completion."
        );
      } else if (response.ok) {
        setResult(progress.parse(await response.json()));
      } else {
        setError("Status unavailable. Try again later.");
      }
    } catch {
      setError("Couldn’t check deletion. Keep your code and try again later.");
    }
    setBusy(false);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const code = takeReceipt();
      if (code) {
        setReceipt(code);
        void check(code);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [check]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(receipt);
      setCopied(true);
    } catch {
      setShow(true);
    }
  }
  return (
    <section className="surface-3d grid min-w-0 gap-5 rounded-2xl p-6 text-sm">
      <h1 className="text-xl font-semibold">Account deletion status</h1>
      <p>
        Keep your receipt private. Anyone with the code can check progress here
        without signing in. Save it before leaving this page.
      </p>
      <form
        className="grid min-w-0 gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (validReceipt(receipt) && !busy) {
            void check(receipt);
          }
        }}
      >
        <label className="grid min-w-0 gap-2">
          <span className="font-medium">Receipt code</span>
          <Input
            type={show ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={receipt}
            onChange={(event) => {
              setReceipt(event.target.value.trim());
              setResult(null);
              setError("");
              setCopied(false);
            }}
            placeholder="Paste your 64-character code"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            variant="premium"
            disabled={!validReceipt(receipt) || busy}
          >
            {busy ? "Checking…" : "Check status"}
          </Button>
          <Button
            type="button"
            variant="premium-neutral"
            disabled={!validReceipt(receipt)}
            onClick={copy}
          >
            {copied ? "Copied" : "Copy code"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setShow(!show)}>
            {show ? "Hide code" : "Show code"}
          </Button>
        </div>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      <div aria-live="polite" className="grid gap-2 empty:hidden">
        {result ? <Progress result={result} /> : null}
      </div>
      <p className="text-muted-foreground text-xs">
        Return to /deletion-status with this code until 30 days after
        completion.
      </p>
    </section>
  );
}
