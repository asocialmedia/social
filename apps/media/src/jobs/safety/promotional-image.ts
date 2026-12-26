import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { promotionalImageText } from "@asm/protocols/discovery";

const run = promisify(execFile);

export type PromotionalOcrOutcome = "scan" | "error";

// Only re-encoded worker thumbnails reach OCR. Never persist recognized text.
export async function hasPromotionalImage(
  paths: readonly string[],
  onOutcome?: (outcome: PromotionalOcrOutcome, durationMs: number) => void
) {
  for (const file of paths) {
    const started = performance.now();
    try {
      // oxlint-disable-next-line no-await-in-loop -- one single-threaded recognizer at a time per job.
      const { stdout } = await run(
        "tesseract",
        [file, "stdout", "--psm", "11"],
        {
          env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: "1" },
          timeout: 1200,
          maxBuffer: 32_768,
        }
      );
      onOutcome?.("scan", performance.now() - started);
      if (promotionalImageText(stdout)) {
        return true;
      }
    } catch {
      onOutcome?.("error", performance.now() - started);
      // OCR failure must never change a safety verdict.
    }
  }
  return false;
}
