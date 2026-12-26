import { z } from 'zod';

export const CURRENT_VAULT_VERSION = 1;

export const AddressSchema = z.object({
  id: z.string().optional().default('addr-1'),
  label: z.string().optional().default(''),
  line1: z.string().optional().default(''),
  line2: z.string().optional().default(''),
  city: z.string().optional().default(''),
  state: z.string().optional().default(''),
  postalCode: z.string().optional().default(''),
  country: z.string().optional().default('India'),
});

export const AdditionalContactSchema = z.object({
  id: z.string().optional().default('contact'),
  role: z.string().optional().default('Contact'),
  name: z.string().optional().default(''),
  phone: z.string().optional().default(''),
  email: z.string().optional().default(''),
});

export const ScoreConversionSchema = z.object({
  a: z.string().min(1),
  b: z.string().optional().default('0'),
  formulaLabel: z.string().optional().default(''),
  confirmed: z.boolean().optional().default(false),
  scale: z.number().positive().optional(),
});

export const EducationSchema = z.object({
  id: z.string().optional().default('edu'),
  level: z.string().optional().default('Other'),
  institution: z.string().optional().default(''),
  boardOrUniversity: z.string().optional().default(''),
  degree: z.string().optional().default(''),
  branch: z.string().optional().default(''),
  year: z
    .preprocess((val) => {
      if (val === '' || val === undefined || val === null) return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    }, z.number().int().min(1950).max(2040).nullable())
    .default(null),
  cgpa: z.string().nullable().optional().default(null),
  scale: z.number().positive().nullable().optional().default(10),
  percentage: z.string().nullable().optional().default(null),
  marksObtained: z.string().nullable().optional().default(null),
  maxMarks: z.string().nullable().optional().default(null),
  conversion: ScoreConversionSchema.nullable().optional().default(null),
});

export const CustomFactSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  key: z.string().min(1),
  value: z.string().default(''),
  dataType: z.enum(['text', 'number', 'date', 'phone', 'email', 'url', 'boolean']).default('text'),
  subject: z.enum(['applicant', 'family', 'education', 'address', 'other']).default('applicant'),
  aliases: z.array(z.string()).optional().default([]),
});

export const DocumentRecordSchema = z.object({
  id: z.string().min(1).optional(),
  kind: z.enum(['resume', 'photo', 'id', 'certificate', 'other']),
  label: z.string().optional().default(''),
  blobId: z.string().min(1),
  mime: z.string().min(1),
  originalName: z.string().optional().default('document'),
  byteSize: z.number().int().nonnegative().optional().default(0),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  createdAt: z.string().optional(),
});

export const ProfileSchema = z.object({
  version: z.literal(CURRENT_VAULT_VERSION),
  person: z.object({
    fullName: z.string().optional().default(''),
    firstName: z.string().optional().default(''),
    middleName: z.string().optional().default(''),
    lastName: z.string().optional().default(''),
    email: z.string().optional().default(''),
    phone: z.string().optional().default(''),
    dob: z.string().optional().default(''),
    gender: z.string().optional().default(''),
  }),
  family: z.object({
    fatherName: z.string().default(''),
    guardianName: z.string().default(''),
    motherName: z.string().default(''),
    additionalContacts: z.array(AdditionalContactSchema).optional().default([]),
  }),
  addresses: z.object({
    current: AddressSchema.nullable().default(null),
    permanent: AddressSchema.nullable().default(null),
    additional: z.array(AddressSchema).optional().default([]),
  }),
  education: z.array(EducationSchema).default([]),
  links: z.object({
    linkedin: z.string().default(''),
    github: z.string().default(''),
    portfolio: z.string().default(''),
    extra: z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          url: z.string().default(''),
        }),
      )
      .optional()
      .default([]),
  }),
  customFacts: z.array(CustomFactSchema).default([]),
  documents: z.array(DocumentRecordSchema).default([]),
});

