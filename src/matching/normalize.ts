const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'for',
  'in',
  'on',
  'to',
  'and',
  'or',
  'please',
  'enter',
  'your',
  'fill',
  'select',
  'choose',
  'upload',
  'attach',
  'field',
  'का',
  'की',
  'के',
]);

/**
 * Normalizes Unicode (NFKC), preserves meaningful tokens (10th, 12th, %, +91, CGPA, Hindi),
 * splits camelCase and snake_case, and returns clean normalized string & token list.
 */
export function normalizeLabelText(input: string): string {
  if (!input) return '';
  const nfkc = input.normalize('NFKC');
  const split = nfkc
    .replace(/['’]s\b/gi, '')
    .replace(/['’]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-/\\|:;,.()[\]{}*]+/g, ' ')
    .replace(/%/g, ' % ')
    .replace(/\+91/g, ' +91 ');

  return split
    .toLowerCase()
    .replace(/\bd\s+o\s+b\b/g, 'dob')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips applicant-only filler qualifiers and expands common abbreviations so
 * slight wording variations ("Full Name", "Applicant's Full Name", "Candidate Full Name",
 * "Student Roll No.") map to the same canonical concept while preserving distinct
 * family/address scopes ("Father's Name", "Permanent Address").
 */
export function canonicalizeFieldStem(input: string): string {
  let text = normalizeLabelText(input);
  if (!text) return '';

  text = text
    .replace(/\b(?:confirm|re\s*enter|reenter|re\s*type|retype|repeat|verify)\s+(?:your\s+|the\s+)?/g, '')
    .replace(/\s+(?:confirmation|confirm|again)$/g, '')
    .replace(/\bno\b/g, 'number')
    .replace(/\bnum\b/g, 'number')
    .replace(/\bmob\b/g, 'mobile')
    .replace(/\bph\b/g, 'phone')
    .replace(/\btel\b/g, 'phone')
    .replace(/\baddr\b/g, 'address')
    .replace(/\bpct\b/g, 'percentage')
    .replace(/\bregn?\b/g, 'registration')
    .replace(/\bcert\b/g, 'certificate')
    .replace(/\bqual\b/g, 'qualification')
    .replace(/\bdob\b/g, 'date of birth')
    .replace(/\bmail(?!ing)\b/g, 'email')
    .replace(/\s+/g, ' ')
    .trim();

  // Repeatedly strip leading filler/applicant role prefixes only if meaningful words follow
  let prev = '';
  while (prev !== text) {
    prev = text;
    text = text
      .replace(
        /^(?:please\s+)?(?:enter|fill|type|provide|select|choose|your|my|the|applicant|candidate|student|member|user)\s+(?=.+)/,
        '',
      )
      .trim();
  }

  // Strip trailing "of applicant / for candidate"
  text = text.replace(/\s+(?:of|for)\s+(?:the\s+)?(?:applicant|candidate|student|member|user)$/, '').trim();

  return text;
}

export function tokenizeNormalized(input: string, dropStopWords: boolean = true): string[] {
  const norm = normalizeLabelText(input);
  if (!norm) return [];
  const raw = norm.split(' ').filter(Boolean);
  if (!dropStopWords) return raw;
  const filtered = raw.filter((t) => !STOP_WORDS.has(t));
  return filtered.length > 0 ? filtered : raw;
}

export function computeTokenOverlap(queryText: string, conceptText: string): number {
  const qTokens = new Set(tokenizeNormalized(queryText));
  const cTokens = new Set(tokenizeNormalized(conceptText));
  if (qTokens.size === 0 || cTokens.size === 0) return 0;

  let matches = 0;
  for (const qt of qTokens) {
    if (cTokens.has(qt)) {
      matches += 1;
      continue;
    }
    // Partial stem / prefix match for tokens >= 4 chars
    if (qt.length >= 4) {
      for (const ct of cTokens) {
        if (ct.length >= 4 && (ct.startsWith(qt) || qt.startsWith(ct))) {
          matches += 0.7;
          break;
        }
      }
    }
  }

  const denom = Math.max(qTokens.size, Math.min(cTokens.size, qTokens.size + 2));
  return Math.min(1, matches / denom);
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}
