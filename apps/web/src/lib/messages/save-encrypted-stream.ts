interface ArchivePicker {
  showSaveFilePicker?: (options: {
    suggestedName: string;
  }) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array>> }>;
}

export async function saveEncryptedStream(
  name: string,
  create: () => Promise<ReadableStream<Uint8Array>>
) {
  const handle = await (window as Window & ArchivePicker).showSaveFilePicker?.({
    suggestedName: name,
  });
  const { boundedArchive } = await import("@/lib/messages/encrypted-download");
  const archive = await create();
  if (handle) {
    const output = await handle.createWritable().catch(async (error_) => {
      await archive.cancel();
      throw error_;
    });
    await archive.pipeTo(output);
    return;
  }
  const file = await boundedArchive(archive);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
