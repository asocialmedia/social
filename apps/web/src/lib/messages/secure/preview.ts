export const previewEdge = 512;

export async function displayPreview(
  data: Blob,
  target: HTMLCanvasElement | null
) {
  const image = await createImageBitmap(
    new Blob([data], { type: "image/jpeg" })
  );

  const context = target?.getContext("bitmaprenderer");
  if (
    !target ||
    !context ||
    image.width > previewEdge ||
    image.height > previewEdge
  ) {
    image.close();
    throw new Error("Invalid thumbnail");
  }
  target.width = image.width;
  target.height = image.height;
  context.transferFromImageBitmap(image);
}
