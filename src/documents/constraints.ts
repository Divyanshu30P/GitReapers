import type { FieldDescriptor } from '../scanner/types';

export type DocumentIntent = 'photo' | 'resume' | 'id' | 'certificate' | 'other' | 'ambiguous';

export type OutputDocumentMime = 'image/jpeg' | 'image/png' | 'application/pdf';

export interface ParsedFileConstraints {
  intent: DocumentIntent;
  allowedMimes: string[];
  allowedExtensions: string[];
  preferredOutputMime?: OutputDocumentMime;
  minBytes?: number;
  maxBytes?: number;
  strictMax: boolean;
  exactWidth?: number;
  exactHeight?: number;
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
  conflicts: string[];
  warnings: string[];
  summary: string;
}

function unitMultiplier(unitRaw: string): number {
  const u = unitRaw.toLowerCase();
  if (u === 'kib') return 1024;
  if (u === 'mib') return 1024 * 1024;
  if (u === 'kb') return 1000;
  if (u === 'mb') return 1_000_000;
  if (u === 'b' || u === 'bytes') return 1;
  return 1000;
}

export function detectDocumentIntent(descriptor: FieldDescriptor): DocumentIntent {
  const text = [
    descriptor.primaryLabel,
    ...descriptor.labels,
    descriptor.helperText,
    descriptor.ariaDescribedByText,
    descriptor.fieldsetLegend,
    descriptor.sectionHeading,
  ]
    .join(' ')
    .toLowerCase();

  if (/\b(passport\s*photo|photograph|profile\s*photo|photo\s*upload|headshot|फोटो)\b/.test(text) && !/\bid\b/.test(text)) {
    return 'photo';
  }
  if (/\b(resume|cv|curriculum\s*vitae|बायोडाटा)\b/.test(text)) {
    return 'resume';
  }
  if (/\b(student\s*id|id\s*card|identity\s*(card|proof)|photo\s*id|college\s*id|govt\s*id)\b/.test(text)) {
    return 'id';
  }
  if (/\b(signature|sign)\b/.test(text) && !/\b(id|passport|resume)\b/.test(text)) {
    return 'other';
  }
  if (/\b(marksheet|transcript|certificate|bonafide)\b/.test(text)) {
    return 'certificate';
  }
  // Check bare "photo" vs generic "document"
  if (/\bphoto\b/.test(text) && !/\bdocument\b/.test(text)) {
    return 'photo';
  }
  return 'ambiguous';
}

