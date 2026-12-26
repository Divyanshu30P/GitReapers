import { attachPreparedFileToInput } from '../documents/attach';
import { parseFileConstraints, type OutputDocumentMime, type ParsedFileConstraints } from '../documents/constraints';
import { prepareCompliantDocument, type PreparedDocumentResult } from '../documents/processor';
import type { FieldMatchResult } from '../matching/types';
import type { DomObserverController } from '../scanner/changeObserver';
import type { DomTargetRegistry } from '../scanner/domScanner';
import type { FieldDescriptor } from '../scanner/types';
import { transformDateForField } from '../transforms/dates';
import { transformNameForConcept } from '../transforms/names';
import { resolveOptionMatch, validateValueAgainstConstraints } from '../transforms/options';
import { transformPhoneForField, transformPostalCode } from '../transforms/phones';
import { computeCgpaValue, computeConvertedPercentage } from '../transforms/scores';
import {
  getProfileValueByPath,
  maskPreviewValue,
  type DocumentRecord,
  type Profile,
} from '../vault/schema';

export type PlanStatusColor = 'green' | 'amber' | 'red' | 'neutral';

export interface PlannedActionItem {
  ephemeralId: string;
  fingerprint: string;
  descriptor: FieldDescriptor;
  match: FieldMatchResult;
  conceptPath: string;
  conceptLabel: string;
  rawValue: string;
  formattedValue: string;
  maskedPreview: string;
  isFile: boolean;
  isDerived: boolean;
  willOverwrite: boolean;
  approved: boolean;
  skipped: boolean;
  requiresSeparateConfirm: boolean;
  statusColor: PlanStatusColor;
  conversionNote?: string;
  validationError?: string;
  warning?: string;
  fileConstraints?: ParsedFileConstraints;
  preferredOutputMime?: 'auto' | OutputDocumentMime;
  documentRecord?: DocumentRecord;
  preparedDocument?: PreparedDocumentResult;
  applied: boolean;
  verified: boolean;
}

export interface FillPlan {
  items: PlannedActionItem[];
  initiallyEmptyNonFileEligible: number;
  initiallyEmptyFileEligible: number;
  createdAt: number;
}

export interface UndoSnapshotEntry {
  ephemeralId: string;
  fingerprint: string;
  controlKind: FieldDescriptor['controlKind'];
  previousValue: string;
  previousChecked: boolean;
  writtenValue: string;
  writtenChecked: boolean;
}

export interface ApplyReport {
  appliedCount: number;
  verifiedNonFileCount: number;
  verifiedFileCount: number;
  failedCount: number;
  errors: Array<{ ephemeralId: string; label: string; error: string }>;
  undoSnapshot: UndoSnapshotEntry[];
}

export interface MetricsSummary {
  verifiedNonFileFills: number;
  initiallyEmptyNonFileTargets: number;
  verifiedFileAttachments: number;
  initiallyEmptyFileTargets: number;
  greenCount: number;
  amberCount: number;
  redCount: number;
  skippedCount: number;
  unsupportedCount: number;
  elapsedSeconds: number;
  estimatedSecondsSaved: number;
}

function resolveEducationEntry(profile: Profile, path: string) {
  const m = /^education\[([^\]]+)\]\./.exec(path);
  if (!m) return profile.education[0];
  const sel = m[1]!;
  if (/^\d+$/.test(sel)) return profile.education[Number(sel)];
  if (sel.startsWith('level=')) {
    const lvl = sel.slice('level='.length).toLowerCase();
    return profile.education.find((e) => e.level.toLowerCase() === lvl);
  }
  return profile.education.find((e) => e.id === sel);
}

