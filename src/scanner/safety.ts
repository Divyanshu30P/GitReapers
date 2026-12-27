import type { FieldDescriptor } from './types';

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g;

export function sanitizeText(raw: string | null | undefined, maxLen: number = 240): string {
  if (!raw) return '';
  const cleaned = raw.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim();
}

export function tokenizeIdentifier(raw: string | null | undefined): string[] {
  const cleaned = sanitizeText(raw, 120);
  if (!cleaned) return [];
  // Split camelCase, snake_case, kebab-case, dots, brackets, $ (ASP.NET WebForms)
  const spaced = cleaned
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.\[\]/$]+/g, ' ');
  return spaced
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter(
      (t) =>
        t.length > 0 &&
        !/^[a-f0-9]{10,}$/i.test(t) &&
        !/^field\d{4,}$/i.test(t) &&
        !/^ctl\d+$/i.test(t) &&
        !/^contentplaceholder\d*$/i.test(t) &&
        !/^(txt|ddl|rdo|chk|btn|hf|lbl)$/i.test(t),
    );
}

const BLOCKED_INPUT_TYPES = new Set([
  'password',
  'hidden',
  'submit',
  'reset',
  'button',
  'image',
  'color',
  'range',
]);

const BLOCKED_AUTOCOMPLETE_PREFIXES = [
  'current-password',
  'new-password',
  'one-time-code',
  'cc-',
  'transaction-',
  'webauthn',
];

const BLOCKED_PATTERNS: Array<{ reason: string; re: RegExp }> = [
  {
    reason: 'Authentication secret / password / OTP blocked',
    re: /\b(password|passcode|passphrase|otp|one[\s-]?time[\s-]?(code|password|pin)|verification\s*code|2fa|mfa|security\s*(question|answer)|secret\s*answer|login\s*pin|mpin|tpin)\b/i,
  },
  {
    reason: 'CAPTCHA / human verification blocked',
    re: /\b(captcha|recaptcha|hcaptcha|turnstile|verify\s*you\s*are\s*human|type\s*the\s*characters)\b/i,
  },
  {
    reason: 'Payment / banking detail blocked',
    re: /\b(credit\s*card|debit\s*card|card\s*number|cvv|cvc|expiry\s*date|card\s*holder|upi\s*pin|net\s*banking|ifsc|bank\s*account|routing\s*number|iban)\b/i,
  },
  {
    reason: 'Declaration, consent, or signature blocked',
    re: /\b(i\s*declare|i\s*certify|i\s*hereby|i\s*agree|terms\s*(and|&)\s*conditions|privacy\s*policy|consent|undertaking|declaration|signature|sign\s*here|thumb\s*impression)\b/i,
  },
  {
    reason: 'Protected or sensitive demographic attribute not inferred',
    re: /\b(caste|sub[\s-]?caste|religion|religious|creed|political\s*party|sexual\s*orientation|biometric|aadhaar\s*number|aadhar\s*number|pan\s*number|passport\s*number|medical\s*history|disability\s*percentage)\b/i,
  },
];

export function detectBlockedReason(
  descriptor: Pick<
    FieldDescriptor,
    'inputType' | 'autocompleteAttr' | 'primaryLabel' | 'labels' | 'fieldsetLegend' | 'helperText' | 'placeholder' | 'nameAttr' | 'controlKind'
  >,
): string | undefined {
  const typeLower = descriptor.inputType.toLowerCase();
  if (BLOCKED_INPUT_TYPES.has(typeLower)) {
    return `Control type "${typeLower}" is blocked from autofill`;
  }

  const ac = descriptor.autocompleteAttr.toLowerCase();
  if (ac && BLOCKED_AUTOCOMPLETE_PREFIXES.some((p) => ac.startsWith(p))) {
    return `Autocomplete token "${ac}" is blocked for security`;
  }

  const fieldOwnText = [
    descriptor.primaryLabel,
    ...descriptor.labels,
    descriptor.placeholder,
    descriptor.nameAttr,
  ]
    .filter(Boolean)
    .join(' ');

  const combined = [
    fieldOwnText,
    descriptor.fieldsetLegend,
    descriptor.helperText,
  ]
    .filter(Boolean)
    .join(' ');

  // Allow Indian postal PIN code explicitly so "PIN Code" is never confused with login PIN
  const ownWithoutPin = fieldOwnText.replace(/\b(postal\s*pin|pin\s*code|pincode)\b/gi, 'postal_code');
  const withoutPostalPin = combined.replace(/\b(postal\s*pin|pin\s*code|pincode)\b/gi, 'postal_code');

  for (let i = 0; i < BLOCKED_PATTERNS.length; i += 1) {
    const rule = BLOCKED_PATTERNS[i]!;
    // Check auth/OTP/password strictly on the field's own label/placeholder/name so
    // Mobile/Email inputs next to "Send OTP" buttons or "confirmed with an OTP" helper notes are never blocked.
    const targetText = i === 0 ? ownWithoutPin : withoutPostalPin;
    if (rule.re.test(targetText)) {
      return rule.reason;
    }
  }

  // Standalone descriptive checkbox without clear non-consent fact meaning is checked carefully
  if (descriptor.controlKind === 'checkbox' && /\b(agree|confirm|accept|attest|verify|submit)\b/i.test(withoutPostalPin)) {
    return 'Confirmation/consent checkboxes require manual user action';
  }

  return undefined;
}
