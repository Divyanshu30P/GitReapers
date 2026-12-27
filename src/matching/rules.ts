import type { FieldDescriptor } from '../scanner/types';
import { inferDatePartFromDescriptor } from '../transforms/dates';
import { canonicalizeFieldStem, normalizeLabelText } from './normalize';
import type { ConceptEntry } from './types';

export interface RuleResolution {
  concept: ConceptEntry;
  method: 'autocomplete' | 'exact-alias';
  score: number;
  reason: string;
}

const AUTOCOMPLETE_MAP: Record<string, string> = {
  name: 'person.fullName',
  'given-name': 'person.firstName',
  'family-name': 'person.lastName',
  email: 'person.email',
  tel: 'person.phone',
  'tel-national': 'person.phone',
  bday: 'person.dob',
  'street-address': 'addresses.current.full',
  'address-line1': 'addresses.current.line1',
  'address-level2': 'addresses.current.city',
  'address-level1': 'addresses.current.state',
  'postal-code': 'addresses.current.postalCode',
  'country-name': 'addresses.current.country',
  country: 'addresses.current.country',
  url: 'links.portfolio',
};

export function inferFieldAddressScope(descriptor: FieldDescriptor): 'current' | 'permanent' | 'ambiguous' | 'none' {
  const ctx = normalizeLabelText(
    [descriptor.sectionHeading, descriptor.fieldsetLegend, descriptor.primaryLabel, descriptor.helperText].join(' '),
  );
  const hasPerm = /\b(permanent|home\s*address|स्थायी)\b/.test(ctx);
  const hasCurr = /\b(current|present|correspondence|mailing|communication|वर्तमान)\b/.test(ctx);
  if (hasPerm && !hasCurr) return 'permanent';
  if (hasCurr && !hasPerm) return 'current';
  if (/\b(address|street|city|state|pin|postal|zip|पता|शहर|राज्य)\b/.test(ctx)) return 'ambiguous';
  return 'none';
}

export function inferFieldEducationLevel(descriptor: FieldDescriptor): 'Class X' | 'Class XII' | 'Undergraduate' | 'ambiguous' | 'none' {
  const ctx = normalizeLabelText(
    [descriptor.sectionHeading, descriptor.fieldsetLegend, descriptor.primaryLabel, descriptor.helperText, ...descriptor.labels].join(' '),
  );
  if (/\b(10th|class\s*x\b|ssc|matric|secondary\s*school)\b/.test(ctx) && !/\b(12th|class\s*xii|hsc)\b/.test(ctx)) {
    return 'Class X';
  }
  if (/\b(12th|class\s*xii|hsc|senior\s*secondary|intermediate)\b/.test(ctx)) {
    return 'Class XII';
  }
  if (/\b(btech|b\.tech|be|bachelor|undergraduate|graduation|degree|college|university|cgpa|gpa|semester)\b/.test(ctx)) {
    return 'Undergraduate';
  }
  if (/\b(qualification|education|academic|school|marks|percentage|passing\s*year)\b/.test(ctx)) {
    return 'ambiguous';
  }
  return 'none';
}