export function buildPlanItemForMatch(
  match: FieldMatchResult,
  profile: Profile,
  overridePath?: string,
  prevApproved?: boolean,
  preferredOutputMime?: 'auto' | OutputDocumentMime,
): PlannedActionItem {
  const desc = match.descriptor;
  const conceptPath = overridePath ?? match.best?.concept.path ?? '';
  const conceptLabel =
    overridePath && overridePath !== match.best?.concept.path
      ? overridePath
      : match.best?.concept.label ?? 'Unmapped';

  const isFile = desc.controlKind === 'file';
  const willOverwrite = desc.isOccupied;

  if (!conceptPath) {
    return {
      ephemeralId: desc.ephemeralId,
      fingerprint: desc.fingerprint,
      descriptor: desc,
      match,
      conceptPath: '',
      conceptLabel: 'Needs mapping',
      rawValue: '',
      formattedValue: '',
      maskedPreview: '—',
      isFile,
      isDerived: false,
      willOverwrite,
      approved: false,
      skipped: false,
      requiresSeparateConfirm: true,
      statusColor: desc.constraints.required ? 'red' : 'amber',
      warning: match.reason,
      fileConstraints: isFile ? parseFileConstraints(desc) : undefined,
      applied: false,
      verified: false,
    };
  }

  // Document / File field planning
  if (isFile) {
    const fileConstraints = parseFileConstraints(desc);
    const rawDoc = getProfileValueByPath(profile, conceptPath);
    const docRecord = rawDoc && typeof rawDoc === 'object' ? (rawDoc as DocumentRecord) : undefined;

    let warning: string | undefined;
    let validationError: string | undefined;

    if (!overridePath && fileConstraints.intent === 'ambiguous' && docRecord?.kind === 'id') {
      validationError = 'Refusing to attach an ID card to an ambiguous file upload field';
    } else if (!docRecord) {
      validationError = `No "${conceptLabel}" uploaded in profile`;
    } else if (fileConstraints.conflicts.length > 0) {
      validationError = fileConstraints.conflicts.join('; ');
    }

    if (fileConstraints.warnings.length > 0) {
      warning = fileConstraints.warnings.join(' ');
    }

    return {
      ephemeralId: desc.ephemeralId,
      fingerprint: desc.fingerprint,
      descriptor: desc,
      match,
      conceptPath,
      conceptLabel,
      rawValue: docRecord?.originalName ?? '',
      formattedValue: docRecord?.originalName ?? '',
      maskedPreview: docRecord ? `${docRecord.originalName} (${docRecord.mime})` : 'Missing file',
      isFile: true,
      isDerived: false,
      willOverwrite,
      approved: prevApproved ?? false, // Documents ALWAYS require separate explicit confirmation
      skipped: false,
      requiresSeparateConfirm: true,
      statusColor: validationError ? 'red' : 'amber',
      warning,
      validationError,
      fileConstraints,
      preferredOutputMime: preferredOutputMime ?? 'auto',
      documentRecord: docRecord,
      applied: false,
      verified: false,
    };
  }

  // Non-file value resolution & transformation
  const rawVal = getProfileValueByPath(profile, conceptPath);
  const rawStr = rawVal === null || rawVal === undefined ? '' : String(rawVal);
  let formattedValue = rawStr;
  let conversionNote: string | undefined;
  let validationError: string | undefined;
  let warning: string | undefined = match.conflictWarning;
  let isDerived = false;
  let needsReview = match.band !== 'high';

  if (conceptPath === 'person.fullName' || conceptPath === 'person.firstName' || conceptPath === 'person.lastName') {
    const res = transformNameForConcept(profile.person, conceptPath);
    if (!res.ok) validationError = res.error;
    else {
      formattedValue = res.value;
      conversionNote = res.conversionNote;
      if (res.needsReview) needsReview = true;
    }
  } else if (conceptPath === 'person.dob') {
    const res = transformDateForField(rawStr, desc);
    if (!res.ok) validationError = res.error;
    else {
      formattedValue = res.value;
      conversionNote = res.conversionNote;
      if (res.needsReview) needsReview = true;
    }
  } else if (conceptPath === 'person.phone' || conceptPath.endsWith('.phone')) {
    const res = transformPhoneForField(rawStr, desc);
    if (!res.ok) validationError = res.error;
    else {
      formattedValue = res.value;
      conversionNote = res.conversionNote;
      if (res.needsReview) needsReview = true;
    }
  } else if (conceptPath.endsWith('.postalCode')) {
    const res = transformPostalCode(rawStr);
    if (!res.ok) validationError = res.error;
    else formattedValue = res.value;
  } else if (conceptPath.endsWith('.percentage')) {
    const entry = resolveEducationEntry(profile, conceptPath);
    if (!entry) {
      validationError = 'Matching education entry not found in profile';
    } else {
      const res = computeConvertedPercentage(entry);
      if (!res.ok) validationError = res.error;
      else {
        formattedValue = res.value;
        conversionNote = res.conversionNote;
        isDerived = res.transformed;
        if (res.needsReview || res.transformed) needsReview = true;
      }
    }
  } else if (conceptPath.endsWith('.cgpa')) {
    const entry = resolveEducationEntry(profile, conceptPath);
    if (!entry) {
      validationError = 'Matching education entry not found in profile';
    } else {
      const res = computeCgpaValue(entry);
      if (!res.ok) validationError = res.error;
      else {
        formattedValue = res.value;
        conversionNote = res.conversionNote;
        isDerived = res.transformed;
        if (res.needsReview || res.transformed) needsReview = true;
      }
    }
  } else if (conceptPath === 'family.guardianName' && !rawStr.trim()) {
    validationError = 'Guardian name is blank — confirm whether Father/Mother is the guardian or enter a guardian name';
    needsReview = true;
  } else if (!rawStr.trim()) {
    validationError = `Profile fact "${conceptLabel}" is empty`;
  }

  // Option matching for select / radio-group
  if (!validationError && (desc.controlKind === 'select' || desc.controlKind === 'radio-group')) {
    const optRes = resolveOptionMatch(formattedValue, desc.options);
    if (!optRes.ok) {
      validationError = optRes.error;
    } else {
      formattedValue = optRes.value;
      if (optRes.conversionNote) conversionNote = optRes.conversionNote;
    }
  }

  // Constraint checks (pattern, min/max, maxLength without truncation)
  if (!validationError) {
    const cErr = validateValueAgainstConstraints(formattedValue, desc);
    if (cErr) validationError = cErr;
  }

  if (willOverwrite) {
    warning = warning
      ? `${warning}; Field already has an answer (kept intact by default)`
      : 'Field already has an answer — will not overwrite unless approved';
  }

  const requiresSeparateConfirm = needsReview || isDerived || willOverwrite || Boolean(warning);
  const canAutoSelect =
    !validationError &&
    !willOverwrite &&
    !requiresSeparateConfirm &&
    match.band === 'high';

  const statusColor: PlanStatusColor = validationError
    ? 'red'
    : requiresSeparateConfirm
      ? 'amber'
      : 'green';

  return {
    ephemeralId: desc.ephemeralId,
    fingerprint: desc.fingerprint,
    descriptor: desc,
    match,
    conceptPath,
    conceptLabel,
    rawValue: rawStr,
    formattedValue,
    maskedPreview: validationError ? '—' : maskPreviewValue(formattedValue, match.best?.concept.dataType),
    isFile: false,
    isDerived,
    willOverwrite,
    approved: prevApproved ?? canAutoSelect,
    skipped: false,
    requiresSeparateConfirm,
    statusColor,
    conversionNote,
    validationError,
    warning,
    applied: false,
    verified: false,
  };
}

