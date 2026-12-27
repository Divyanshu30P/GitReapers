import { buildConceptCatalog } from '../matching/concepts';
import { canonicalizeFieldStem, computeTokenOverlap, normalizeLabelText } from '../matching/normalize';
import { isConceptCompatibleWithField } from '../matching/rules';
import { buildPlanItemForMatch, type FillPlan, type PlannedActionItem } from '../planner/planner';
import type { FieldDescriptor } from '../scanner/types';
import type { CustomFact, Profile } from '../vault/schema';

export function buildFactKey(label: string): string {
  const canonical = canonicalizeFieldStem(label) || normalizeLabelText(label);
  const normalized = canonical
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized || `field_${Date.now()}`;
}

export function inferFactDataType(desc?: FieldDescriptor): CustomFact['dataType'] {
  if (!desc) return 'text';
  switch (desc.controlKind) {
    case 'date':
      return 'date';
    case 'email':
      return 'email';
    case 'tel':
      return 'phone';
    case 'url':
      return 'url';
    case 'number':
      return 'number';
    case 'checkbox':
      return 'boolean';
    default:
      return 'text';
  }
}

export function inferFactSubject(desc?: FieldDescriptor): CustomFact['subject'] {
  if (!desc) return 'applicant';
  if (desc.inferredSubjectHint === 'father' || desc.inferredSubjectHint === 'mother' || desc.inferredSubjectHint === 'guardian') {
    return 'family';
  }
  if (desc.inferredSubjectHint === 'address') return 'address';
  if (desc.inferredSubjectHint === 'education') return 'education';
  return 'applicant';
}

export function inferFactAliases(desc?: FieldDescriptor, label?: string): string[] {
  const rawCandidates: string[] = [];
  if (label) rawCandidates.push(label);
  if (desc) {
    if (desc.primaryLabel) rawCandidates.push(desc.primaryLabel);
    rawCandidates.push(...desc.labels);
    if (desc.placeholder) rawCandidates.push(desc.placeholder);
    if (desc.nameAttr) {
      rawCandidates.push(desc.nameAttr.replace(/[_-]+/g, ' '));
    }
  }

  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const raw of rawCandidates) {
    for (const candidate of [normalizeLabelText(raw), canonicalizeFieldStem(raw)]) {
      if (candidate.length >= 2 && candidate.length <= 80 && !seen.has(candidate)) {
        seen.add(candidate);
        aliases.push(candidate);
      }
    }
  }
  return aliases;
}

export interface DiscoverableFieldItem {
  ephemeralId: string;
  fingerprint: string;
  label: string;
  conceptPath: string;
  isBrandNew: boolean;
  descriptor: FieldDescriptor;
}

/**
 * Finds non-skipped, non-file fields in the current FillPlan that are either completely new
 * (no mapped concept in Profile) or mapped to an existing concept that has no value saved yet.
 */
export function findMissingOrNewPlanItems(plan: FillPlan | null): DiscoverableFieldItem[] {
  if (!plan) return [];
  const results: DiscoverableFieldItem[] = [];
  for (const item of plan.items) {
    if (item.skipped || item.isFile) continue;
    const isBrandNew = !item.conceptPath;
    const isEmptyExisting = Boolean(item.conceptPath && item.validationError && !item.rawValue.trim());
    if (!isBrandNew && !isEmptyExisting) continue;

    const cleanLabel = item.descriptor.primaryLabel.replace(/\s*\*\s*$/, '').trim() || item.descriptor.primaryLabel;
    results.push({
      ephemeralId: item.ephemeralId,
      fingerprint: item.fingerprint,
      label: cleanLabel,
      conceptPath: item.conceptPath,
      isBrandNew,
      descriptor: item.descriptor,
    });
  }
  return results;
}

export interface DiscoveredFieldAddition {
  ephemeralId?: string;
  descriptor?: FieldDescriptor;
  label: string;
  value: string;
  existingConceptPath?: string;
}

export interface SavedFieldMapping {
  ephemeralId?: string;
  conceptPath: string;
  label: string;
  hadValue: boolean;
}

