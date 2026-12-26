export type ControlKind =
  | 'text'
  | 'email'
  | 'tel'
  | 'number'
  | 'date'
  | 'url'
  | 'textarea'
  | 'select'
  | 'radio-group'
  | 'checkbox'
  | 'file'
  | 'unsupported';

export type SubjectHint =
  | 'applicant'
  | 'father'
  | 'mother'
  | 'guardian'
  | 'emergency'
  | 'education'
  | 'address'
  | 'unknown';

export interface FieldOption {
  value: string;
  label: string;
  normalizedLabel: string;
}

export interface FieldConstraints {
  required: boolean;
  pattern?: string;
  min?: string;
  max?: string;
  step?: string;
  minLength?: number;
  maxLength?: number;
  accept?: string;
  multiple?: boolean;
}

export interface FieldDescriptor {
  ephemeralId: string;
  fingerprint: string;
  controlKind: ControlKind;
  inputType: string;
  labels: string[];
  primaryLabel: string;
  ariaDescribedByText: string;
  placeholder: string;
  nameAttr: string;
  autocompleteAttr: string;
  idTokens: string[];
  fieldsetLegend: string;
  sectionHeading: string;
  helperText: string;
  repeatIndex: number;
  inferredSubjectHint: SubjectHint;
  options: FieldOption[];
  isOccupied: boolean;
  constraints: FieldConstraints;
  blockedReason?: string;
  unsupportedReason?: string;
  skippedReason?: string;
}

export interface ScanResult {
  eligible: FieldDescriptor[];
  blocked: FieldDescriptor[];
  unsupported: FieldDescriptor[];
  skipped: FieldDescriptor[];
  scannedAt: number;
  warnings: string[];
}

export interface ImportedFormElement {
  ephemeralId: string;
  tag: 'input' | 'select' | 'textarea';
  type: string;
  label: string;
  name: string;
  autocomplete: string;
  placeholder: string;
  helperText: string;
  required: boolean;
  disabled: boolean;
  readOnly: boolean;
  pattern?: string;
  min?: string;
  max?: string;
  step?: string;
  minLength?: number;
  maxLength?: number;
  accept?: string;
  multiple?: boolean;
  options: Array<{ value: string; label: string }>;
  radioGroupName?: string;
}

export interface ImportedFormSection {
  id: string;
  heading: string;
  legend: string;
  elements: ImportedFormElement[];
}

export interface ImportedFormModel {
  title: string;
  sections: ImportedFormSection[];
  warnings: string[];
  strippedCounts: {
    scripts: number;
    hiddenInputs: number;
    eventHandlers: number;
    externalResources: number;
    defaultValues: number;
  };
}
