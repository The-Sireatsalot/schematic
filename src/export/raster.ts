/** Read the pixel size the SVG declares, so the raster keeps the same aspect. */
export function svgSize(svg: string): { width: number; height: number } {
  const width = /\swidth="(\d+(?:\.\d+)?)"/.exec(svg)?.[1];
  const height = /\sheight="(\d+(?:\.\d+)?)"/.exec(svg)?.[1];
  if (!width || !height) throw new Error('The diagram SVG has no pixel size.');
  return { width: Number(width), height: Number(height) };
}

/**
 * Rasterise an SVG diagram through the browser's own decoder. Kept apart from
 * `diagram.ts` because the pure SVG renderer must stay runnable in Node.
 */
export async function svgToPngBlob(svg: string, scale = 2): Promise<Blob> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('PNG export needs a browser canvas.');
  }
  const size = svgSize(svg);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.decoding = 'sync';
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not rasterise the diagram.'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(size.width * scale));
    canvas.height = Math.max(1, Math.round(size.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable.');
    ctx.fillStyle = '#17191c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('PNG encoding failed.');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}
