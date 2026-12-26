import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type { FieldDescriptor } from '../scanner/types';
import type { TransformResult } from './names';

export function transformPhoneForField(rawPhone: string, descriptor: FieldDescriptor): TransformResult {
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return { ok: false, value: '', transformed: false, needsReview: true, error: 'Phone number missing in profile' };
  }

  const parsed = parsePhoneNumberFromString(trimmed, 'IN');
  if (!parsed || !parsed.isValid()) {
    return {
      ok: false,
      value: '',
      transformed: false,
      needsReview: true,
      error: `Invalid Indian phone number "${trimmed}"`,
    };
  }

  const hints = [descriptor.placeholder, descriptor.helperText, descriptor.primaryLabel, descriptor.constraints.pattern ?? '']
    .filter(Boolean)
    .join(' ');

  const wants10Digits =
    descriptor.constraints.maxLength === 10 ||
    /\b10[\s-]?digit/i.test(hints) ||
    /without\s*\+?91/i.test(hints) ||
    /^\d{10}$/.test(descriptor.placeholder.replace(/\s+/g, ''));

  const wants91NoPlus = /\b91[\s-]?\d{10}\b/.test(hints) || (/91/.test(hints) && !/\+91/.test(hints));

  if (wants10Digits) {
    return {
      ok: true,
      value: parsed.nationalNumber,
      transformed: parsed.nationalNumber !== trimmed,
      needsReview: false,
      conversionNote: 'Formatted as 10-digit national mobile number',
    };
  }

  if (wants91NoPlus) {
    const val = `91${parsed.nationalNumber}`;
    return {
      ok: true,
      value: val,
      transformed: val !== trimmed,
      needsReview: false,
      conversionNote: 'Formatted with 91 country prefix (without +)',
    };
  }

  const e164 = parsed.format('E.164'); // e.g. +919000000000
  return {
    ok: true,
    value: e164,
    transformed: e164 !== trimmed,
    needsReview: false,
    conversionNote: e164 !== trimmed ? 'Normalized to E.164 (+91)' : undefined,
  };
}

export function transformPostalCode(rawPostal: string): TransformResult {
  const str = String(rawPostal ?? '').trim();
  if (!str) {
    return { ok: false, value: '', transformed: false, needsReview: true, error: 'Postal/PIN code missing in profile' };
  }
  return {
    ok: true,
    value: str, // Strictly preserved as string
    transformed: false,
    needsReview: false,
  };
}
