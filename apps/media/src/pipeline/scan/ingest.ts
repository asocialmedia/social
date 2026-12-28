import { ClamAvUnavailableError } from "./clamav";

// The production image installs the binary. Cargo builds use the workspace
// release directory so local scans exercise the same executable.
export const ingestBinary =
  Bun.which("asm-media-ingest") ??
  Bun.which(
    new URL(
      "../../../../../.cache/cargo/release/asm-media-ingest",
      import.meta.url
    ).pathname
  );

export async function ingestObject(input: {
  binary: string;
  source: ReadableStream<Uint8Array>;
  path: string;
  limit: number;
  timeoutMs: number;
  scanner?: { host: string; port: number };
}) {
  const args = [input.binary, input.path, String(input.limit)];
  if (input.scanner) {
    args.push(input.scanner.host, String(input.scanner.port));
  }
  const child = Bun.spawn(args, {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = input.source.getReader();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
    void Promise.allSettled([reader.cancel()]);
  }, input.timeoutMs);
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- only pull after the previous pipe write drains
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      child.stdin.write(chunk.value);
      // oxlint-disable-next-line no-await-in-loop -- bound the pipe backlog under scanner backpressure
      await child.stdin.flush();
    }
    await child.stdin.end();
    const [code, reply, error] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0) {
      throw new Error(error.slice(0, 220) || "Ingest interrupted");
    }
    const delimiter = reply.indexOf("\n");
    const bytes = Number(reply.slice(0, delimiter));
    if (delimiter < 1 || !Number.isSafeInteger(bytes) || bytes < 0) {
      throw new Error("Invalid ingest size");
    }
    return { bytes, response: reply.slice(delimiter + 1) };
  } catch (error) {
    child.kill();
    await Promise.allSettled([reader.cancel(), child.exited]);
    if (input.scanner) {
      throw new ClamAvUnavailableError(
        timedOut
          ? `Ingest exceeded ${input.timeoutMs}ms`
          : "Private ingest or clamd stream failed",
        { cause: error }
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}