function writeStandardPathIfSupported(profile: Profile, path: string, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;

  switch (path) {
    case 'person.fullName': {
      profile.person.fullName = trimmed;
      const parts = trimmed.split(/\s+/).filter(Boolean);
      if (!profile.person.firstName && parts[0]) profile.person.firstName = parts[0];
      if (!profile.person.lastName && parts.length > 1) profile.person.lastName = parts.slice(1).join(' ');
      return true;
    }
    case 'person.firstName':
      profile.person.firstName = trimmed;
      return true;
    case 'person.lastName':
      profile.person.lastName = trimmed;
      return true;
    case 'person.email':
      profile.person.email = trimmed;
      return true;
    case 'person.phone':
      profile.person.phone = trimmed;
      return true;
    case 'person.dob':
      profile.person.dob = trimmed;
      return true;
    case 'person.gender':
      profile.person.gender = trimmed;
      return true;
    case 'family.fatherName':
      profile.family.fatherName = trimmed;
      return true;
    case 'family.motherName':
      profile.family.motherName = trimmed;
      return true;
    case 'family.guardianName':
      profile.family.guardianName = trimmed;
      return true;
    case 'links.linkedin':
      profile.links.linkedin = trimmed;
      return true;
    case 'links.github':
      profile.links.github = trimmed;
      return true;
    case 'links.portfolio':
      profile.links.portfolio = trimmed;
      return true;
    case 'addresses.current.line1':
    case 'addresses.current.city':
    case 'addresses.current.state':
    case 'addresses.current.postalCode': {
      const sub = path.slice('addresses.current.'.length) as 'line1' | 'city' | 'state' | 'postalCode';
      profile.addresses.current = profile.addresses.current ?? {
        id: 'current',
        label: 'Current Address',
        line1: '',
        line2: '',
        city: '',
        state: '',
        postalCode: '',
        country: 'India',
      };
      profile.addresses.current[sub] = trimmed;
      return true;
    }
    default:
      return false;
  }
}

/**
 * Adds newly discovered form fields (with or without values) into Profile,
 * updating writable standard fields or creating/merging rich customFacts with
 * aliases so subsequent websites recognize the field automatically.
 */
