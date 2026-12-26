import { isByteSizeCompliant, type ParsedFileConstraints } from './constraints';

export interface PreparedDocumentResult {
  ok: boolean;
  originalName: string;
  originalMime: string;
  originalBytes: number;
  outputName: string;
  outputMime: string;
  outputBytes: number;
  outputData?: Uint8Array;
  width?: number;
  height?: number;
  converted: boolean;
  croppedOrPadded: boolean;
  notes: string[];
  error?: string;
}

export function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

export function isPdfBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

function replaceExtension(filename: string, newExt: string): string {
  const idx = filename.lastIndexOf('.');
  const base = idx > 0 ? filename.slice(0, idx) : filename;
  return `${base}${newExt}`;
}

async function encodeCanvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error(`Canvas encoding failed for ${mime}`));
        else resolve(blob);
      },
      mime,
      quality,
    );
  });
}

async function decodeImageToCanvasSource(bytes: Uint8Array, mime: string): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, dx: number, dy: number, dw: number, dh: number) => void; cleanup: () => void }> {
  const blob = new Blob([new Uint8Array(bytes)], { type: mime });
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, dx, dy, dw, dh) => ctx.drawImage(bitmap, dx, dy, dw, dh),
      cleanup: () => bitmap.close(),
    };
  }
  // Fallback via HTMLImageElement
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, dx, dy, dw, dh) => ctx.drawImage(img, dx, dy, dw, dh),
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/**
 * Prepares a derived compliant copy of a vault document without mutating the original bytes.
 */