export function planFills(
  matches: FieldMatchResult[],
  profile: Profile,
  existingOverrides?: Record<string, { path?: string; approved?: boolean; skipped?: boolean }>,
): FillPlan {
  const items = matches.map((m) => {
    const prev = existingOverrides?.[m.ephemeralId] ?? existingOverrides?.[m.descriptor.fingerprint];
    const item = buildPlanItemForMatch(m, profile, prev?.path, prev?.approved);
    if (prev?.skipped) {
      item.skipped = true;
      item.approved = false;
      item.statusColor = 'neutral';
    }
    return item;
  });

  const initiallyEmptyNonFileEligible = items.filter((i) => !i.isFile && !i.descriptor.isOccupied).length;
  const initiallyEmptyFileEligible = items.filter((i) => i.isFile && !i.descriptor.isOccupied).length;

  return {
    items,
    initiallyEmptyNonFileEligible,
    initiallyEmptyFileEligible,
    createdAt: Date.now(),
  };
}

function setNativeControlValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, val: string): void {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, val);
  } else {
    el.value = val;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function setNativeCheckboxOrRadio(el: HTMLInputElement, checked: boolean): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
  if (descriptor?.set) {
    descriptor.set.call(el, checked);
  } else {
    el.checked = checked;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export async function prepareDocumentsForPlan(
  plan: FillPlan,
  readBlob: (blobId: string) => Promise<{ bytes: Uint8Array; mime: string; name?: string } | null>,
): Promise<FillPlan> {
  const updatedItems = await Promise.all(
    plan.items.map(async (item) => {
      if (!item.isFile || !item.documentRecord || !item.fileConstraints || item.validationError) {
        return item;
      }
      const blob = await readBlob(item.documentRecord.blobId);
      if (!blob) {
        return {
          ...item,
          validationError: `Document blob "${item.documentRecord.originalName}" could not be loaded from vault`,
          statusColor: 'red' as const,
        };
      }
      const effectiveConstraints: ParsedFileConstraints = {
        ...item.fileConstraints,
        preferredOutputMime:
          item.preferredOutputMime && item.preferredOutputMime !== 'auto' ? item.preferredOutputMime : undefined,
      };
      const prepared = await prepareCompliantDocument(
        {
          bytes: blob.bytes,
          mime: blob.mime || item.documentRecord.mime,
          name: blob.name || item.documentRecord.originalName,
        },
        effectiveConstraints,
      );
      if (!prepared.ok) {
        return {
          ...item,
          preparedDocument: prepared,
          validationError: prepared.error,
          statusColor: 'red' as const,
          approved: false,
        };
      }
      return {
        ...item,
        preparedDocument: prepared,
        maskedPreview: `${prepared.outputName} (${prepared.outputBytes.toLocaleString()} B)`,
        conversionNote: prepared.notes.join(' · '),
        statusColor: 'amber' as const,
      };
    }),
  );
  return { ...plan, items: updatedItems };
}

export function applyApprovedPlan(
  plan: FillPlan,
  registry: DomTargetRegistry,
  observer?: DomObserverController,
): ApplyReport {
  const errors: ApplyReport['errors'] = [];
  const undoSnapshot: UndoSnapshotEntry[] = [];
  let appliedCount = 0;
  let verifiedNonFileCount = 0;
  let verifiedFileCount = 0;

  observer?.setSuppressMutations(true);
  try {
    for (const item of plan.items) {
      if (!item.approved || item.skipped || item.validationError) continue;

      const target = registry.get(item.ephemeralId);
      if (!target) {
        errors.push({
          ephemeralId: item.ephemeralId,
          label: item.descriptor.primaryLabel,
          error: 'Target control is no longer in the DOM (stale after page update)',
        });
        continue;
      }

      if (item.isFile) {
        if (!(target.element instanceof HTMLInputElement)) continue;
        if (!item.preparedDocument?.ok) {
          errors.push({
            ephemeralId: item.ephemeralId,
            label: item.descriptor.primaryLabel,
            error: item.preparedDocument?.error ?? 'Document is not prepared for attachment',
          });
          continue;
        }
        const outcome = attachPreparedFileToInput(target.element, item.preparedDocument);
        if (!outcome.ok) {
          errors.push({
            ephemeralId: item.ephemeralId,
            label: item.descriptor.primaryLabel,
            error: outcome.error ?? 'Attachment verification failed',
          });
          item.applied = false;
          item.verified = false;
          item.statusColor = 'red';
          item.validationError = outcome.error;
        } else {
          item.applied = true;
          item.verified = true;
          item.statusColor = 'green';
          appliedCount += 1;
          verifiedFileCount += 1;
        }
        continue;
      }

      if (target.ariaRole === 'radiogroup' && target.ariaOptions) {
        const prevOpt = target.ariaOptions.find((o) => o.element.getAttribute('aria-checked') === 'true');
        const matchOpt = target.ariaOptions.find((o) => o.value === item.formattedValue);
        if (!matchOpt) {
          errors.push({
            ephemeralId: item.ephemeralId,
            label: item.descriptor.primaryLabel,
            error: `ARIA radio option "${item.formattedValue}" not found`,
          });
          continue;
        }
        undoSnapshot.push({
          ephemeralId: item.ephemeralId,
          fingerprint: item.fingerprint,
          controlKind: 'radio-group',
          previousValue: prevOpt?.value ?? '',
          previousChecked: Boolean(prevOpt),
          writtenValue: matchOpt.value,
          writtenChecked: true,
        });
        matchOpt.element.click();
        if (matchOpt.element.getAttribute('aria-checked') !== 'true') {
          matchOpt.element.setAttribute('aria-checked', 'true');
        }
        const retained = matchOpt.element.getAttribute('aria-checked') === 'true';
        item.applied = true;
        item.verified = retained;
        item.statusColor = retained ? 'green' : 'red';
        if (retained) {
          appliedCount += 1;
          verifiedNonFileCount += 1;
        }
        continue;
      }

      if (target.ariaRole === 'listbox' && target.ariaOptions) {
        const prevOpt = target.ariaOptions.find((o) => o.element.getAttribute('aria-selected') === 'true');
        const matchOpt = target.ariaOptions.find((o) => o.value === item.formattedValue);
        if (!matchOpt) {
          errors.push({
            ephemeralId: item.ephemeralId,
            label: item.descriptor.primaryLabel,
            error: `ARIA option "${item.formattedValue}" not found`,
          });
          continue;
        }
        undoSnapshot.push({
          ephemeralId: item.ephemeralId,
          fingerprint: item.fingerprint,
          controlKind: 'select',
          previousValue: prevOpt?.value ?? '',
          previousChecked: false,
          writtenValue: matchOpt.value,
          writtenChecked: false,
        });
        target.element.click();
        matchOpt.element.click();
        if (matchOpt.element.getAttribute('aria-selected') !== 'true') {
          matchOpt.element.setAttribute('aria-selected', 'true');
        }
        const retained = matchOpt.element.getAttribute('aria-selected') === 'true';
        item.applied = true;
        item.verified = retained;
        item.statusColor = retained ? 'green' : 'red';
        if (retained) {
          appliedCount += 1;
          verifiedNonFileCount += 1;
        }
        continue;
      }

      if (target.ariaRole === 'checkbox') {
        const prevChecked = target.element.getAttribute('aria-checked') === 'true';
        const nextChecked = ['true', 'yes', '1', 'on'].includes(item.formattedValue.toLowerCase());
        undoSnapshot.push({
          ephemeralId: item.ephemeralId,
          fingerprint: item.fingerprint,
          controlKind: 'checkbox',
          previousValue: String(prevChecked),
          previousChecked: prevChecked,
          writtenValue: String(nextChecked),
          writtenChecked: nextChecked,
        });
        if (prevChecked !== nextChecked) {
          target.element.click();
          if (target.element.getAttribute('aria-checked') !== String(nextChecked)) {
            target.element.setAttribute('aria-checked', String(nextChecked));
          }
        }
        const retained = target.element.getAttribute('aria-checked') === String(nextChecked);
        item.applied = true;
        item.verified = retained;
        item.statusColor = retained ? 'green' : 'red';
        if (retained) {
          appliedCount += 1;
          verifiedNonFileCount += 1;
        }
        continue;
      }

      if (target.controlKind === 'radio-group' && target.radioGroup) {
        const prevCheckedRadio = target.radioGroup.find((r) => r.checked);
        const matchRadio = target.radioGroup.find((r) => r.value === item.formattedValue);
        if (!matchRadio) {
          errors.push({
            ephemeralId: item.ephemeralId,
            label: item.descriptor.primaryLabel,
            error: `Radio option "${item.formattedValue}" not found`,
          });
          continue;
        }
        undoSnapshot.push({
          ephemeralId: item.ephemeralId,
          fingerprint: item.fingerprint,
          controlKind: 'radio-group',
          previousValue: prevCheckedRadio?.value ?? '',
          previousChecked: Boolean(prevCheckedRadio),
          writtenValue: matchRadio.value,
          writtenChecked: true,
        });
        setNativeCheckboxOrRadio(matchRadio, true);
        const retained = matchRadio.checked;
        item.applied = true;
        item.verified = retained;
        if (retained) {
          item.statusColor = 'green';
          appliedCount += 1;
          verifiedNonFileCount += 1;
        } else {
          item.statusColor = 'red';
          item.validationError = 'Radio selection did not stick';
        }
        continue;
      }

      const el = target.element;
      if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'checkbox') {
        const prevChecked = el.checked;
        const nextChecked = ['true', 'yes', '1', 'on'].includes(item.formattedValue.toLowerCase());
        undoSnapshot.push({
          ephemeralId: item.ephemeralId,
          fingerprint: item.fingerprint,
          controlKind: 'checkbox',
          previousValue: el.value,
          previousChecked: prevChecked,
          writtenValue: el.value,
          writtenChecked: nextChecked,
        });
        setNativeCheckboxOrRadio(el, nextChecked);
        const retained = el.checked === nextChecked;
        item.applied = true;
        item.verified = retained;
        if (retained) {
          item.statusColor = 'green';
          appliedCount += 1;
          verifiedNonFileCount += 1;
        } else {
          item.statusColor = 'red';
        }
        continue;
      }

      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        // Re-check constraints before write
        const err = validateValueAgainstConstraints(item.formattedValue, item.descriptor);
        if (err) {
          item.validationError = err;
          item.statusColor = 'red';
          errors.push({ ephemeralId: item.ephemeralId, label: item.descriptor.primaryLabel, error: err });
          continue;
        }

        const previousValue = el.value;
        undoSnapshot.push({
          ephemeralId: item.ephemeralId,
          fingerprint: item.fingerprint,
          controlKind: target.controlKind,
          previousValue,
          previousChecked: false,
          writtenValue: item.formattedValue,
          writtenChecked: false,
        });

        setNativeControlValue(el, item.formattedValue);
        const retained = el.value === item.formattedValue;
        item.applied = true;
        item.verified = retained;
        if (retained) {
          item.statusColor = 'green';
          appliedCount += 1;
          verifiedNonFileCount += 1;
        } else {
          item.statusColor = 'red';
          item.validationError = `Target retained "${el.value}" instead of "${item.formattedValue}"`;
          errors.push({
            ephemeralId: item.ephemeralId,
            label: item.descriptor.primaryLabel,
            error: item.validationError,
          });
        }
      }
    }
  } finally {
    // Allow React/DOM microtasks to settle before re-enabling observer
    setTimeout(() => observer?.setSuppressMutations(false), 30);
  }

  return {
    appliedCount,
    verifiedNonFileCount,
    verifiedFileCount,
    failedCount: errors.length,
    errors,
    undoSnapshot,
  };
}