export function applyDiscoveredFieldsToProfile(
  profile: Profile,
  additions: DiscoveredFieldAddition[],
): { nextProfile: Profile; savedMappings: SavedFieldMapping[] } {
  const nextProfile: Profile = structuredClone(profile);
  const savedMappings: SavedFieldMapping[] = [];

  for (const add of additions) {
    const cleanLabel = add.label.replace(/\s*\*\s*$/, '').trim() || add.label.trim();
    const cleanValue = add.value.trim();
    if (!cleanLabel) continue;

    // 1. If mapped to an existing writable standard concept path and user gave a value, write it there
    if (add.existingConceptPath && !add.existingConceptPath.startsWith('customFacts.')) {
      if (cleanValue && writeStandardPathIfSupported(nextProfile, add.existingConceptPath, cleanValue)) {
        savedMappings.push({
          ephemeralId: add.ephemeralId,
          conceptPath: add.existingConceptPath,
          label: cleanLabel,
          hadValue: true,
        });
        continue;
      }
      // If empty value for an already-known standard concept, no customFact duplication needed
      if (!cleanValue) continue;
    }

    // 2. Otherwise upsert into customFacts with inferred type & form aliases
    const targetKey =
      add.existingConceptPath?.startsWith('customFacts.')
        ? add.existingConceptPath.slice('customFacts.'.length)
        : buildFactKey(cleanLabel);

    const aliases = inferFactAliases(add.descriptor, cleanLabel);
    const existingIdx = nextProfile.customFacts.findIndex(
      (f) => f.key === targetKey || normalizeLabelText(f.label) === normalizeLabelText(cleanLabel),
    );

    if (existingIdx >= 0) {
      const existing = nextProfile.customFacts[existingIdx]!;
      const mergedAliases = Array.from(new Set([...(existing.aliases ?? []), ...aliases]));
      nextProfile.customFacts[existingIdx] = {
        ...existing,
        value: cleanValue || existing.value,
        aliases: mergedAliases,
      };
      savedMappings.push({
        ephemeralId: add.ephemeralId,
        conceptPath: `customFacts.${existing.key}`,
        label: existing.label,
        hadValue: Boolean(nextProfile.customFacts[existingIdx]!.value.trim()),
      });
    } else {
      const newFact: CustomFact = {
        id: `cf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: cleanLabel,
        key: targetKey,
        value: cleanValue,
        dataType: inferFactDataType(add.descriptor),
        subject: inferFactSubject(add.descriptor),
        aliases,
      };
      nextProfile.customFacts.push(newFact);
      savedMappings.push({
        ephemeralId: add.ephemeralId,
        conceptPath: `customFacts.${targetKey}`,
        label: cleanLabel,
        hadValue: Boolean(cleanValue),
      });
    }
  }

  return { nextProfile, savedMappings };
}

/**
 * Rebuilds FillPlan items that correspond to newly saved profile facts so they
 * immediately show up mapped and ready to approve/fill.
 */
export function applySavedDiscoveriesToPlan(
  plan: FillPlan,
  nextProfile: Profile,
  savedMappings: SavedFieldMapping[],
): FillPlan {
  if (savedMappings.length === 0) return plan;
  const catalog = buildConceptCatalog(nextProfile);
  const byEphemeralId = new Map<string, SavedFieldMapping>();
  for (const m of savedMappings) {
    if (m.ephemeralId) byEphemeralId.set(m.ephemeralId, m);
  }

  const nextItems: PlannedActionItem[] = plan.items.map((item) => {
    const mapped = byEphemeralId.get(item.ephemeralId);
    if (!mapped) return item;
    const concept = catalog.find((c) => c.path === mapped.conceptPath);
    const updatedMatch = {
      ...item.match,
      best: concept
        ? {
            concept,
            score: 1,
            cosineScore: 0,
            tokenOverlap: 1,
            contextScore: 1,
            method: 'exact-alias' as const,
            reason: `Matched to Profile fact "${concept.label}"`,
          }
        : item.match.best,
      band: 'high' as const,
      reason: `Matched to Profile (${mapped.label})`,
    };
    return buildPlanItemForMatch(
      updatedMatch,
      nextProfile,
      mapped.conceptPath,
      mapped.hadValue ? true : item.approved,
      item.preferredOutputMime,
    );
  });

  return { ...plan, items: nextItems };
}

function findSimilarExistingConcept(
  descriptor: FieldDescriptor,
  cleanLabel: string,
  profile: Profile,
): { conceptPath: string; label: string; rawValue: string } | null {
  const catalog = buildConceptCatalog(profile);
  const labelStem = canonicalizeFieldStem(cleanLabel);
  const stemTokenCount = labelStem.split(' ').filter(Boolean).length;
  if (!labelStem) return null;

  let bestMatch: { conceptPath: string; label: string; rawValue: string; score: number } | null = null;

  for (const concept of catalog) {
    if (concept.dataType === 'file') continue;
    const compat = isConceptCompatibleWithField(descriptor, concept);
    if (!compat.ok) continue;

    const conceptStems = Array.from(
      new Set([
        canonicalizeFieldStem(concept.label),
        ...concept.aliases.map(canonicalizeFieldStem),
      ]),
    ).filter(Boolean);

    const exactStemHit = conceptStems.includes(labelStem);
    const overlap = Math.max(...conceptStems.map((cs) => computeTokenOverlap(labelStem, cs)), 0);

    // Require exact canonical stem match OR strong multi-word token similarity (>= 0.72)
    const isStrongMatch = exactStemHit || (stemTokenCount >= 2 && overlap >= 0.72);
    if (!isStrongMatch) continue;

    const score = (exactStemHit ? 1 : overlap) + compat.contextScore * 0.1;
    if (!bestMatch || score > bestMatch.score) {
      const customKey = concept.path.startsWith('customFacts.') ? concept.path.slice('customFacts.'.length) : null;
      const customVal = customKey ? profile.customFacts.find((f) => f.key === customKey)?.value ?? '' : '';
      bestMatch = {
        conceptPath: concept.path,
        label: concept.label,
        rawValue: customVal,
        score,
      };
    }
  }

  return bestMatch ? { conceptPath: bestMatch.conceptPath, label: bestMatch.label, rawValue: bestMatch.rawValue } : null;
}

export interface AutoDiscoverSaveResult {
  nextProfile: Profile;
  nextPlan: FillPlan;
  addedKeysCount: number;
  updatedValuesCount: number;
  savedLabels: string[];
}

/**
 * Automatically adds any newly discovered unmapped form fields (and captures any
 * non-empty non-sensitive typed values from the active page) into Profile, saving
 * changes once per newly discovered field without creating duplicates or update loops.
 */
export function autoDiscoverAndSaveToProfile(
  profile: Profile,
  plan: FillPlan,
  liveValuesByEphemeralId?: Map<string, string>,
): AutoDiscoverSaveResult {
  const additions: DiscoveredFieldAddition[] = [];
  let addedKeysCount = 0;
  let updatedValuesCount = 0;
  const savedLabels: string[] = [];

  for (const item of plan.items) {
    if (item.skipped || item.isFile) continue;
    const cleanLabel = item.descriptor.primaryLabel.replace(/\s*\*\s*$/, '').trim() || item.descriptor.primaryLabel;
    if (!cleanLabel) continue;

    const typedVal = (liveValuesByEphemeralId?.get(item.ephemeralId) ?? '').trim();

    if (!item.conceptPath) {
      // First check whether this "unmapped" label actually matches an existing Profile concept or CustomFact under a slight variation
      const similar = findSimilarExistingConcept(item.descriptor, cleanLabel, profile);
      if (similar) {
        const existingCustom = similar.conceptPath.startsWith('customFacts.')
          ? profile.customFacts.find((f) => `customFacts.${f.key}` === similar.conceptPath)
          : undefined;
        const normClean = normalizeLabelText(cleanLabel);
        const needsAlias = existingCustom && !existingCustom.aliases.map(normalizeLabelText).includes(normClean);
        const needsValue = Boolean(typedVal && !similar.rawValue.trim());

        if (needsAlias || needsValue || !similar.conceptPath.startsWith('customFacts.')) {
          additions.push({
            ephemeralId: item.ephemeralId,
            descriptor: item.descriptor,
            label: cleanLabel,
            value: needsValue ? typedVal : '',
            existingConceptPath: similar.conceptPath,
          });
          if (needsValue) {
            updatedValuesCount++;
            savedLabels.push(cleanLabel);
          }
        }
        continue;
      }

      const targetKey = buildFactKey(cleanLabel);
      const existing = profile.customFacts.find(
        (f) => f.key === targetKey || canonicalizeFieldStem(f.label) === canonicalizeFieldStem(cleanLabel),
      );
      if (!existing) {
        additions.push({
          ephemeralId: item.ephemeralId,
          descriptor: item.descriptor,
          label: cleanLabel,
          value: typedVal,
        });
        addedKeysCount++;
        if (typedVal) updatedValuesCount++;
        savedLabels.push(cleanLabel);
      } else if (typedVal && existing.value.trim() !== typedVal) {
        additions.push({
          ephemeralId: item.ephemeralId,
          descriptor: item.descriptor,
          label: cleanLabel,
          value: typedVal,
          existingConceptPath: `customFacts.${existing.key}`,
        });
        updatedValuesCount++;
        savedLabels.push(cleanLabel);
      }
      continue;
    }

    // Known mapped concept whose value was empty in profile, and user already typed a value on page
    if (typedVal && !item.rawValue.trim()) {
      additions.push({
        ephemeralId: item.ephemeralId,
        descriptor: item.descriptor,
        label: cleanLabel,
        value: typedVal,
        existingConceptPath: item.conceptPath,
      });
      updatedValuesCount++;
      savedLabels.push(cleanLabel);
    }
  }

  if (additions.length === 0) {
    return {
      nextProfile: profile,
      nextPlan: plan,
      addedKeysCount: 0,
      updatedValuesCount: 0,
      savedLabels: [],
    };
  }

  const { nextProfile, savedMappings } = applyDiscoveredFieldsToProfile(profile, additions);
  const nextPlan = applySavedDiscoveriesToPlan(plan, nextProfile, savedMappings);

  return {
    nextProfile,
    nextPlan,
    addedKeysCount,
    updatedValuesCount,
    savedLabels,
  };
}