export function isConceptCompatibleWithField(descriptor: FieldDescriptor, concept: ConceptEntry): { ok: boolean; contextScore: number; conflict?: string } {
  // 1. Control type compatibility
  if (descriptor.controlKind === 'file' && concept.dataType !== 'file') {
    return { ok: false, contextScore: 0 };
  }
  if (descriptor.controlKind !== 'file' && concept.dataType === 'file') {
    return { ok: false, contextScore: 0 };
  }
  if (!concept.compatibleControls.includes(descriptor.controlKind)) {
    // Allow text/textarea/number flexibility only when compatible
    if (!(descriptor.controlKind === 'text' && concept.compatibleControls.includes('text'))) {
      return { ok: false, contextScore: 0 };
    }
  }

  // 2. Subject filtering (student name CANNOT answer parent/guardian/emergency field!)
  const hint = descriptor.inferredSubjectHint;
  if (hint === 'father' && concept.subject !== 'father') return { ok: false, contextScore: 0 };
  if (hint === 'mother' && concept.subject !== 'mother') return { ok: false, contextScore: 0 };
  if (hint === 'guardian' && concept.subject !== 'guardian') return { ok: false, contextScore: 0 };
  if (hint === 'emergency' && concept.subject !== 'emergency') return { ok: false, contextScore: 0 };

  if (hint === 'applicant' && (concept.subject === 'father' || concept.subject === 'mother' || concept.subject === 'guardian' || concept.subject === 'emergency')) {
    return { ok: false, contextScore: 0 };
  }

  // 3. Address scope filtering
  const addrScope = inferFieldAddressScope(descriptor);
  if (concept.subject === 'address') {
    if (addrScope === 'permanent' && concept.addressScope === 'current') {
      return { ok: false, contextScore: 0 };
    }
    if (addrScope === 'current' && concept.addressScope === 'permanent') {
      return { ok: false, contextScore: 0 };
    }
  }

  // 4. Education level & scale filtering
  const eduLevel = inferFieldEducationLevel(descriptor);
  if (concept.subject === 'education') {
    if (eduLevel === 'Class X' && concept.educationLevel !== 'Class X') {
      return { ok: false, contextScore: 0, conflict: 'Class X field requires Class X record' };
    }
    if (eduLevel === 'Class XII' && concept.educationLevel && concept.educationLevel !== 'Class XII') {
      return { ok: false, contextScore: 0 };
    }
    if (eduLevel === 'Undergraduate' && (concept.educationLevel === 'Class XII' || concept.educationLevel === 'Class X')) {
      return { ok: false, contextScore: 0 };
    }
  }

  // 5. Academic scale check: CGPA field vs Percentage field
  const labelNorm = normalizeLabelText([descriptor.primaryLabel, descriptor.helperText].join(' '));
  const fieldWantsCgpa = /\b(cgpa|gpa|grade\s*point)\b/.test(labelNorm);
  const fieldWantsPercent = /%|\b(percent|percentage)\b/.test(labelNorm);
  if (fieldWantsCgpa && concept.dataType === 'percentage') return { ok: false, contextScore: 0 };
  if (fieldWantsPercent && concept.dataType === 'cgpa') return { ok: false, contextScore: 0 };

  // Compute context compatibility score 0..1
  let contextScore = 0.5;
  if (concept.subject === hint) contextScore += 0.3;
  if (concept.subject === 'document' && descriptor.controlKind === 'file') contextScore += 0.4;
  if (concept.subject === 'address' && addrScope !== 'ambiguous' && addrScope === concept.addressScope) contextScore += 0.4;
  if (concept.subject === 'education' && eduLevel !== 'ambiguous' && eduLevel === concept.educationLevel) contextScore += 0.3;
  if (typeof concept.repeatIndexHint === 'number' && descriptor.repeatIndex > 0) {
    contextScore += concept.repeatIndexHint === descriptor.repeatIndex ? 0.2 : -0.2;
  }

  return { ok: true, contextScore: Math.max(0, Math.min(1, contextScore)) };
}

