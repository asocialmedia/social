import { expect, test } from "bun:test";

test("preference stores do not evaluate Node's localStorage getter", () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--eval",
      `
        let reads = 0;
        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          get() {
            reads++;
            throw new Error("Unexpected server storage access");
          },
        });
        const { useFeedSourceStore } = await import("./feed-source-store.ts");
        const { useVideoCaptionsStore } = await import("../lib/stores/video-captions-store.ts");
        console.log(JSON.stringify([
          reads,
          useFeedSourceStore.getState().source,
          useVideoCaptionsStore.getState().showCaptions,
        ]));
      `,
    ],
    { cwd: import.meta.dir, stderr: "pipe", stdout: "pipe" }
  );

  expect({
    exitCode: result.exitCode,
    output: result.stdout.toString().trim(),
  }).toEqual({ exitCode: 0, output: '[0,"all",true]' });
});
