import type { FieldDescriptor, FieldOption } from '../scanner/types';
import type { TransformResult } from './names';

const REGION_ALIASES: Record<string, string[]> = {
  maharashtra: ['mh', 'maha', 'maharashtra'],
  karnataka: ['ka', 'kar', 'karnataka'],
  delhi: ['dl', 'nct of delhi', 'new delhi', 'delhi'],
  'tamil nadu': ['tn', 'tamilnadu', 'tamil nadu'],
  'uttar pradesh': ['up', 'uttar pradesh'],
  gujarat: ['gj', 'guj', 'gujarat'],
  rajasthan: ['rj', 'raj', 'rajasthan'],
  'west bengal': ['wb', 'west bengal'],
  telangana: ['tg', 'ts', 'telangana'],
  'andhra pradesh': ['ap', 'andhra pradesh'],
  kerala: ['kl', 'kerala'],
  india: ['in', 'ind', 'india', 'bharat'],
  female: ['f', 'female', 'woman', 'girl', 'महिला', 'स्त्री'],
  male: ['m', 'male', 'man', 'boy', 'पुरुष'],
  'non-binary': ['nb', 'non-binary', 'non binary', 'other', 'others'],
  'prefer not to say': ['prefer not to say', 'decline to state', 'rather not say'],
  '01': ['1', '01', 'jan', 'january'],
  '02': ['2', '02', 'feb', 'february'],
  '03': ['3', '03', 'mar', 'march'],
  '04': ['4', '04', 'apr', 'april'],
  '05': ['5', '05', 'may'],
  '06': ['6', '06', 'jun', 'june'],
  '07': ['7', '07', 'jul', 'july'],
  '08': ['8', '08', 'aug', 'august'],
  '09': ['9', '09', 'sep', 'sept', 'september'],
  '10': ['10', 'oct', 'october'],
  '11': ['11', 'nov', 'november'],
  '12': ['12', 'dec', 'december'],
};

function expandAliases(raw: string): string[] {
  const low = raw.trim().toLowerCase();
  const out = new Set<string>([low]);
  if (/^0[1-9]$/.test(low)) out.add(String(Number(low)));
  if (/^[1-9]$/.test(low)) out.add(`0${low}`);
  for (const [canonical, list] of Object.entries(REGION_ALIASES)) {
    if (canonical === low || list.includes(low)) {
      out.add(canonical);
      for (const item of list) out.add(item);
    }
  }
  return Array.from(out);
}

/**
 * Resolves select/radio option WITHOUT ever falling back to the first option.
 */
export function resolveOptionMatch(rawValue: string, options: FieldOption[]): TransformResult {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { ok: false, value: '', transformed: false, needsReview: true, error: 'Profile value is empty' };
  }

  const candidates = expandAliases(trimmed);

  // 1. Exact value or normalized label match
  for (const opt of options) {
    const valLow = opt.value.trim().toLowerCase();
    const lblLow = opt.normalizedLabel.trim().toLowerCase();
    if (!valLow && /^(select|choose|--)/i.test(lblLow)) continue;
    if (candidates.includes(valLow) || candidates.includes(lblLow)) {
      return {
        ok: true,
        value: opt.value,
        transformed: opt.value !== trimmed,
        needsReview: false,
        conversionNote: opt.value !== trimmed ? `Matched option "${opt.label}"` : undefined,
      };
    }
  }

  return {
    ok: false,
    value: '',
    transformed: false,
    needsReview: true,
    error: `No matching option for "${trimmed}" among available choices`,
  };
}

/**
 * Validates field constraints WITHOUT truncating values.
 */
export function validateValueAgainstConstraints(value: string, descriptor: FieldDescriptor): string | null {
  const c = descriptor.constraints;

  if (c.required && value.trim().length === 0) {
    return 'Required field cannot be left empty';
  }

  if (value.length === 0) return null;

  if (typeof c.minLength === 'number' && value.length < c.minLength) {
    return `Value length (${value.length}) is shorter than minimum length (${c.minLength})`;
  }
  if (typeof c.maxLength === 'number' && value.length > c.maxLength) {
    return `Value length (${value.length}) exceeds maximum allowed (${c.maxLength}) — never truncating silently`;
  }

  if (descriptor.controlKind === 'number' || descriptor.inputType === 'number') {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return `"${value}" is not a valid number`;
    }
    if (c.min !== undefined && c.min !== '' && num < Number(c.min)) {
      return `Number ${num} is below minimum (${c.min})`;
    }
    if (c.max !== undefined && c.max !== '' && num > Number(c.max)) {
      return `Number ${num} exceeds maximum (${c.max})`;
    }
    if (c.step && c.step !== 'any' && Number(c.step) > 0) {
      const step = Number(c.step);
      const base = c.min && Number.isFinite(Number(c.min)) ? Number(c.min) : 0;
      const diff = Math.abs((num - base) / step);
      if (Math.abs(diff - Math.round(diff)) > 1e-6) {
        return `Number ${num} does not align with step ${step}`;
      }
    }
  }

  if (descriptor.controlKind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return `"${value}" is not a valid email address`;
  }

  if (c.pattern) {
    // Guard against pathological regexes with length/complexity check
    if (c.pattern.length <= 140 && !/(\+|\*)\s*\)/.test(c.pattern)) {
      try {
        const re = new RegExp(`^(?:${c.pattern})$`);
        if (!re.test(value)) {
          return `Value does not match required pattern (${c.pattern})`;
        }
      } catch {
        // Ignore invalid author pattern
      }
    }
  }

  return null;
}