/**
 * Restores only entries that are still unchanged since the last batch.
 */
export function undoLastBatch(
  snapshot: UndoSnapshotEntry[],
  registry: DomTargetRegistry,
  observer?: DomObserverController,
): { restoredCount: number; skippedModifiedCount: number } {
  let restoredCount = 0;
  let skippedModifiedCount = 0;

  observer?.setSuppressMutations(true);
  try {
    for (const entry of snapshot) {
      const target = registry.get(entry.ephemeralId) ?? registry.findByFingerprint(entry.fingerprint);
      if (!target) continue;

      if (target.ariaRole === 'radiogroup' && target.ariaOptions) {
        const current = target.ariaOptions.find((o) => o.element.getAttribute('aria-checked') === 'true')?.value ?? '';
        if (current !== entry.writtenValue) {
          skippedModifiedCount += 1;
          continue;
        }
        const prev = target.ariaOptions.find((o) => o.value === entry.previousValue);
        if (entry.previousChecked && prev) prev.element.click();
        else {
          for (const opt of target.ariaOptions) opt.element.setAttribute('aria-checked', 'false');
        }
        restoredCount += 1;
        continue;
      }

      if (target.ariaRole === 'listbox' && target.ariaOptions) {
        const current = target.ariaOptions.find((o) => o.element.getAttribute('aria-selected') === 'true')?.value ?? '';
        if (current !== entry.writtenValue) {
          skippedModifiedCount += 1;
          continue;
        }
        const prev = target.ariaOptions.find((o) => o.value === entry.previousValue);
        if (prev) prev.element.click();
        else {
          for (const opt of target.ariaOptions) opt.element.setAttribute('aria-selected', 'false');
        }
        restoredCount += 1;
        continue;
      }

      if (target.ariaRole === 'checkbox') {
        const curChecked = target.element.getAttribute('aria-checked') === 'true';
        if (curChecked !== entry.writtenChecked) {
          skippedModifiedCount += 1;
          continue;
        }
        if (curChecked !== entry.previousChecked) target.element.click();
        restoredCount += 1;
        continue;
      }

      if (target.controlKind === 'radio-group' && target.radioGroup) {
        const currentChecked = target.radioGroup.find((r) => r.checked)?.value ?? '';
        if (currentChecked !== entry.writtenValue) {
          skippedModifiedCount += 1;
          continue;
        }
        for (const r of target.radioGroup) {
          setNativeCheckboxOrRadio(r, entry.previousChecked && r.value === entry.previousValue);
        }
        restoredCount += 1;
        continue;
      }

      const el = target.element;
      if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'checkbox') {
        if (el.checked !== entry.writtenChecked) {
          skippedModifiedCount += 1;
          continue;
        }
        setNativeCheckboxOrRadio(el, entry.previousChecked);
        restoredCount += 1;
        continue;
      }

      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        if (el.value !== entry.writtenValue) {
          skippedModifiedCount += 1;
          continue;
        }
        setNativeControlValue(el, entry.previousValue);
        restoredCount += 1;
      }
    }
  } finally {
    setTimeout(() => observer?.setSuppressMutations(false), 30);
  }

  return { restoredCount, skippedModifiedCount };
}

