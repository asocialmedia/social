import path from "node:path";

const root = path.resolve(import.meta.dir, "../../..");
const { platform } = process;
const library = {
  linux: "libonnxruntime.so.1",
  darwin: "libonnxruntime.1.dylib",
  win32: "onnxruntime.dll",
}[platform as "win32" | "linux" | "darwin"];
if (!library && !process.env.ORT_DYLIB_PATH) {
  throw new Error("Set ORT_DYLIB_PATH to your ONNX Runtime library");
}
const worker = Bun.spawn(
  ["cargo", "run", "--locked", "--release", "--bin", "classifier"],
  {
    cwd: root,
    env: {
      ...process.env,
      ORT_DYLIB_PATH:
        process.env.ORT_DYLIB_PATH ??
        path.resolve(
          root,
          "node_modules/onnxruntime-node/bin/napi-v6",
          platform,
          process.arch,
          library
        ),
    },
    stdout: "inherit",
    stderr: "inherit",
  }
);
process.on("SIGTERM", () => worker.kill("SIGTERM"));
process.on("SIGINT", () => worker.kill("SIGINT"));
process.exit(await worker.exited);
