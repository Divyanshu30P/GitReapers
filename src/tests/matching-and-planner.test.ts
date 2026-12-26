import { describe, expect, it } from 'vitest';
import { PRACTICE_FORMS } from '../fixtures/forms';
import { buildConceptCatalog } from '../matching/concepts';
import { normalizeLabelText } from '../matching/normalize';
import { rankFields } from '../matching/ranker';
import { applyApprovedPlan, computeMetricsSummary, planFills, undoLastBatch } from '../planner/planner';
import { DomTargetRegistry, scanDom } from '../scanner/domScanner';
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
});
