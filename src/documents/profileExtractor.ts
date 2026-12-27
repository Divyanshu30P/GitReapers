import { format, isValid, parse } from 'date-fns';
import { isPdfBytes } from './processor';
import { parseStrictIsoCalendarDate } from '../transforms/dates';

export interface ExtractedProfileField {
  path: string;
  label: string;
  value: string;
}

export interface ExtractedProfileResult {
  fields: ExtractedProfileField[];
  person: {
    fullName?: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    dob?: string;
    gender?: 'Female' | 'Male' | 'Non-binary' | 'Prefer not to say' | 'Other';
  };
  family: {
    fatherName?: string;
    motherName?: string;
    guardianName?: string;
  };
  address: {
    line1?: string;
    city?: string;
    state?: string;
    postalCode?: string;
  };
  links: {
    linkedin?: string;
    github?: string;
    portfolio?: string;
  };
  education: {
    degree?: string;
    institution?: string;
    cgpa?: string;
    class12Pct?: string;
    class10Pct?: string;
    graduationYear?: string;
  };
  customFacts: Array<{ key: string; value: string }>;
  rawLineCount: number;
  pageCount: number;
}

const MAX_EXTRACTION_PAGES = 5;

const DOB_DATE_FORMATS = [
  'yyyy-MM-dd',
  'yyyy/MM/dd',
  'dd/MM/yyyy',
  'd/M/yyyy',
  'dd-MM-yyyy',
  'd-M-yyyy',
  'dd.MM.yyyy',
  'd.M.yyyy',
  'dd MMM yyyy',
  'd MMM yyyy',
  'dd MMMM yyyy',
  'd MMMM yyyy',
  'MMM dd, yyyy',
  'MMMM dd, yyyy',
  'MMM d, yyyy',
  'MMMM d, yyyy',
];

function resolvePdfWorkerSrc(): string | undefined {
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    return chrome.runtime.getURL('pdfjs/pdf.worker.min.mjs');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/pdfjs/pdf.worker.min.mjs`;
  }
  return undefined;
}

function cleanValue(raw: string): string {
  return raw
    .replace(/^[\s:|–—-]+/, '')
    .replace(/[\s]+/g, ' ')
    .trim();
}

export function normalizeDateStringToIso(raw: string): string | null {
  const trimmed = cleanValue(raw)
    .replace(/(\d{1,2})(st|nd|rd|th)\b/gi, '$1')
    .replace(/\s+/g, ' ');
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return parseStrictIsoCalendarDate(trimmed) ? trimmed : null;
  }

  for (const fmt of DOB_DATE_FORMATS) {
    const parsed = parse(trimmed, fmt, new Date(2000, 0, 1));
    if (isValid(parsed)) {
      const year = parsed.getFullYear();
      if (year >= 1920 && year <= 2030) {
        const iso = format(parsed, 'yyyy-MM-dd');
        if (parseStrictIsoCalendarDate(iso)) {
          return iso;
        }
      }
    }
  }
  return null;
}

function normalizeGenderValue(
  raw: string,
): 'Female' | 'Male' | 'Non-binary' | 'Prefer not to say' | 'Other' | undefined {
  const lower = cleanValue(raw).toLowerCase();
  if (!lower) return undefined;
  if (/\b(female|woman|girl|f)\b/i.test(lower) && !/\bmale\b/i.test(lower.replace(/female/gi, ''))) {
    return 'Female';
  }
  if (/\b(male|man|boy|m)\b/i.test(lower)) {
    return 'Male';
  }
  if (/\b(non[- ]?binary|nb)\b/i.test(lower)) {
    return 'Non-binary';
  }
  if (/\bprefer\s+not\s+to\s+say\b/i.test(lower)) {
    return 'Prefer not to say';
  }
  if (/\b(other|transgender)\b/i.test(lower)) {
    return 'Other';
  }
  return undefined;
}

function normalizePhoneValue(raw: string): string | undefined {
  const match = raw.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,5}\)?[\s.-]?)?\d{5}[\s.-]?\d{5}|\+?\d[\d\s.-]{8,14}\d/);
  if (!match) return undefined;
  const compact = match[0].replace(/[^\d+]/g, '');
  const digits = compact.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    const local = digits.slice(2);
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return compact.startsWith('+') ? compact : `+${digits}`;
  }
  return undefined;
}

function isLikelyPersonName(line: string): boolean {
  const cleaned = line.trim();
  if (!cleaned || cleaned.length < 3 || cleaned.length > 60) return false;
  if (/@|http|www\.|\d{3,}|[:/\\|•·]/i.test(cleaned)) return false;
  if (
    /^(resume|curriculum vitae|cv|bio[-\s]?data|profile|summary|education|experience|skills|projects|contact|address|declaration|objective|application|admit card|registration)/i.test(
      cleaned,
    )
  ) {
    return false;
  }
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((w) => /^[A-Za-z][A-Za-z'.-]{1,24}$/.test(w));
}

function splitNameParts(fullName: string): { firstName?: string; lastName?: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return {};
  if (parts.length === 1) return { firstName: first };
  return {
    firstName: first,
    lastName: parts.slice(1).join(' '),
  };
}

function pushUniqueUrl(raw: string, pattern: RegExp): string | undefined {
  const match = raw.match(pattern);
  if (!match) return undefined;
  const val = match[0].replace(/[),.;]+$/, '');
  return /^https?:\/\//i.test(val) ? val : `https://${val}`;
}

