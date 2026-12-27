import { describe, expect, it } from 'vitest';
import { PRACTICE_FORMS } from '../fixtures/forms';
import { buildConceptCatalog } from '../matching/concepts';
import { normalizeLabelText } from '../matching/normalize';
import { rankFields } from '../matching/ranker';
import { applyApprovedPlan, computeMetricsSummary, planFills, undoLastBatch } from '../planner/planner';
import {
  applyDiscoveredFieldsToProfile,
  applySavedDiscoveriesToPlan,
  autoDiscoverAndSaveToProfile,
  findMissingOrNewPlanItems,
} from '../profile/fieldDiscovery';
import { DomTargetRegistry, readEligibleTargetValues, scanDom } from '../scanner/domScanner';
import { createDemoBundle } from '../vault/demoFixtures';
import type { LearnedRule } from '../vault/schema';

describe('Semantic Matching, Privacy Sentinels & Planner (Rules & Mocked Vectors)', () => {
  it('never leaks personal sentinel values into the matcher or embedding payload', async () => {
    const demo = createDemoBundle();
    demo.profile.person.fullName = 'SENTINEL_PERSON_NAME_9911';
    demo.profile.person.email = 'sentinel_secret_9911@example.org';
    demo.profile.family.fatherName = 'SENTINEL_FATHER_9911';
    demo.profile.customFacts[0]!.value = 'SENTINEL_CUSTOM_CITY_9911';

    const container = document.createElement('div');
    container.innerHTML = `
      <form>
        <label for="f1">Applicant Name</label><input id="f1" type="text" />
        <label for="f2">Unfamiliar Label XYZ</label><input id="f2" type="text" />
      </form>
    `;
    const registry = new DomTargetRegistry();
    const scanned = scanDom(container, registry);
    const concepts = buildConceptCatalog(demo.profile);

    const capturedEmbedTexts: string[] = [];
    await rankFields(scanned.eligible, concepts, [], {
      scopeOrigin: 'test:sentinel',
      embedFn: async (texts) => {
        capturedEmbedTexts.push(...texts);
        return texts.map(() => new Array(384).fill(0.01));
      },
    });

    const joined = JSON.stringify({ concepts, capturedEmbedTexts });
    expect(joined).not.toContain('SENTINEL_PERSON_NAME_9911');
    expect(joined).not.toContain('sentinel_secret_9911@example.org');
    expect(joined).not.toContain('SENTINEL_FATHER_9911');
    expect(joined).not.toContain('SENTINEL_CUSTOM_CITY_9911');
  });

  it('persists learned rules, resolves guardian disambiguation safely, applies, verifies, and undoes unchanged fields only', async () => {
    const demo = createDemoBundle();
    const container = document.createElement('div');
    container.innerHTML = `
      <form>
        <section>
          <h2>Family Details</h2>
          <label for="g1">Guardian Name</label>
          <input id="g1" type="text" />
        </section>
        <section>
          <h2>Applicant</h2>
          <label for="n1">Applicant Full Name</label>
          <input id="n1" type="text" autocomplete="name" />
          <label for="p1">Pre-filled City</label>
          <input id="p1" type="text" value="Keep Existing City" />
        </section>
      </form>
    `;

    const registry = new DomTargetRegistry();
    const scanned = scanDom(container, registry);
    const concepts = buildConceptCatalog(demo.profile);

    // Without learned rule, blank guardianName must NOT assume fatherName
    const initialMatches = await rankFields(scanned.eligible, concepts, [], {
      scopeOrigin: 'practice:scholarship',
      embedFn: async () => null,
    });
    const initialPlan = planFills(initialMatches, demo.profile);
    const guardianItem = initialPlan.items.find((i) => i.descriptor.primaryLabel === 'Guardian Name');
    const prefilledItem = initialPlan.items.find((i) => i.descriptor.primaryLabel === 'Pre-filled City');

    expect(guardianItem?.approved).toBe(false);
    expect(guardianItem?.validationError).toMatch(/Guardian name is blank/i);
    // Pre-filled field is NOT overwritten by default
    expect(prefilledItem?.willOverwrite).toBe(true);
    expect(prefilledItem?.approved).toBe(false);

    // Now add user-confirmed learned rule mapping Guardian Name -> family.fatherName in this scope
    const rule: LearnedRule = {
      id: 'r1',
      scopeOrigin: 'practice:scholarship',
      section: 'Family Details',
      subject: 'guardian',
      normalizedLabel: normalizeLabelText('Guardian Name'),
      controlType: 'text',
      repeatIndex: 0,
      targetPath: 'family.fatherName',
      relationNote: 'Father confirmed as Guardian',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const learnedMatches = await rankFields(scanned.eligible, concepts, [rule], {
      scopeOrigin: 'practice:scholarship',
      embedFn: async () => null,
    });
    const learnedPlan = planFills(learnedMatches, demo.profile);
    const learnedGuardian = learnedPlan.items.find((i) => i.descriptor.primaryLabel === 'Guardian Name');
    expect(learnedGuardian?.conceptPath).toBe('family.fatherName');
    expect(learnedGuardian?.formattedValue).toBe('Vijay Rao');
    expect(learnedGuardian?.approved).toBe(true);

    // Apply & verify
    const report = applyApprovedPlan(learnedPlan, registry);
    expect(report.verifiedNonFileCount).toBe(2);

    const gInput = container.querySelector('#g1') as HTMLInputElement;
    const nInput = container.querySelector('#n1') as HTMLInputElement;
    const pInput = container.querySelector('#p1') as HTMLInputElement;
    expect(gInput.value).toBe('Vijay Rao');
    expect(nInput.value).toBe('Asha Rao');
    expect(pInput.value).toBe('Keep Existing City');

    // User manually edits nInput after fill; undo must preserve manual edit and revert gInput!
    nInput.value = 'Asha Rao (Edited)';
    const undoRes = undoLastBatch(report.undoSnapshot, registry);
    expect(undoRes.restoredCount).toBe(1);
    expect(undoRes.skippedModifiedCount).toBe(1);
    expect(gInput.value).toBe('');
    expect(nInput.value).toBe('Asha Rao (Edited)');

    const metrics = computeMetricsSummary(learnedPlan, 0, 0, 2);
    expect(metrics.initiallyEmptyNonFileTargets).toBe(2);
    expect(metrics.verifiedNonFileFills).toBe(2);
    expect(Object.keys(PRACTICE_FORMS)).toHaveLength(3);
  });

  it('discovers unknown fields on Website A, captures typed values safely, saves to profile, and auto-matches on Website B', async () => {
    const demo = createDemoBundle();
    // Website A introduces a brand-new field not in profile + a blocked password field
    const siteA = document.createElement('div');
    siteA.innerHTML = `
      <form>
        <label for="apaar">APAAR / ABC ID *</label>
        <input id="apaar" name="apaar_id" type="text" placeholder="12-digit APAAR ID" required />
        <label for="hostel">Preferred Hostel Wing</label>
        <input id="hostel" name="hostel_wing" type="text" />
        <label for="pwd">Portal Password</label>
        <input id="pwd" name="password" type="password" value="Secret123!" />
      </form>
    `;
    const regA = new DomTargetRegistry();
    const scanA = scanDom(siteA, regA);
    const matchesA = await rankFields(scanA.eligible, buildConceptCatalog(demo.profile), [], {
      scopeOrigin: 'https://portal-a.example',
      embedFn: async () => null,
    });
    const planA = planFills(matchesA, demo.profile);
    const discoverable = findMissingOrNewPlanItems(planA);
    expect(discoverable.map((d) => d.label)).toEqual(['APAAR / ABC ID', 'Preferred Hostel Wing']);

    // Simulate user typing into APAAR field on Website A, leave Hostel Wing blank, and ensure password is NEVER read
    (siteA.querySelector('#apaar') as HTMLInputElement).value = '1234-5678-9012';
    const captured = readEligibleTargetValues(
      discoverable.map((d) => ({ ephemeralId: d.ephemeralId, fingerprint: d.fingerprint })),
      regA,
      siteA,
    );
    expect(captured).toHaveLength(1);
    expect(captured[0]!.value).toBe('1234-5678-9012');

    // Save captured APAAR value + add empty Preferred Hostel Wing field slot into Profile
    const apaarItem = discoverable.find((d) => d.label === 'APAAR / ABC ID')!;
    const hostelItem = discoverable.find((d) => d.label === 'Preferred Hostel Wing')!;
    const { nextProfile, savedMappings } = applyDiscoveredFieldsToProfile(demo.profile, [
      {
        ephemeralId: apaarItem.ephemeralId,
        descriptor: apaarItem.descriptor,
        label: apaarItem.label,
        value: captured[0]!.value,
      },
      {
        ephemeralId: hostelItem.ephemeralId,
        descriptor: hostelItem.descriptor,
        label: hostelItem.label,
        value: '',
      },
    ]);

    expect(nextProfile.customFacts.some((f) => f.label === 'APAAR / ABC ID' && f.value === '1234-5678-9012')).toBe(true);
    expect(nextProfile.customFacts.some((f) => f.label === 'Preferred Hostel Wing' && f.value === '')).toBe(true);

    const updatedPlanA = applySavedDiscoveriesToPlan(planA, nextProfile, savedMappings);
    const resolvedApaarA = updatedPlanA.items.find((i) => i.ephemeralId === apaarItem.ephemeralId);
    expect(resolvedApaarA?.formattedValue).toBe('1234-5678-9012');
    expect(resolvedApaarA?.approved).toBe(true);

    // Website B asks for the same field later — FormSaathi now recognizes and auto-fills it from Profile!
    const siteB = document.createElement('div');
    siteB.innerHTML = `
      <form>
        <label for="b_apaar">Academic Bank ID (APAAR / ABC ID)</label>
        <input id="b_apaar" name="apaar_id" type="text" />
      </form>
    `;
    const regB = new DomTargetRegistry();
    const scanB = scanDom(siteB, regB);
    const matchesB = await rankFields(scanB.eligible, buildConceptCatalog(nextProfile), [], {
      scopeOrigin: 'https://portal-b.example',
      embedFn: async () => null,
    });
    const planB = planFills(matchesB, nextProfile);
    expect(planB.items[0]?.conceptPath).toBe('customFacts.apaar_abc_id');
    expect(planB.items[0]?.formattedValue).toBe('1234-5678-9012');
    expect(planB.items[0]?.approved).toBe(true);

    // Also test 1-step autoDiscoverAndSaveToProfile on scan (zero manual Save button required)
    const siteC = document.createElement('div');
    siteC.innerHTML = `
      <form>
        <label for="abc_c">APAAR / ABC ID</label>
        <input id="abc_c" name="apaar_id" type="text" />
        <label for="passport_office_c">Passport Issuance Office</label>
        <input id="passport_office_c" name="passport_issuance_office" type="text" value="Bengaluru RPO" />
        <label for="sports_c">Sports Quota Level</label>
        <input id="sports_c" name="sports_quota_level" type="text" />
      </form>
    `;
    const regC = new DomTargetRegistry();
    const scanC = scanDom(siteC, regC);
    const matchesC = await rankFields(scanC.eligible, buildConceptCatalog(demo.profile), [], {
      scopeOrigin: 'https://portal-c.example',
      embedFn: async () => null,
    });
    const planC = planFills(matchesC, demo.profile);
    const liveValsC = readEligibleTargetValues(
      planC.items.map((i) => ({ ephemeralId: i.ephemeralId, fingerprint: i.fingerprint })),
      regC,
      siteC,
    );
    const autoRes = autoDiscoverAndSaveToProfile(
      demo.profile,
      planC,
      new Map(liveValsC.map((v) => [v.ephemeralId, v.value])),
    );
    expect(autoRes.addedKeysCount).toBe(3);
    expect(autoRes.updatedValuesCount).toBe(1);
    expect(autoRes.nextProfile.customFacts.some((f) => f.label === 'Passport Issuance Office' && f.value === 'Bengaluru RPO')).toBe(
      true,
    );
    expect(autoRes.nextProfile.customFacts.some((f) => f.label === 'Sports Quota Level' && f.value === '')).toBe(
      true,
    );

    // Re-running autoDiscoverAndSaveToProfile on the already-saved profile is idempotent (no duplicate loops)
    const rerun = autoDiscoverAndSaveToProfile(
      autoRes.nextProfile,
      autoRes.nextPlan,
      new Map(liveValsC.map((v) => [v.ephemeralId, v.value])),
    );
    expect(rerun.addedKeysCount).toBe(0);
    expect(rerun.updatedValuesCount).toBe(0);

    // Slight wording variations ("Applicant's Full Name", "Candidate Full Name", "Student Mobile No.", "Candidate Passport Issuance Office")
    // MUST resolve to existing concepts/facts and NEVER create duplicate profile fields!
    const variantsSite = document.createElement('div');
    variantsSite.innerHTML = `
      <form>
        <label for="v1">Full Name</label>
        <input id="v1" name="full_name" type="text" />
        <label for="v2">Applicant's Full Name *</label>
        <input id="v2" name="applicant_full_name" type="text" />
        <label for="v3">Candidate Full Name</label>
        <input id="v3" name="candidate_full_name" type="text" />
        <label for="v4">Candidate's Mobile No.</label>
        <input id="v4" name="candidate_mob" type="tel" />
        <label for="v5">Applicant's Father's Name</label>
        <input id="v5" name="father_name" type="text" />
        <label for="v6">Candidate's Passport Issuance Office</label>
        <input id="v6" name="candidate_passport_office" type="text" />
      </form>
    `;
    const regV = new DomTargetRegistry();
    const scanV = scanDom(variantsSite, regV);
    const matchesV = await rankFields(scanV.eligible, buildConceptCatalog(autoRes.nextProfile), [], {
      scopeOrigin: 'https://portal-variants.example',
      embedFn: async () => null,
    });
    const planV = planFills(matchesV, autoRes.nextProfile);
    const deduped = autoDiscoverAndSaveToProfile(autoRes.nextProfile, planV);

    expect(deduped.addedKeysCount).toBe(0);
    expect(deduped.nextPlan.items[0]?.conceptPath).toBe('person.fullName');
    expect(deduped.nextPlan.items[1]?.conceptPath).toBe('person.fullName');
    expect(deduped.nextPlan.items[2]?.conceptPath).toBe('person.fullName');
    expect(deduped.nextPlan.items[3]?.conceptPath).toBe('person.phone');
    expect(deduped.nextPlan.items[4]?.conceptPath).toBe('family.fatherName');
    expect(deduped.nextPlan.items[5]?.conceptPath).toBe('customFacts.passport_issuance_office');
    expect(deduped.nextPlan.items[5]?.formattedValue).toBe('Bengaluru RPO');
  });
});
