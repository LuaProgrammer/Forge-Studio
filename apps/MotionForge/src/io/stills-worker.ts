// Packs single frames as PNG or WebP pictures, off the main thread (several of these run side by side).
self.onmessage = async (e: MessageEvent) => {
  const { i, pic, type, quality } = e.data as { i: number; pic: ImageBitmap; type: string; quality?: number };
  try {
    const c = new OffscreenCanvas(pic.width, pic.height); c.getContext('2d')!.drawImage(pic, 0, 0); pic.close();
    const b = await (await c.convertToBlob({ type, quality })).arrayBuffer();
    (self as any).postMessage({ i, b }, [b]);
  } catch (err) { (self as any).postMessage({ i, error: String(err) }); }
};