export function parseFileConstraints(descriptor: FieldDescriptor): ParsedFileConstraints {
  const intent = detectDocumentIntent(descriptor);
  const text = [
    descriptor.primaryLabel,
    ...descriptor.labels,
    descriptor.helperText,
    descriptor.ariaDescribedByText,
  ]
    .filter(Boolean)
    .join(' ');
  const low = text.toLowerCase();

  const allowedMimes = new Set<string>();
  const allowedExtensions = new Set<string>();
  const conflicts: string[] = [];
  const warnings: string[] = [];

  // Parse accept attribute
  const accept = (descriptor.constraints.accept ?? '').trim();
  if (accept) {
    for (const part of accept.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      if (part === '.jpg' || part === '.jpeg' || part === 'image/jpeg') {
        allowedMimes.add('image/jpeg');
        allowedExtensions.add('.jpg');
        allowedExtensions.add('.jpeg');
      } else if (part === '.png' || part === 'image/png') {
        allowedMimes.add('image/png');
        allowedExtensions.add('.png');
      } else if (part === '.webp' || part === 'image/webp') {
        allowedMimes.add('image/webp');
        allowedExtensions.add('.webp');
      } else if (part === 'image/*') {
        allowedMimes.add('image/jpeg');
        allowedMimes.add('image/png');
        allowedExtensions.add('.jpg');
        allowedExtensions.add('.jpeg');
        allowedExtensions.add('.png');
      } else if (part === '.pdf' || part === 'application/pdf') {
        allowedMimes.add('application/pdf');
        allowedExtensions.add('.pdf');
      } else if (part.startsWith('.')) {
        allowedExtensions.add(part);
      } else {
        allowedMimes.add(part);
      }
    }
  }

  // Parse text MIME requirements ("JPG only", "PDF only", "JPEG/PNG")
  const textMimes = new Set<string>();
  if (/\b(jpg|jpeg)\s*only\b/.test(low)) {
    textMimes.add('image/jpeg');
    allowedExtensions.add('.jpg');
    allowedExtensions.add('.jpeg');
  } else {
    if (/\b(jpg|jpeg)\b/.test(low)) {
      textMimes.add('image/jpeg');
      allowedExtensions.add('.jpg');
    }
    if (/\bpng\b/.test(low)) {
      textMimes.add('image/png');
      allowedExtensions.add('.png');
    }
  }
  if (/\bpdf\s*only\b/.test(low) || /\bpdf\b/.test(low)) {
    textMimes.add('application/pdf');
    allowedExtensions.add('.pdf');
  }

  if (allowedMimes.size > 0 && textMimes.size > 0) {
    // Check intersection for conflict (e.g. accept="application/pdf" with text "JPG only")
    const intersection = Array.from(allowedMimes).filter((m) => textMimes.has(m));
    if (intersection.length === 0) {
      conflicts.push(
        `Conflicting format requirements: input accept="${accept}" conflicts with instructions "${text}"`,
      );
    } else if (/\bonly\b/.test(low)) {
      allowedMimes.clear();
      for (const m of intersection) allowedMimes.add(m);
    }
  } else if (allowedMimes.size === 0 && textMimes.size > 0) {
    for (const m of textMimes) allowedMimes.add(m);
  }

  // If "JPG only" appears in text, force JPEG-only
  if (/\b(jpg|jpeg)\s*only\b/.test(low) && allowedMimes.has('image/jpeg')) {
    allowedMimes.clear();
    allowedMimes.add('image/jpeg');
  }

  let minBytes: number | undefined;
  let maxBytes: number | undefined;
  let strictMax = false;

  // Parse byte range e.g. "20–50 KB", "20-50 KB", "20 to 50 KiB"
  const rangeMatch = /(\d+(?:\.\d+)?)\s*(?:–|-|to)\s*(\d+(?:\.\d+)?)\s*(kib|mib|kb|mb|bytes|b)\b/i.exec(text);
  if (rangeMatch) {
    const mult = unitMultiplier(rangeMatch[3]!);
    minBytes = Math.round(Number(rangeMatch[1]) * mult);
    maxBytes = Math.round(Number(rangeMatch[2]) * mult);
  } else {
    // Strict under (<): "under 2 MB", "less than 50 KB", "below 1 MiB", "< 50 KB"
    const underMatch = /\b(?:under|less\s*than|below|<)\s*(\d+(?:\.\d+)?)\s*(kib|mib|kb|mb|bytes|b)\b/i.exec(text);
    if (underMatch) {
      maxBytes = Math.round(Number(underMatch[1]) * unitMultiplier(underMatch[2]!));
      strictMax = true;
    }

    // Inclusive max (<=): "max 50 KB", "maximum 2 MB", "up to 50 KB", "at most 50 KB", "<= 50 KB"
    const maxMatch = /\b(?:max(?:imum)?|up\s*to|at\s*most|not\s*exceeding|<=)\s*(\d+(?:\.\d+)?)\s*(kib|mib|kb|mb|bytes|b)\b/i.exec(text);
    if (maxMatch) {
      const parsedMax = Math.round(Number(maxMatch[1]) * unitMultiplier(maxMatch[2]!));
      if (maxBytes === undefined || parsedMax < maxBytes) {
        maxBytes = parsedMax;
        strictMax = false;
      }
    }

    // Minimum size: "min 20 KB", "at least 20 KB"
    const minMatch = /\b(?:min(?:imum)?|at\s*least|>=)\s*(\d+(?:\.\d+)?)\s*(kib|mib|kb|mb|bytes|b)\b/i.exec(text);
    if (minMatch) {
      minBytes = Math.round(Number(minMatch[1]) * unitMultiplier(minMatch[2]!));
    }
  }

  if (minBytes !== undefined && maxBytes !== undefined && minBytes > maxBytes) {
    conflicts.push(`Impossible size range: minimum (${minBytes} B) exceeds maximum (${maxBytes} B)`);
  }

  // Parse pixel dimensions: "200 × 230 px", "200x230 px", "200 x 230"
  let exactWidth: number | undefined;
  let exactHeight: number | undefined;
  const dimMatch = /(\d{2,4})\s*[×xX*]\s*(\d{2,4})\s*(?:px|pixels)?/i.exec(text);
  if (dimMatch) {
    exactWidth = Number(dimMatch[1]);
    exactHeight = Number(dimMatch[2]);
  }

  if (intent === 'ambiguous') {
    warnings.push('Document purpose is ambiguous — never auto-attach an ID or private file without user choice');
  }

  const summaryParts: string[] = [];
  if (allowedMimes.size > 0) summaryParts.push(Array.from(allowedMimes).join(' or '));
  if (minBytes !== undefined && maxBytes !== undefined) {
    summaryParts.push(`${minBytes.toLocaleString()}–${maxBytes.toLocaleString()} bytes`);
  } else if (maxBytes !== undefined) {
    summaryParts.push(`${strictMax ? '<' : '≤'} ${maxBytes.toLocaleString()} bytes`);
  }
  if (exactWidth && exactHeight) {
    summaryParts.push(`${exactWidth}×${exactHeight} px`);
  }

  return {
    intent,
    allowedMimes: Array.from(allowedMimes),
    allowedExtensions: Array.from(allowedExtensions),
    minBytes,
    maxBytes,
    strictMax,
    exactWidth,
    exactHeight,
    conflicts,
    warnings,
    summary: summaryParts.join(' · ') || 'No explicit constraints detected',
  };
}

export function isByteSizeCompliant(bytes: number, constraints: ParsedFileConstraints): { ok: boolean; reason?: string } {
  if (constraints.minBytes !== undefined && bytes < constraints.minBytes) {
    return { ok: false, reason: `File size ${bytes.toLocaleString()} B is below minimum ${constraints.minBytes.toLocaleString()} B` };
  }
  if (constraints.maxBytes !== undefined) {
    if (constraints.strictMax) {
      if (bytes >= constraints.maxBytes) {
        return {
          ok: false,
          reason: `File size ${bytes.toLocaleString()} B fails strict "under ${constraints.maxBytes.toLocaleString()} B" requirement`,
        };
      }
    } else if (bytes > constraints.maxBytes) {
      return {
        ok: false,
        reason: `File size ${bytes.toLocaleString()} B exceeds maximum ${constraints.maxBytes.toLocaleString()} B`,
      };
    }
  }
  return { ok: true };
}
