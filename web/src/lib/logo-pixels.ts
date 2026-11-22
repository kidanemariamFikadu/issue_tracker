const MAX_SIDE = 64;

/**
 * Read a logo's pixels, downscaled so the longer side is at most 64 px.
 * Browser only. Returns null on any failure; never throws.
 */
export async function readLogoPixels(source: Blob | string): Promise<Uint8ClampedArray | null> {
  try {
    let image: CanvasImageSource;
    let width: number;
    let height: number;
    if (typeof source === 'string') {
      const img = new Image();
      img.decoding = 'async';
      img.src = source;
      await img.decode();
      image = img;
      width = img.naturalWidth;
      height = img.naturalHeight;
    } else {
      const bitmap = await createImageBitmap(source);
      image = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    }
    if (!width || !height) return null;
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    let context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (typeof OffscreenCanvas !== 'undefined') {
      context = new OffscreenCanvas(w, h).getContext('2d');
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      context = canvas.getContext('2d');
    }
    if (!context) return null;
    context.drawImage(image, 0, 0, w, h);
    return context.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
}
