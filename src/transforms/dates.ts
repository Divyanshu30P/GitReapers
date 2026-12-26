import { format, isValid, parse } from 'date-fns';
import type { FieldDescriptor } from '../scanner/types';
import type { TransformResult } from './names';

/**
 * Validates strict YYYY-MM-DD calendar date (including leap days like 2004-02-29,
 * rejecting impossible dates like 2003-02-29) without timezone shifts.
 */
export function parseStrictIsoCalendarDate(isoDate: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())) return null;
  const parsed = parse(isoDate.trim(), 'yyyy-MM-dd', new Date(2000, 0, 1));
  if (!isValid(parsed)) return null;
  if (format(parsed, 'yyyy-MM-dd') !== isoDate.trim()) return null;
  return parsed;
}

export function inferDateFormatFromField(descriptor: FieldDescriptor): {
  formatStr: string;
  ambiguous: boolean;
  reason: string;
} {
  if (descriptor.controlKind === 'date' || descriptor.inputType === 'date') {
    return { formatStr: 'yyyy-MM-dd', ambiguous: false, reason: 'Native HTML date input uses ISO YYYY-MM-DD' };
  }

  const hints = [descriptor.placeholder, descriptor.helperText, descriptor.ariaDescribedByText, descriptor.primaryLabel]
    .filter(Boolean)
    .join(' ');

  if (/yyyy\s*-\s*mm\s*-\s*dd/i.test(hints)) {
    return { formatStr: 'yyyy-MM-dd', ambiguous: false, reason: 'Field expects YYYY-MM-DD' };
  }
  if (/dd\s*\/\s*mm\s*\/\s*yyyy/i.test(hints)) {
    return { formatStr: 'dd/MM/yyyy', ambiguous: false, reason: 'Field expects DD/MM/YYYY' };
  }
  if (/dd\s*-\s*mm\s*-\s*yyyy/i.test(hints)) {
    return { formatStr: 'dd-MM-yyyy', ambiguous: false, reason: 'Field expects DD-MM-YYYY' };
  }
  if (/mm\s*\/\s*dd\s*\/\s*yyyy/i.test(hints)) {
    return { formatStr: 'MM/dd/yyyy', ambiguous: false, reason: 'Field expects MM/DD/YYYY' };
  }

  // Indian forms conventionally default to DD/MM/YYYY, but without explicit mask on text input we flag for review
  return {
    formatStr: 'dd/MM/yyyy',
    ambiguous: true,
    reason: 'Text date input lacks explicit format mask; formatted as DD/MM/YYYY for review',
  };
}

export function transformDateForField(isoDate: string, descriptor: FieldDescriptor): TransformResult {
  const trimmed = isoDate.trim();
  if (!trimmed) {
    return { ok: false, value: '', transformed: false, needsReview: true, error: 'Date of birth is missing in profile' };
  }
  const parsed = parseStrictIsoCalendarDate(trimmed);
  if (!parsed) {
    return {
      ok: false,
      value: '',
      transformed: false,
      needsReview: true,
      error: `Invalid calendar date "${trimmed}" (check month/day or leap year)`,
    };
  }

  // Handle split day/month/year inputs if labeled explicitly
  const labelLow = descriptor.primaryLabel.toLowerCase();
  if (/\b(birth\s*day|day\s*of\s*birth)\b/.test(labelLow) && !/date/.test(labelLow)) {
    return {
      ok: true,
      value: format(parsed, 'dd'),
      transformed: true,
      needsReview: false,
      conversionNote: 'Extracted day component (DD)',
    };
  }
  if (/\b(birth\s*month|month\s*of\s*birth)\b/.test(labelLow)) {
    return {
      ok: true,
      value: format(parsed, 'MM'),
      transformed: true,
      needsReview: false,
      conversionNote: 'Extracted month component (MM)',
    };
  }
  if (/\b(birth\s*year|year\s*of\s*birth)\b/.test(labelLow)) {
    return {
      ok: true,
      value: format(parsed, 'yyyy'),
      transformed: true,
      needsReview: false,
      conversionNote: 'Extracted year component (YYYY)',
    };
  }

  const target = inferDateFormatFromField(descriptor);
  const formatted = format(parsed, target.formatStr);
  return {
    ok: true,
    value: formatted,
    transformed: formatted !== trimmed,
    needsReview: target.ambiguous,
    conversionNote: formatted !== trimmed || target.ambiguous ? target.reason : undefined,
  };
}
