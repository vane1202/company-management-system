const maxSide = 1920;
const smallFile = 500 * 1024;
const compressionSize = 800 * 1024;

/** Preserve supported originals if compression fails or would increase their size. */
export async function compressImage(file: File, mime = file.type): Promise<File> {
  if (file.size <= smallFile || !["image/jpeg", "image/png", "image/webp"].includes(mime)) return file;
  let url: string | undefined;
  try {
    url = URL.createObjectURL(file.slice(0, file.size, mime));
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = url!;
    });
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longest || (longest <= maxSide && file.size <= compressionSize)) return file;

    const scale = Math.min(1, maxSide / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return file;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    try {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
      if (!blob || blob.type !== "image/jpeg" || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
        type: blob.type, lastModified: file.lastModified
      });
    } finally {
      canvas.width = canvas.height = 1;
    }
  } catch {
    return file;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}