export type Address = z.infer<typeof AddressSchema>;
export type AdditionalContact = z.infer<typeof AdditionalContactSchema>;
export type ScoreConversion = z.infer<typeof ScoreConversionSchema>;
export type EducationEntry = z.infer<typeof EducationSchema>;
export type CustomFact = z.infer<typeof CustomFactSchema>;
export type DocumentRecord = z.infer<typeof DocumentRecordSchema>;
export type Profile = z.infer<typeof ProfileSchema>;

export const LearnedRuleSchema = z.object({
  id: z.string().min(1),
  scopeOrigin: z.string().min(1),
  section: z.string().default(''),
  subject: z.string().default('applicant'),
  normalizedLabel: z.string().min(1),
  controlType: z.string().min(1),
  repeatIndex: z.number().int().nonnegative().default(0),
  targetPath: z.string().min(1),
  relationNote: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type LearnedRule = z.infer<typeof LearnedRuleSchema>;

export const EncryptedRecordEnvelopeSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['profile', 'rules', 'blob']),
  version: z.number().int().positive(),
  ivB64: z.string().min(1),
  ciphertextB64: z.string().min(1),
  mime: z.string().optional(),
});

export const EncryptedBackupSchema = z.object({
  format: z.literal('formsaathi-encrypted-backup'),
  schemaVersion: z.literal(CURRENT_VAULT_VERSION),
  exportedAt: z.string().min(1),
  kdf: z.object({
    algorithm: z.literal('PBKDF2-HMAC-SHA-256'),
    iterations: z.number().int().min(100_000),
    saltB64: z.string().min(1),
  }),
  keyCheck: z.object({
    ivB64: z.string().min(1),
    ciphertextB64: z.string().min(1),
  }),
  records: z.array(EncryptedRecordEnvelopeSchema).min(1),
});

export type EncryptedBackup = z.infer<typeof EncryptedBackupSchema>;

export function createEmptyProfile(): Profile {
  return {
    version: CURRENT_VAULT_VERSION,
    person: {
      fullName: '',
      firstName: '',
      middleName: '',
      lastName: '',
      email: '',
      phone: '',
      dob: '',
      gender: '',
    },
    family: {
      fatherName: '',
      guardianName: '',
      motherName: '',
      additionalContacts: [],
    },
    addresses: {
      current: {
        id: 'current',
        label: 'Current Address',
        line1: '',
        line2: '',
        city: '',
        state: '',
        postalCode: '',
        country: 'India',
      },
      permanent: null,
      additional: [],
    },
    education: [],
    links: {
      linkedin: '',
      github: '',
      portfolio: '',
      extra: [],
    },
    customFacts: [],
    documents: [],
  };
}

export interface MissingFactItem {
  path: string;
  label: string;
  group: string;
}

export function listMissingProfileFacts(profile: Profile): MissingFactItem[] {
  const missing: MissingFactItem[] = [];
  if (!profile.person.fullName.trim() && !profile.person.firstName.trim()) {
    missing.push({ path: 'person.fullName', label: 'Full name', group: 'Personal' });
  }
  if (!profile.person.email.trim()) {
    missing.push({ path: 'person.email', label: 'Email address', group: 'Personal' });
  }
  if (!profile.person.phone.trim()) {
    missing.push({ path: 'person.phone', label: 'Mobile phone', group: 'Personal' });
  }
  if (!profile.person.dob.trim()) {
    missing.push({ path: 'person.dob', label: 'Date of birth', group: 'Personal' });
  }
  if (!profile.addresses.current?.line1.trim() || !profile.addresses.current?.postalCode.trim()) {
    missing.push({ path: 'addresses.current', label: 'Current street & PIN code', group: 'Addresses' });
  }
  if (profile.education.length === 0) {
    missing.push({ path: 'education[0]', label: 'At least one education record', group: 'Education' });
  }
  const hasResume = profile.documents.some((d) => d.kind === 'resume');
  const hasPhoto = profile.documents.some((d) => d.kind === 'photo');
  if (!hasResume) {
    missing.push({ path: 'documents.resume', label: 'Resume PDF', group: 'Documents' });
  }
  if (!hasPhoto) {
    missing.push({ path: 'documents.photo', label: 'Passport photograph', group: 'Documents' });
  }
  return missing;
}

