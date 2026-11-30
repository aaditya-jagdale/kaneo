export async function copyDocumentImage(blob: Blob) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined")
    return false;
  const png = (async () => {
    if (blob.type === "image/png") return blob;
    const image = await createImageBitmap(blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      context.drawImage(image, 0, 0);
      return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (result) =>
            result
              ? resolve(result)
              : reject(new Error("Image conversion failed")),
          "image/png",
        ),
      );
    } finally {
      image.close();
    }
  })();
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return true;
  } catch {
    return false;
  }
}
