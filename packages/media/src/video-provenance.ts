// Only ordinary, self-contained MP4/MOV files are eligible for transcoding.
// Inspect container metadata even when the movie box follows a large mdat.
// A short read, unknown layout or excessive metadata keeps the original.
export async function inspectVideoContainer(
  size: number,
  read: (offset: number, length: number) => Promise<Uint8Array>,
  inspectMetadata?: (text: string) => void
): Promise<boolean> {
  let offset = 0;
  let remaining = 4 * 1024 ** 2;
  let movie = false;
  let media = false;
  let safe = true;
  for (let boxes = 0; offset < size && boxes < 128; boxes += 1) {
    if (size - offset < 8) {
      return false;
    }
    // oxlint-disable-next-line no-await-in-loop -- each header locates the next box
    const header = await read(offset, Math.min(16, size - offset));
    if (header.length !== Math.min(16, size - offset)) {
      return false;
    }
    const view = new DataView(
      header.buffer,
      header.byteOffset,
      header.byteLength
    );
    const shortSize = view.getUint32(0);
    const type = String.fromCodePoint(...header.subarray(4, 8));
    const headerSize = shortSize === 1 ? 16 : 8;
    if (header.length < headerSize) {
      return false;
    }
    const length =
      shortSize === 1
        ? view.getUint32(8) * 2 ** 32 + view.getUint32(12)
        : shortSize || size - offset;
    if (length < headerSize || length > size - offset) {
      return false;
    }
    if (!offset && type !== "ftyp") {
      return false;
    }
    if (type === "mdat") {
      media ||= length > headerSize;
    } else {
      if (type === "moov") {
        if (movie) {
          return false;
        }
        movie = true;
      } else if (!["ftyp", "free", "wide", "skip"].includes(type)) {
        // Includes C2PA and Adobe XMP UUIDs, JUMBF and fragmented files.
        safe = false;
        if (!inspectMetadata) {
          return false;
        }
      }
      const payload = length - headerSize;
      if (payload > remaining) {
        return false;
      }
      remaining -= payload;
      if (payload) {
        // oxlint-disable-next-line no-await-in-loop -- never read the media payload
        const bytes = await read(offset + headerSize, payload);
        if (bytes.length !== payload) {
          return false;
        }
        const text = new TextDecoder().decode(bytes);
        inspectMetadata?.(text);
        if (
          /uuid|jumb|c2pa|XMP_|xmpmeta|xpacket|DigitalSourceType|asocialmedia\.cc|com\.apple\.quicktime\.(?:artist|author|copyright)|auth|\uFFFDART|cprt|met[tx]/iu.test(
            text
          )
        ) {
          safe = false;
          if (!inspectMetadata) {
            return false;
          }
        }
      }
    }
    offset += length;
  }
  return safe && movie && media && offset === size;
}