export function extractProfileFieldsFromLines(
  lines: string[],
  pageCount = 1,
): ExtractedProfileResult {
  const cleanLines = lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const fullText = cleanLines.join('\n');

  const person: ExtractedProfileResult['person'] = {};
  const family: ExtractedProfileResult['family'] = {};
  const address: ExtractedProfileResult['address'] = {};
  const links: ExtractedProfileResult['links'] = {};
  const education: ExtractedProfileResult['education'] = {};
  const customFacts: Array<{ key: string; value: string }> = [];

  const seenFactKeys = new Set<string>();
  const addFact = (key: string, value: string) => {
    const cleanVal = cleanValue(value);
    if (!cleanVal || seenFactKeys.has(key.toLowerCase())) return;
    seenFactKeys.add(key.toLowerCase());
    customFacts.push({ key, value: cleanVal });
  };

  // Pass 1: Labelled key-value pairs per line
  for (const line of cleanLines) {
    // Full Name
    if (!person.fullName) {
      const nameMatch = line.match(
        /^(?:full\s*name|candidate(?:'s)?\s*name|applicant(?:'s)?\s*name|student\s*name|name)\s*[:\-–]\s*(.+)$/i,
      );
      if (nameMatch?.[1]) {
        const val = cleanValue(nameMatch[1]).replace(/\s+(?:email|phone|mobile|dob).*$/i, '').trim();
        if (val.length >= 2 && val.length <= 80 && !/@/.test(val)) {
          person.fullName = val;
        }
      }
    }

    // Father's Name
    if (!family.fatherName) {
      const fatherMatch = line.match(
        /^(?:father(?:'s|s)?\s*name|s\/o|d\/o|c\/o|father)\s*[:\-–]\s*(.+)$/i,
      );
      if (fatherMatch?.[1]) {
        const val = cleanValue(fatherMatch[1]);
        if (val.length >= 2 && val.length <= 80) {
          family.fatherName = val;
        }
      }
    }

    // Mother's Name
    if (!family.motherName) {
      const motherMatch = line.match(/^(?:mother(?:'s|s)?\s*name|mother)\s*[:\-–]\s*(.+)$/i);
      if (motherMatch?.[1]) {
        const val = cleanValue(motherMatch[1]);
        if (val.length >= 2 && val.length <= 80) {
          family.motherName = val;
        }
      }
    }

    // Guardian Name
    if (!family.guardianName) {
      const guardianMatch = line.match(/^(?:guardian(?:'s|s)?\s*name|guardian)\s*[:\-–]\s*(.+)$/i);
      if (guardianMatch?.[1]) {
        const val = cleanValue(guardianMatch[1]);
        if (val.length >= 2 && val.length <= 80) {
          family.guardianName = val;
        }
      }
    }

    // Date of Birth
    if (!person.dob) {
      const dobMatch = line.match(
        /\b(?:date\s*of\s*birth|d\.?o\.?b\.?|birth\s*date|born)\s*[:\-–]?\s*([A-Za-z0-9,./\-\s]{6,25})/i,
      );
      if (dobMatch?.[1]) {
        const candidate = (dobMatch[1].split(/[|•;]/)[0] ?? '').trim();
        const iso = normalizeDateStringToIso(candidate);
        if (iso) {
          person.dob = iso;
        }
      }
    }

    // Gender
    if (!person.gender) {
      const genderMatch = line.match(/\b(?:gender|sex)\s*[:\-–]\s*([A-Za-z\s-]{1,25})/i);
      if (genderMatch?.[1]) {
        const g = normalizeGenderValue(genderMatch[1].split(/[|•,;]/)[0] ?? '');
        if (g) {
          person.gender = g;
        }
      }
    }

    // Address
    if (!address.line1) {
      const addrMatch = line.match(
        /^(?:current\s*address|permanent\s*address|residential\s*address|correspondence\s*address|address)\s*[:\-–]\s*(.+)$/i,
      );
      if (addrMatch?.[1]) {
        const val = cleanValue(addrMatch[1]);
        if (val.length >= 5) {
          address.line1 = val;
        }
      }
    }

    // City / State / PIN
    if (!address.city) {
      const cityMatch = line.match(/^(?:city|town|district|location)\s*[:\-–]\s*([A-Za-z\s.-]{2,45})$/i);
      if (cityMatch?.[1]) {
        address.city = cleanValue(cityMatch[1]);
      }
    }
    if (!address.state) {
      const stateMatch = line.match(/^(?:state|province)\s*[:\-–]\s*([A-Za-z\s.-]{2,45})$/i);
      if (stateMatch?.[1]) {
        address.state = cleanValue(stateMatch[1]);
      }
    }
    if (!address.postalCode) {
      const pinMatch = line.match(
        /\b(?:pin\s*code|pincode|postal\s*code|zip\s*code|zip)\s*[:\-–]?\s*(\d{5,6})\b/i,
      );
      if (pinMatch?.[1]) {
        address.postalCode = pinMatch[1];
      }
    }

    // Roll Number / Registration Number
    const rollMatch = line.match(
      /\b(?:roll\s*(?:no|number|#)|university\s*roll\s*(?:no|number))\s*[:\-–]?\s*([A-Za-z0-9/-]{4,32})\b/i,
    );
    if (rollMatch?.[1] && !/^(no|number|na)$/i.test(rollMatch[1])) {
      addFact('Roll Number', rollMatch[1]);
    }

    const regMatch = line.match(
      /\b(?:registration\s*(?:no|number|id)|reg\.?\s*(?:no|number)|enrolment\s*(?:no|number)|enrollment\s*(?:no|number))\s*[:\-–]?\s*([A-Za-z0-9/-]{4,32})\b/i,
    );
    if (regMatch?.[1] && !/^(no|number|na)$/i.test(regMatch[1])) {
      addFact('Registration Number', regMatch[1]);
    }

    const branchMatch = line.match(
      /\b(?:branch|specialization|stream|discipline|department)\s*[:\-–]\s*([A-Za-z0-9&(),.\s-]{3,70})/i,
    );
    if (branchMatch?.[1]) {
      addFact('Branch / Specialization', branchMatch[1].split(/[|•;]/)[0] ?? '');
    }

    // Education percentages & CGPA
    if (!education.cgpa) {
      const cgpaMatch = line.match(/\b(?:cgpa|gpa)\s*[:\-–]?\s*(\d(?:\.\d{1,2})?)\s*(?:\/\s*10|\/\s*4)?/i);
      if (cgpaMatch?.[1]) {
        education.cgpa = cgpaMatch[1];
      }
    }
    if (!education.class12Pct) {
      const x12Match = line.match(
        /(?:class\s*xii|12th|hsc|intermediate|senior\s*secondary)[^%\n]{0,40}?(\d{2}(?:\.\d{1,2})?)\s*%/i,
      );
      if (x12Match?.[1]) {
        education.class12Pct = x12Match[1];
      }
    }
    if (!education.class10Pct) {
      const x10Match = line.match(
        /(?:class\s*x\b|10th|ssc|matriculation|high\s*school)[^%\n]{0,40}?(\d{2}(?:\.\d{1,2})?)\s*%/i,
      );
      if (x10Match?.[1]) {
        education.class10Pct = x10Match[1];
      }
    }
    if (!education.degree) {
      const degMatch = line.match(
        /\b(B\.?\s*Tech|B\.?\s*E\.?|M\.?\s*Tech|B\.?\s*Sc|M\.?\s*Sc|B\.?\s*Com|M\.?\s*B\.?\s*A\.?|B\.?\s*C\.?\s*A\.?|M\.?\s*C\.?\s*A\.?|Bachelor\s+of\s+[A-Za-z\s]+|Master\s+of\s+[A-Za-z\s]+)\b/i,
      );
      if (degMatch?.[1]) {
        education.degree = degMatch[1].replace(/\s+/g, ' ').trim();
      }
    }
    if (!education.institution && /(university|institute|college|school|academy)/i.test(line)) {
      const instClean = (line.split(/[|•;]/)[0] ?? '').replace(/\(\s*\d{4}.*$/, '').trim();
      if (instClean.length >= 6 && instClean.length <= 100 && !/^(education|academic)/i.test(instClean)) {
        education.institution = instClean;
      }
    }
  }

  // Pass 2: Header / unstructured fallbacks (email, phone, top-line name, links, PIN)
  const emailMatch = fullText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (emailMatch) {
    person.email = emailMatch[0].trim();
  }

  const phoneMatch = normalizePhoneValue(fullText);
  if (phoneMatch) {
    person.phone = phoneMatch;
  }

  if (!person.fullName) {
    for (const candidateLine of cleanLines.slice(0, 6)) {
      if (isLikelyPersonName(candidateLine)) {
        person.fullName = candidateLine;
        break;
      }
    }
  }

  if (person.fullName) {
    const parts = splitNameParts(person.fullName);
    person.firstName = parts.firstName;
    person.lastName = parts.lastName;
  }

  links.linkedin = pushUniqueUrl(
    fullText,
    /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+/i,
  );
  links.github = pushUniqueUrl(
    fullText,
    /(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_-]+/i,
  );

  // Extract generic 6-digit Indian PIN code near address lines if still missing
  if (!address.postalCode) {
    const pinFallback = fullText.match(/\b([1-8]\d{5})\b/);
    if (pinFallback) {
      address.postalCode = pinFallback[1];
    }
  }

  // Extract "City, State" pattern e.g. "Bengaluru, Karnataka" or "Pune, Maharashtra"
  if (!address.city || !address.state) {
    for (const line of cleanLines.slice(0, 18)) {
      const locMatch = line.match(
        /\b([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?),\s*(Andhra Pradesh|Arunachal Pradesh|Assam|Bihar|Chhattisgarh|Delhi|New Delhi|Goa|Gujarat|Haryana|Himachal Pradesh|Jharkhand|Karnataka|Kerala|Madhya Pradesh|Maharashtra|Manipur|Meghalaya|Mizoram|Nagaland|Odisha|Punjab|Rajasthan|Sikkim|Tamil Nadu|Telangana|Tripura|Uttar Pradesh|Uttarakhand|West Bengal)\b/,
      );
      if (locMatch?.[1] && locMatch?.[2]) {
        if (!address.city) address.city = locMatch[1].trim();
        if (!address.state) address.state = locMatch[2].trim();
        break;
      }
    }
  }

  const fields: ExtractedProfileField[] = [];
  if (person.fullName) fields.push({ path: 'person.fullName', label: 'Full Name', value: person.fullName });
  if (person.email) fields.push({ path: 'person.email', label: 'Email', value: person.email });
  if (person.phone) fields.push({ path: 'person.phone', label: 'Phone', value: person.phone });
  if (person.dob) fields.push({ path: 'person.dob', label: 'Date of Birth', value: person.dob });
  if (person.gender) fields.push({ path: 'person.gender', label: 'Gender', value: person.gender });
  if (family.fatherName) fields.push({ path: 'family.fatherName', label: "Father's Name", value: family.fatherName });
  if (family.motherName) fields.push({ path: 'family.motherName', label: "Mother's Name", value: family.motherName });
  if (family.guardianName) fields.push({ path: 'family.guardianName', label: 'Guardian Name', value: family.guardianName });
  if (address.line1) fields.push({ path: 'addresses.current.line1', label: 'Current Address', value: address.line1 });
  if (address.city) fields.push({ path: 'addresses.current.city', label: 'City', value: address.city });
  if (address.state) fields.push({ path: 'addresses.current.state', label: 'State', value: address.state });
  if (address.postalCode) fields.push({ path: 'addresses.current.postalCode', label: 'Postal Code / PIN', value: address.postalCode });
  if (links.linkedin) fields.push({ path: 'links.linkedin', label: 'LinkedIn', value: links.linkedin });
  if (links.github) fields.push({ path: 'links.github', label: 'GitHub', value: links.github });
  if (education.degree) fields.push({ path: 'education.0.degree', label: 'Degree', value: education.degree });
  if (education.institution) fields.push({ path: 'education.0.institution', label: 'Institution', value: education.institution });
  if (education.cgpa) fields.push({ path: 'education.0.cgpa', label: 'CGPA', value: education.cgpa });
  if (education.class12Pct) fields.push({ path: 'education.0.class12Pct', label: 'Class XII %', value: education.class12Pct });
  if (education.class10Pct) fields.push({ path: 'education.0.class10Pct', label: 'Class X %', value: education.class10Pct });
  for (const fact of customFacts) {
    fields.push({ path: `customFacts:${fact.key}`, label: fact.key, value: fact.value });
  }

  return {
    fields,
    person,
    family,
    address,
    links,
    education,
    customFacts,
    rawLineCount: cleanLines.length,
    pageCount,
  };
}

export async function extractTextLinesFromPdf(pdfBytes: Uint8Array): Promise<{
  lines: string[];
  pageCount: number;
}> {
  if (!isPdfBytes(pdfBytes)) {
    throw new Error('Selected file is not a valid PDF document.');
  }

  const pdfjsLib = await import('pdfjs-dist');
  const workerSrc = resolvePdfWorkerSrc();
  if (workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
  }

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
  });

  try {
    const doc = await loadingTask.promise;
    const pageCount = Math.min(doc.numPages, MAX_EXTRACTION_PAGES);
    const allLines: string[] = [];

    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();

      type PositionedItem = { str: string; x: number; y: number };
      const items: PositionedItem[] = [];
      for (const rawItem of textContent.items) {
        if ('str' in rawItem && typeof rawItem.str === 'string' && rawItem.str.trim()) {
          const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
          items.push({
            str: rawItem.str,
            x: Number(transform[4] ?? 0),
            y: Number(transform[5] ?? 0),
          });
        }
      }

      // Group items by Y coordinate (rounded within 3pt) top-to-bottom, then left-to-right
      const rows = new Map<number, PositionedItem[]>();
      for (const item of items) {
        const yBucket = Math.round(item.y / 3) * 3;
        const existing = rows.get(yBucket);
        if (existing) {
          existing.push(item);
        } else {
          rows.set(yBucket, [item]);
        }
      }

      const sortedY = Array.from(rows.keys()).sort((a, b) => b - a);
      for (const y of sortedY) {
        const rowItems = rows.get(y)!.sort((a, b) => a.x - b.x);
        const lineText = rowItems.map((it) => it.str.trim()).join(' ').replace(/\s+/g, ' ').trim();
        if (lineText) {
          allLines.push(lineText);
        }
      }
    }

    return { lines: allLines, pageCount };
  } finally {
    await loadingTask.destroy();
  }
}

export async function extractProfileFromPdfFile(file: File): Promise<ExtractedProfileResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { lines, pageCount } = await extractTextLinesFromPdf(bytes);

  if (lines.length === 0) {
    throw new Error(
      'No selectable text found in this PDF. It appears to be a scanned/image-only PDF — please enter fields manually or upload a text-based PDF.',
    );
  }

  return extractProfileFieldsFromLines(lines, pageCount);
}
