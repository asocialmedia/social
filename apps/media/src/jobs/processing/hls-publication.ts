// A generation becomes readable through its master. Finish every in-flight
// write before unwinding, so failure cleanup cannot race a late upload.
export async function publishHlsFiles(
  files: string[],
  upload: (file: string) => Promise<void>
) {
  const children = files.filter((file) => file !== "master.m3u8");
  const concurrency = 4;
  for (let i = 0; i < children.length; i += concurrency) {
    const results = await Promise.allSettled(
      children.slice(i, i + concurrency).map((file) => upload(file))
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) {
      throw failure.reason;
    }
  }
  await upload("master.m3u8");
}

// Only the master has a derivative row. A retry must preserve its children.
export function derivativeReferenceKey(key: string) {
  const index = key.lastIndexOf("/hls/");
  return index === -1 ? key : `${key.slice(0, index)}/hls/master.m3u8`;
}