/**
 * Safely reads a profile value using a canonical path like:
 * - person.fullName, person.firstName, person.lastName, person.email, person.phone, person.dob
 * - family.fatherName, family.guardianName, family.motherName
 * - addresses.current.line1, addresses.permanent.city, addresses.current.full
 * - education[0].institution, education[level=Class XII].percentage
 * - links.linkedin, links.github, links.portfolio
 * - customFacts[key=abc].value
 */
export function getProfileValueByPath(profile: Profile, path: string): unknown {
  if (!path) return undefined;

  if (path.startsWith('customFacts.')) {
    const key = path.slice('customFacts.'.length);
    return profile.customFacts.find((f) => f.key === key || f.id === key)?.value;
  }

  if (path.startsWith('documents.')) {
    const kind = path.slice('documents.'.length);
    return profile.documents.find((d) => d.kind === kind || d.blobId === kind);
  }

  if (path.startsWith('family.additionalContacts.')) {
    const rest = path.slice('family.additionalContacts.'.length);
    const [role, field = 'name'] = rest.split('.');
    const found = profile.family.additionalContacts.find(
      (c) => c.role.toLowerCase() === (role ?? '').toLowerCase() || c.id === role,
    );
    if (!found) return undefined;
    return (found as Record<string, unknown>)[field];
  }

  if (path === 'addresses.current.full' && profile.addresses.current) {
    const a = profile.addresses.current;
    return [a.line1, a.line2, a.city, a.state, a.postalCode, a.country].filter(Boolean).join(', ');
  }
  if (path === 'addresses.permanent.full' && profile.addresses.permanent) {
    const a = profile.addresses.permanent;
    return [a.line1, a.line2, a.city, a.state, a.postalCode, a.country].filter(Boolean).join(', ');
  }

  // Handle education[0].field or education[level=Class XII].field
  const eduMatch = /^education\[([^\]]+)\]\.(.+)$/.exec(path);
  if (eduMatch) {
    const selector = eduMatch[1]!;
    const field = eduMatch[2]!;
    let entry: EducationEntry | undefined;
    if (/^\d+$/.test(selector)) {
      entry = profile.education[Number(selector)];
    } else if (selector.startsWith('level=')) {
      const targetLevel = selector.slice('level='.length).toLowerCase();
      entry = profile.education.find((e) => e.level.toLowerCase() === targetLevel);
    } else {
      entry = profile.education.find((e) => e.id === selector);
    }
    if (!entry) return undefined;
    return (entry as Record<string, unknown>)[field];
  }

  // Generic dot path traversal
  const parts = path.split('.');
  let current: unknown = profile;
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function maskPreviewValue(value: string, dataType?: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '—';
  if (dataType === 'email' || trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    if (local && domain) {
      const visible = local.slice(0, Math.min(2, local.length));
      return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
    }
  }
  if (dataType === 'phone' || /^\+?\d[\d\s-]{6,}$/.test(trimmed)) {
    const digits = trimmed.replace(/\s+/g, '');
    if (digits.length > 4) {
      return `${digits.slice(0, 3)}${'*'.repeat(digits.length - 5)}${digits.slice(-2)}`;
    }
  }
  if (dataType === 'date' || /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed.slice(0, 4)}-**-${trimmed.slice(-2)}`;
  }
  if (trimmed.length <= 4) {
    return `${trimmed[0] ?? ''}${'*'.repeat(Math.max(1, trimmed.length - 1))}`;
  }
  return `${trimmed.slice(0, 2)}${'*'.repeat(Math.min(8, trimmed.length - 4))}${trimmed.slice(-2)}`;
}
