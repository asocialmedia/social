"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  BadgeCheck,
  CircleAlert,
  FileSearch,
  LoaderCircle,
  LockKeyhole,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { Verdict } from "./verify-media";

const messages = {
  verified: [
    "Signed by Asocialmedia",
    "The signature and signed content match.",
  ],
  unsigned: [
    "No embedded credentials found",
    "This copy has no readable C2PA manifest. That alone does not mean it was altered.",
  ],
  untrusted: [
    "Asocialmedia signature not confirmed",
    "The credentials do not establish a signature from our private authority.",
  ],
  invalid: [
    "Verification failed",
    "The content or signature did not pass validation. Try the original download.",
  ],
  unsupported: [
    "Choose a supported file",
    "Select one nonempty image, video or audio file.",
  ],
  oversize: ["File exceeds 1 GiB", "Choose a file up to 1 GiB."],
  error: [
    "Couldn’t check this file",
    "The format or credentials may be unreadable, or your browser may not support the verifier. Try the original file in an up-to-date browser.",
  ],
};
interface Check {
  name: string;
  verdict: Verdict | null;
}

async function checkLocalFile(
  file: File,
  root: string,
  signal: AbortSignal
): Promise<Verdict> {
  try {
    const { verifyMedia } = await import("./verify-media");
    return await verifyMedia(file, root, signal);
  } catch {
    return { status: "error" };
  }
}
export function MediaVerifier({ root }: { root: string }) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);
  const reset = () => {
    pending.current?.abort();
    pending.current = null;
    setCheck(null);
  };
  async function inspect(files: FileList) {
    const [file] = files;
    if (!file) {
      return;
    }
    reset();
    if (
      files.length !== 1 ||
      file.size === 0 ||
      file.size > 1024 ** 3 ||
      !(
        /^(?:image|video|audio)\//u.test(file.type) ||
        /\.(?:avif|heic|heif|m4a|mkv|mov|mp4|webm|webp|jpe?g|png|tiff?|ogg|mp3)$/iu.test(
          file.name
        )
      )
    ) {
      setCheck({
        name: file.name,
        verdict: { status: file.size > 1024 ** 3 ? "oversize" : "unsupported" },
      });
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setCheck({ name: file.name, verdict: null });
    const deadline = window.setTimeout(() => {
      controller.abort();
      setCheck({ name: file.name, verdict: { status: "error" } });
    }, 120_000);
    controller.signal.addEventListener(
      "abort",
      () => window.clearTimeout(deadline),
      { once: true }
    );
    const verdict = await checkLocalFile(file, root, controller.signal);
    window.clearTimeout(deadline);
    if (pending.current === controller) {
      pending.current = null;
    }
    if (!controller.signal.aborted) {
      setCheck({ name: file.name, verdict });
    }
  }
  const result = check?.verdict;
  const CompletedIcon =
    result?.status === "verified" ? BadgeCheck : CircleAlert;
  const Icon = result ? CompletedIcon : LoaderCircle;
  return (
    <>
      <input
        type="file"
        ref={input}
        className="hidden"
        aria-label="Select media"
        accept="image/*,video/*,audio/*,.heic,.mkv"
        onChange={(event) => {
          if (event.target.files) {
            void inspect(event.target.files);
          }
          event.target.value = "";
        }}
      />
      <div
        className="surface-3d rounded-3xl p-2"
        aria-live="polite"
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void inspect(event.dataTransfer.files);
        }}
      >
        <div
          data-dragging={dragging}
          className="data-[dragging=true]:border-primary data-[dragging=true]:bg-primary/5 flex min-h-64 flex-col items-center justify-center rounded-2xl border border-dashed p-6 text-center"
        >
          {check ? (
            <div className="mb-5 w-full min-w-0">
              <Icon
                aria-hidden
                className={
                  result
                    ? "text-primary mx-auto mb-3 size-9"
                    : "text-primary mx-auto mb-3 size-9 animate-spin"
                }
              />
              <h2 className="text-xl font-semibold tracking-tight">
                {result ? messages[result.status][0] : "Checking credentials…"}
              </h2>
              <p
                className="text-muted-foreground mt-1 truncate text-sm"
                dir="auto"
              >
                {check.name}
              </p>
              {result && (
                <p className="mx-auto mt-3 max-w-md text-sm">
                  {messages[result.status][1]}
                </p>
              )}
              {result?.status === "verified" && (
                <dl className="mx-auto mt-5 grid max-w-md grid-cols-[auto_1fr] gap-x-5 gap-y-2 border-t pt-4 text-left text-sm">
                  <dt className="text-muted-foreground">Media ID</dt>
                  <dd className="font-mono break-all">{result.mediaId}</dd>
                  {result.username && (
                    <>
                      <dt className="text-muted-foreground">
                        Uploader at signing
                      </dt>
                      <dd className="break-all">@{result.username}</dd>
                    </>
                  )}
                  {result.date && (
                    <>
                      <dt className="text-muted-foreground">Recorded date</dt>
                      <dd>{new Date(result.date).toLocaleDateString()}</dd>
                    </>
                  )}
                  {result.ai && (
                    <>
                      <dt className="text-muted-foreground">AI disclosure</dt>
                      <dd>Marked as AI-generated</dd>
                    </>
                  )}
                </dl>
              )}
            </div>
          ) : (
            <>
              <span className="chip-3d text-primary mb-4 grid size-14 place-items-center rounded-2xl">
                <FileSearch className="size-7" aria-hidden />
              </span>
              <h2 className="text-lg font-semibold tracking-tight">
                Drop a file here
              </h2>
              <p className="text-muted-foreground mt-1 mb-5 text-sm">
                One image, video or audio file up to 1 GiB
              </p>
            </>
          )}
          {check && !result ? (
            <Button variant="premium-neutral" onClick={reset}>
              Cancel
            </Button>
          ) : (
            <Button variant="premium" onClick={() => input.current?.click()}>
              <Upload aria-hidden />
              {check ? "Check another file" : "Choose file"}
            </Button>
          )}
        </div>
      </div>
      <p className="text-muted-foreground mt-4 flex items-center justify-center gap-2 text-xs">
        <LockKeyhole className="size-3.5 shrink-0" aria-hidden />
        Your file stays on this device. Only embedded credentials are checked.
      </p>
    </>
  );
}