export async function prepareCompliantDocument(
  source: { bytes: Uint8Array; mime: string; name: string },
  constraints: ParsedFileConstraints,
): Promise<PreparedDocumentResult> {
  const baseFail = (error: string): PreparedDocumentResult => ({
    ok: false,
    originalName: source.name,
    originalMime: source.mime,
    originalBytes: source.bytes.length,
    outputName: source.name,
    outputMime: source.mime,
    outputBytes: source.bytes.length,
    converted: false,
    croppedOrPadded: false,
    notes: [],
    error,
  });

  if (constraints.conflicts.length > 0) {
    return baseFail(constraints.conflicts.join('; '));
  }

  // Handle PDF
  if (source.mime === 'application/pdf') {
    if (!isPdfBytes(source.bytes)) {
      return baseFail('Source file is not a valid PDF document.');
    }
    if (constraints.allowedMimes.length > 0 && !constraints.allowedMimes.includes('application/pdf')) {
      return baseFail(`Field requires ${constraints.allowedMimes.join(' or ')}, but source document is PDF. Never fake conversion by renaming.`);
    }
    const sizeCheck = isByteSizeCompliant(source.bytes.length, constraints);
    if (!sizeCheck.ok) {
      return baseFail(`${sizeCheck.reason}. Please upload a smaller PDF copy in your Profile.`);
    }
    return {
      ok: true,
      originalName: source.name,
      originalMime: source.mime,
      originalBytes: source.bytes.length,
      outputName: source.name,
      outputMime: 'application/pdf',
      outputBytes: source.bytes.length,
      outputData: source.bytes, // Preserves original compliant PDF bytes
      converted: false,
      croppedOrPadded: false,
      notes: ['Preserved compliant original PDF bytes without modification'],
    };
  }

  // Handle images (PNG / JPEG)
  if (!source.mime.startsWith('image/')) {
    return baseFail(`Unsupported document MIME type "${source.mime}".`);
  }
  if (constraints.allowedMimes.length > 0 && !constraints.allowedMimes.some((m) => m.startsWith('image/'))) {
    return baseFail(`Field expects ${constraints.allowedMimes.join(' or ')}, not an image.`);
  }

  const targetMime =
    constraints.allowedMimes.length > 0
      ? constraints.allowedMimes.includes('image/jpeg') && !constraints.allowedMimes.includes(source.mime)
        ? 'image/jpeg'
        : constraints.allowedMimes.includes(source.mime)
          ? source.mime
          : constraints.allowedMimes[0]!
      : source.mime;

  const targetExt = targetMime === 'image/jpeg' ? '.jpg' : '.png';
  const outputName = targetMime !== source.mime ? replaceExtension(source.name, targetExt) : source.name;

  // Check if original image already satisfies everything untouched
  const pngDims = source.mime === 'image/png' ? readPngDimensions(source.bytes) : null;
  const origSizeCheck = isByteSizeCompliant(source.bytes.length, constraints);
  const dimsMatchAlready =
    !constraints.exactWidth ||
    !constraints.exactHeight ||
    (pngDims && pngDims.width === constraints.exactWidth && pngDims.height === constraints.exactHeight);

  if (targetMime === source.mime && origSizeCheck.ok && dimsMatchAlready) {
    return {
      ok: true,
      originalName: source.name,
      originalMime: source.mime,
      originalBytes: source.bytes.length,
      outputName,
      outputMime: targetMime,
      outputBytes: source.bytes.length,
      outputData: source.bytes,
      width: pngDims?.width,
      height: pngDims?.height,
      converted: false,
      croppedOrPadded: false,
      notes: ['Original image already satisfies format, dimension, and byte-size constraints'],
    };
  }

  if (typeof document === 'undefined') {
    return baseFail('Image conversion requires a browser Canvas environment.');
  }

  const decoded = await decodeImageToCanvasSource(source.bytes, source.mime);
  try {
    const targetW = constraints.exactWidth ?? decoded.width;
    const targetH = constraints.exactHeight ?? decoded.height;
    const croppedOrPadded = Boolean(constraints.exactWidth && constraints.exactHeight && (decoded.width !== targetW || decoded.height !== targetH));

    const renderAtScale = async (scale: number, quality: number): Promise<{ bytes: Uint8Array; w: number; h: number }> => {
      const w = Math.max(1, Math.round(targetW * scale));
      const h = Math.max(1, Math.round(targetH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');

      // White background when converting PNG/alpha to JPEG or padding
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      // Preserve aspect ratio: contain/center or cover-crop carefully without stretching
      const srcAspect = decoded.width / decoded.height;
      const dstAspect = w / h;
      let drawW = w;
      let drawH = h;
      let dx = 0;
      let dy = 0;
      if (Math.abs(srcAspect - dstAspect) > 0.01) {
        if (srcAspect > dstAspect) {
          drawW = w;
          drawH = w / srcAspect;
          dy = (h - drawH) / 2;
        } else {
          drawH = h;
          drawW = h * srcAspect;
          dx = (w - drawW) / 2;
        }
      }

      decoded.draw(ctx, dx, dy, drawW, drawH);
      const blob = await encodeCanvasToBlob(canvas, targetMime, targetMime === 'image/jpeg' ? quality : undefined);
      const arr = new Uint8Array(await blob.arrayBuffer());
      return { bytes: arr, w, h };
    };

    const maxBytes = constraints.maxBytes;
    const minBytes = constraints.minBytes ?? 0;

    // Bounded quality search
    const qualities = targetMime === 'image/jpeg' ? [0.92, 0.85, 0.78, 0.7, 0.6, 0.5, 0.4, 0.32] : [1.0];
    const scales = constraints.exactWidth && constraints.exactHeight ? [1.0] : [1.0, 0.85, 0.7, 0.55];

    let bestAttempt: { bytes: Uint8Array; w: number; h: number } | null = null;
    for (const scale of scales) {
      for (const q of qualities) {
        const attempt = await renderAtScale(scale, q);
        bestAttempt = attempt;
        const capOk =
          maxBytes === undefined
            ? true
            : constraints.strictMax
              ? attempt.bytes.length < maxBytes
              : attempt.bytes.length <= maxBytes;
        const minOk = attempt.bytes.length >= minBytes;
        if (capOk && minOk) {
          const notes: string[] = [];
          if (targetMime !== source.mime) notes.push(`Converted ${source.mime} → ${targetMime} on white background`);
          if (croppedOrPadded) notes.push(`Fitted aspect-preserving copy to ${attempt.w}×${attempt.h} px`);
          if (targetMime === 'image/jpeg') notes.push(`JPEG quality ${Math.round(q * 100)}% (${attempt.bytes.length.toLocaleString()} B)`);

          return {
            ok: true,
            originalName: source.name,
            originalMime: source.mime,
            originalBytes: source.bytes.length,
            outputName,
            outputMime: targetMime,
            outputBytes: attempt.bytes.length,
            outputData: attempt.bytes,
            width: attempt.w,
            height: attempt.h,
            converted: targetMime !== source.mime,
            croppedOrPadded,
            notes,
          };
        }
      }
    }

    return baseFail(
      `Could not satisfy constraints without degrading legibility (smallest attempt: ${bestAttempt?.bytes.length.toLocaleString() ?? '?'} B; required ${constraints.summary}).`,
    );
  } finally {
    decoded.cleanup();
  }
}
