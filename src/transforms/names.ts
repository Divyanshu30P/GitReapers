export interface TransformResult {
  ok: boolean;
  value: string;
  transformed: boolean;
  needsReview: boolean;
  conversionNote?: string;
  error?: string;
}

export function transformNameForConcept(
  person: { fullName: string; firstName: string; middleName?: string; lastName: string },
  conceptPath: string,
): TransformResult {
  const first = person.firstName.trim();
  const middle = (person.middleName ?? '').trim();
  const last = person.lastName.trim();
  const full = person.fullName.trim();

  if (conceptPath === 'person.fullName') {
    if (full) {
      return { ok: true, value: full, transformed: false, needsReview: false };
    }
    const merged = [first, middle, last].filter(Boolean).join(' ').trim();
    if (!merged) {
      return { ok: false, value: '', transformed: false, needsReview: true, error: 'Full name is missing in profile' };
    }
    return {
      ok: true,
      value: merged,
      transformed: true,
      needsReview: false,
      conversionNote: 'Merged name parts into full name',
    };
  }

  if (conceptPath === 'person.firstName') {
    if (first) {
      return { ok: true, value: first, transformed: false, needsReview: false };
    }
    const parts = full.split(/\s+/).filter(Boolean);
    if (parts.length === 2) {
      return {
        ok: true,
        value: parts[0]!,
        transformed: true,
        needsReview: true,
        conversionNote: `Suggested split from "${full}" — confirm given name`,
      };
    }
    if (parts.length === 1) {
      return {
        ok: false,
        value: '',
        transformed: false,
        needsReview: true,
        error: `Mononym "${full}" cannot be split without user confirmation`,
      };
    }
    return {
      ok: false,
      value: '',
      transformed: false,
      needsReview: true,
      error: `Compound or multi-part name "${full}" needs manual first/last split`,
    };
  }

  if (conceptPath === 'person.lastName') {
    if (last) {
      return { ok: true, value: last, transformed: false, needsReview: false };
    }
    const parts = full.split(/\s+/).filter(Boolean);
    if (parts.length === 2) {
      return {
        ok: true,
        value: parts[1]!,
        transformed: true,
        needsReview: true,
        conversionNote: `Suggested surname split from "${full}" — confirm surname`,
      };
    }
    if (parts.length === 1) {
      return {
        ok: false,
        value: '',
        transformed: false,
        needsReview: true,
        error: `Mononym "${full}" has no surname; never fabricate a surname`,
      };
    }
    return {
      ok: false,
      value: '',
      transformed: false,
      needsReview: true,
      error: `Compound name "${full}" needs manual surname confirmation`,
    };
  }

  return { ok: false, value: '', transformed: false, needsReview: true, error: 'Unsupported name path' };
}
