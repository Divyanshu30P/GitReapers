import { isByteSizeCompliant, type OutputDocumentMime, type ParsedFileConstraints } from './constraints';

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

interface DecodedCanvasSource {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, dx: number, dy: number, dw: number, dh: number) => void;
  cleanup: () => void;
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

/**
 * Packages raw JPEG bytes into a spec-compliant single-page PDF 1.4 document using /DCTDecode
 * with zero external dependencies. Works identically in Chrome MV3 extension, web app, and Node.
 */
export function buildPdfFromJpegBytes(jpegBytes: Uint8Array, widthPx: number, heightPx: number): Uint8Array {
  // Fit page size cleanly in PDF points (72 pt/in), keeping reasonable max dimensions
  const wPt = Math.max(72, Math.min(792, Math.round(widthPx * 0.75)));
  const hPt = Math.max(72, Math.min(1008, Math.round((wPt * heightPx) / Math.max(1, widthPx))));
  const contentStream = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
  const encoder = new TextEncoder();

  const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const chunks: Uint8Array[] = [header];
  const offsets: number[] = [0];
  let cursor = header.length;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    cursor += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    cursor += b.length;
  };

  // Obj 1: Catalog
  offsets.push(cursor);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets.push(cursor);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Obj 3: Page
  offsets.push(cursor);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\nendobj\n`,
  );

  // Obj 4: Contents
  offsets.push(cursor);
  pushStr(`4 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

  // Obj 5: Image XObject (/DCTDecode)
  offsets.push(cursor);
  pushStr(
    `5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(widthPx)} /Height ${Math.round(heightPx)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  const xrefOffset = cursor;
  pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i += 1) {
    pushStr(`${String(offsets[i]!).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const total = new Uint8Array(cursor);
  let pos = 0;
  for (const c of chunks) {
    total.set(c, pos);
    pos += c.length;
  }
  return total;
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

async function decodeImageToCanvasSource(bytes: Uint8Array, mime: string): Promise<DecodedCanvasSource> {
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

function resolvePdfWorkerSrc(): string {
  const g = globalThis as { chrome?: { runtime?: { getURL?: (p: string) => string } } };
  if (typeof g.chrome?.runtime?.getURL === 'function') {
    return g.chrome.runtime.getURL('pdfjs/pdf.worker.min.mjs');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/pdfjs/pdf.worker.min.mjs`;
  }
  return '/pdfjs/pdf.worker.min.mjs';
}

async function renderPdfFirstPageToCanvasSource(pdfBytes: Uint8Array): Promise<DecodedCanvasSource> {
  if (typeof document === 'undefined') {
    throw new Error('PDF rasterization requires a browser Canvas environment.');
  }
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = resolvePdfWorkerSrc();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  try {
    const page = await doc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2.0, 2000 / Math.max(1, baseViewport.width, baseViewport.height));
    const viewport = page.getViewport({ scale: Math.max(1, targetScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable for PDF conversion');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    return {
      width: canvas.width,
      height: canvas.height,
      draw: (dstCtx, dx, dy, dw, dh) => dstCtx.drawImage(canvas, dx, dy, dw, dh),
      cleanup: () => {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  } finally {
    await loadingTask.destroy();
  }
}

function drawDecodedAspectPreserving(
  decoded: DecodedCanvasSource,
  targetW: number,
  targetH: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);

  const srcAspect = decoded.width / Math.max(1, decoded.height);
  const dstAspect = targetW / Math.max(1, targetH);
  let drawW = targetW;
  let drawH = targetH;
  let dx = 0;
  let dy = 0;
  if (Math.abs(srcAspect - dstAspect) > 0.01) {
    if (srcAspect > dstAspect) {
      drawW = targetW;
      drawH = targetW / srcAspect;
      dy = (targetH - drawH) / 2;
    } else {
      drawH = targetH;
      drawW = targetH * srcAspect;
      dx = (targetW - drawW) / 2;
    }
  }
  decoded.draw(ctx, dx, dy, drawW, drawH);
  return canvas;
}

function resolveTargetMime(sourceMime: string, constraints: ParsedFileConstraints): OutputDocumentMime {
  if (constraints.preferredOutputMime) {
    return constraints.preferredOutputMime;
  }
  if (constraints.allowedMimes.length > 0) {
    if (constraints.allowedMimes.includes(sourceMime)) {
      if (sourceMime === 'image/jpeg' || sourceMime === 'image/png' || sourceMime === 'application/pdf') {
        return sourceMime;
      }
    }
    if (constraints.allowedMimes.includes('image/jpeg') && sourceMime.startsWith('image/')) {
      return 'image/jpeg';
    }
    if (constraints.allowedMimes.includes('image/png') && sourceMime.startsWith('image/')) {
      return 'image/png';
    }
    for (const m of constraints.allowedMimes) {
      if (m === 'image/jpeg' || m === 'image/png' || m === 'application/pdf') {
        return m;
      }
    }
  }
  if (sourceMime === 'application/pdf' || sourceMime === 'image/png' || sourceMime === 'image/jpeg') {
    return sourceMime;
  }
  return 'image/png';
}

function extForMime(mime: OutputDocumentMime): string {
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/png') return '.png';
  return '.pdf';
}

/**
 * Prepares a derived compliant copy of a vault document without mutating the original bytes.
 * Supports PDF <-> PNG/JPEG and PNG <-> JPEG conversions, dimension fitting, and byte compression locally.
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

  const isSourcePdf = source.mime === 'application/pdf';
  const isSourceImage = source.mime.startsWith('image/');
  if (!isSourcePdf && !isSourceImage) {
    return baseFail(`Unsupported document MIME type "${source.mime}".`);
  }

  if (isSourcePdf && !isPdfBytes(source.bytes)) {
    return baseFail('Source file is not a valid PDF document.');
  }

  const targetMime = resolveTargetMime(source.mime, constraints);
  const outputName = targetMime !== source.mime ? replaceExtension(source.name, extForMime(targetMime)) : source.name;

  // Fast path: untouched compliant PDF
  if (isSourcePdf && targetMime === 'application/pdf') {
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
      outputData: source.bytes,
      converted: false,
      croppedOrPadded: false,
      notes: ['Preserved compliant original PDF bytes without modification'],
    };
  }

  // Fast path: untouched compliant image
  if (isSourceImage && targetMime === source.mime) {
    const pngDims = source.mime === 'image/png' ? readPngDimensions(source.bytes) : null;
    const origSizeCheck = isByteSizeCompliant(source.bytes.length, constraints);
    const dimsMatchAlready =
      !constraints.exactWidth ||
      !constraints.exactHeight ||
      (pngDims && pngDims.width === constraints.exactWidth && pngDims.height === constraints.exactHeight);

    if (origSizeCheck.ok && dimsMatchAlready) {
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
  }

  if (typeof document === 'undefined') {
    return baseFail(
      isSourcePdf
        ? 'PDF-to-image conversion requires a browser Canvas environment.'
        : 'Image/PDF format conversion requires a browser Canvas environment.',
    );
  }

  const decoded = isSourcePdf
    ? await renderPdfFirstPageToCanvasSource(source.bytes)
    : await decodeImageToCanvasSource(source.bytes, source.mime);

  try {
    const targetW = constraints.exactWidth ?? decoded.width;
    const targetH = constraints.exactHeight ?? decoded.height;
    const croppedOrPadded = Boolean(
      constraints.exactWidth && constraints.exactHeight && (decoded.width !== targetW || decoded.height !== targetH),
    );

    const maxBytes = constraints.maxBytes;
    const minBytes = constraints.minBytes ?? 0;

    // Encode target PDF (wrapping compressed JPEG stream)
    if (targetMime === 'application/pdf') {
      const qualities = [0.92, 0.85, 0.78, 0.7, 0.6, 0.5, 0.4];
      const scales = [1.0, 0.85, 0.7, 0.55];
      let bestAttempt: { bytes: Uint8Array; w: number; h: number } | null = null;

      for (const scale of scales) {
        const w = Math.max(1, Math.round(targetW * scale));
        const h = Math.max(1, Math.round(targetH * scale));
        const canvas = drawDecodedAspectPreserving(decoded, w, h);
        for (const q of qualities) {
          const jpegBlob = await encodeCanvasToBlob(canvas, 'image/jpeg', q);
          const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
          const pdfBytes = buildPdfFromJpegBytes(jpegBytes, w, h);
          bestAttempt = { bytes: pdfBytes, w, h };

          const capOk =
            maxBytes === undefined
              ? true
              : constraints.strictMax
                ? pdfBytes.length < maxBytes
                : pdfBytes.length <= maxBytes;
          const minOk = pdfBytes.length >= minBytes;
          if (capOk && minOk) {
            return {
              ok: true,
              originalName: source.name,
              originalMime: source.mime,
              originalBytes: source.bytes.length,
              outputName,
              outputMime: 'application/pdf',
              outputBytes: pdfBytes.length,
              outputData: pdfBytes,
              width: w,
              height: h,
              converted: true,
              croppedOrPadded,
              notes: [`Converted ${source.mime} → application/pdf (${pdfBytes.length.toLocaleString()} B)`],
            };
          }
        }
      }

      return baseFail(
        `Could not satisfy PDF byte limits (smallest attempt: ${bestAttempt?.bytes.length.toLocaleString() ?? '?'} B; required ${constraints.summary}).`,
      );
    }

    // Encode target PNG or JPEG
    const qualities = targetMime === 'image/jpeg' ? [0.92, 0.85, 0.78, 0.7, 0.6, 0.5, 0.4, 0.32] : [1.0];
    const scales = constraints.exactWidth && constraints.exactHeight ? [1.0] : [1.0, 0.85, 0.7, 0.55];

    let bestAttempt: { bytes: Uint8Array; w: number; h: number } | null = null;
    for (const scale of scales) {
      const w = Math.max(1, Math.round(targetW * scale));
      const h = Math.max(1, Math.round(targetH * scale));
      const canvas = drawDecodedAspectPreserving(decoded, w, h);
      for (const q of qualities) {
        const blob = await encodeCanvasToBlob(canvas, targetMime, targetMime === 'image/jpeg' ? q : undefined);
        const arr = new Uint8Array(await blob.arrayBuffer());
        bestAttempt = { bytes: arr, w, h };

        const capOk =
          maxBytes === undefined
            ? true
            : constraints.strictMax
              ? arr.length < maxBytes
              : arr.length <= maxBytes;
        const minOk = arr.length >= minBytes;
        if (capOk && minOk) {
          const notes: string[] = [];
          if (targetMime !== source.mime) {
            notes.push(
              isSourcePdf
                ? `Converted PDF page 1 → ${targetMime}`
                : `Converted ${source.mime} → ${targetMime} on white background`,
            );
          }
          if (croppedOrPadded) notes.push(`Fitted aspect-preserving copy to ${w}×${h} px`);
          if (targetMime === 'image/jpeg') notes.push(`JPEG quality ${Math.round(q * 100)}% (${arr.length.toLocaleString()} B)`);

          return {
            ok: true,
            originalName: source.name,
            originalMime: source.mime,
            originalBytes: source.bytes.length,
            outputName,
            outputMime: targetMime,
            outputBytes: arr.length,
            outputData: arr,
            width: w,
            height: h,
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