export function computeMetricsSummary(
  plan: FillPlan | null,
  skippedCount: number,
  unsupportedCount: number,
  elapsedSeconds: number,
): MetricsSummary {
  if (!plan) {
    return {
      verifiedNonFileFills: 0,
      initiallyEmptyNonFileTargets: 0,
      verifiedFileAttachments: 0,
      initiallyEmptyFileTargets: 0,
      greenCount: 0,
      amberCount: 0,
      redCount: 0,
      skippedCount,
      unsupportedCount,
      elapsedSeconds,
      estimatedSecondsSaved: 0,
    };
  }

  // Only count new fills for initially empty targets so repeated scans never double-count
  const verifiedNonFileFills = plan.items.filter(
    (i) => !i.isFile && i.verified && !i.willOverwrite,
  ).length;
  const verifiedFileAttachments = plan.items.filter(
    (i) => i.isFile && i.verified && !i.willOverwrite,
  ).length;

  const greenCount = plan.items.filter((i) => i.statusColor === 'green').length;
  const amberCount = plan.items.filter((i) => i.statusColor === 'amber').length;
  const redCount = plan.items.filter((i) => i.statusColor === 'red').length;
  const itemSkipped = plan.items.filter((i) => i.skipped).length;

  const estimatedSecondsSaved = Math.max(
    0,
    Math.round(8 * verifiedNonFileFills + 30 * verifiedFileAttachments - elapsedSeconds),
  );

  return {
    verifiedNonFileFills,
    initiallyEmptyNonFileTargets: plan.initiallyEmptyNonFileEligible,
    verifiedFileAttachments,
    initiallyEmptyFileTargets: plan.initiallyEmptyFileEligible,
    greenCount,
    amberCount,
    redCount,
    skippedCount: skippedCount + itemSkipped,
    unsupportedCount,
    elapsedSeconds: Math.round(elapsedSeconds),
    estimatedSecondsSaved,
  };
}