export function resolveDeterministicMatch(
  descriptor: FieldDescriptor,
  catalog: ConceptEntry[],
): RuleResolution | null {
  // 1. Semantic HTML autocomplete attribute
  const acTokens = descriptor.autocompleteAttr
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t && t !== 'shipping' && t !== 'billing' && !t.startsWith('section-'));

  const acToken = acTokens[acTokens.length - 1] ?? '';
  if (acToken && AUTOCOMPLETE_MAP[acToken]) {
    let targetPath = AUTOCOMPLETE_MAP[acToken]!;
    if (descriptor.autocompleteAttr.includes('permanent') || inferFieldAddressScope(descriptor) === 'permanent') {
      targetPath = targetPath.replace('addresses.current.', 'addresses.permanent.');
    }
    const concept = catalog.find((c) => c.path === targetPath);
    if (concept) {
      const compat = isConceptCompatibleWithField(descriptor, concept);
      if (compat.ok) {
        return {
          concept,
          method: 'autocomplete',
          score: 0.96,
          reason: `Matched HTML autocomplete="${descriptor.autocompleteAttr}"`,
        };
      }
    }
  }

  // 2. Exact unambiguous alias match (including parenthetical bilingual segments like "जन्म तिथि (Date of Birth)"
  //    and confirmation/re-entry wrappers like "Confirm Full Name *" or "Re-enter Email Address")
  const splitParens = (raw: string): string[] => {
    const parts = raw.split(/[()[\]]+/).map((p) => p.trim()).filter(Boolean);
    return [raw, ...parts];
  };
  const stripConfirmationWrappers = (norm: string): string[] => {
    const stripped = norm
      .replace(/^(?:confirm|re\s*enter|reenter|re\s*type|retype|repeat|verify)\s+(?:your\s+|the\s+)?/, '')
      .replace(/\s+(?:confirmation|confirm|again)$/, '')
      .trim();
    return stripped && stripped !== norm ? [norm, stripped] : [norm];
  };
  const baseCandidates = [descriptor.primaryLabel, ...descriptor.labels]
    .flatMap(splitParens)
    .map(normalizeLabelText)
    .flatMap(stripConfirmationWrappers)
    .filter(Boolean);

  const candidatesToCheck = Array.from(
    new Set([
      ...baseCandidates,
      ...baseCandidates.map(canonicalizeFieldStem).filter(Boolean),
    ]),
  );

  const matchedConcepts: ConceptEntry[] = [];
  for (const concept of catalog) {
    const compat = isConceptCompatibleWithField(descriptor, concept);
    if (!compat.ok) continue;

    const normAliases = Array.from(
      new Set([
        ...concept.aliases.map(normalizeLabelText),
        ...concept.aliases.map(canonicalizeFieldStem),
        normalizeLabelText(concept.label),
        canonicalizeFieldStem(concept.label),
      ]),
    ).filter(Boolean);
    const hit = candidatesToCheck.some((lbl) => normAliases.includes(lbl));
    if (hit) {
      matchedConcepts.push(concept);
    }
  }

  // Only fire exact-alias shortcut when unambiguous (exactly 1 compatible concept)
  if (matchedConcepts.length === 1) {
    const concept = matchedConcepts[0]!;
    return {
      concept,
      method: 'exact-alias',
      score: 0.94,
      reason: `Exact alias match for "${descriptor.primaryLabel}"`,
    };
  }

  // 3. Date & Split Date of Birth sub-inputs (Day / Month / Year across text/number/select, or generic "Date" under DOB section)
  const normSection = normalizeLabelText(`${descriptor.sectionHeading} ${descriptor.fieldsetLegend} ${descriptor.helperText}`);
  const normPrim = normalizeLabelText(descriptor.primaryLabel);
  const nameAndIdLow = `${descriptor.nameAttr} ${descriptor.idTokens.join(' ')}`.toLowerCase();
  const isDobContext =
    /\b(date of birth|dob|birth date|जन्म तिथि)\b/.test(normSection) || /\b(dob|birth)\b/.test(nameAndIdLow);

  const detectedPart = inferDatePartFromDescriptor(descriptor);
  if (
    (detectedPart !== null && (descriptor.controlKind === 'text' || descriptor.controlKind === 'number' || descriptor.controlKind === 'select')) ||
    (isDobContext && normPrim === 'date' && descriptor.controlKind === 'date')
  ) {
    const dobConcept = catalog.find((c) => c.path === 'person.dob');
    if (dobConcept) {
      return {
        concept: dobConcept,
        method: 'exact-alias',
        score: 0.93,
        reason: `Date${detectedPart ? ` (${detectedPart})` : ''} component "${descriptor.primaryLabel}"`,
      };
    }
  }

  // 4. Phrase-contains fallback for Applicant Date of Birth (e.g. "Date of Birth (as per High School Certificate)")
  if (
    (descriptor.controlKind === 'date' || descriptor.controlKind === 'text') &&
    descriptor.inferredSubjectHint !== 'father' &&
    descriptor.inferredSubjectHint !== 'mother' &&
    descriptor.inferredSubjectHint !== 'guardian' &&
    /\b(date of birth|birth date|dob)\b/.test(normPrim) &&
    !/\b(issue|expiry|passing|graduation|joining|exam)\b/.test(normPrim)
  ) {
    const dobConcept = catalog.find((c) => c.path === 'person.dob');
    if (dobConcept) {
      return {
        concept: dobConcept,
        method: 'exact-alias',
        score: 0.91,
        reason: `Applicant DOB phrase matched in "${descriptor.primaryLabel}"`,
      };
    }
  }

  return null;
}
