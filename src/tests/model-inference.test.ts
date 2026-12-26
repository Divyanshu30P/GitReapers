// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UNSEEN_HELD_OUT_HTML } from '../fixtures/forms';
import { buildConceptCatalog } from '../matching/concepts';
import { rankFields } from '../matching/ranker';
import { inferSubjectHint } from '../scanner/domScanner';
import { parseHtmlToSafeModel } from '../scanner/htmlParserCore';
import { sanitizeText, tokenizeIdentifier } from '../scanner/safety';
import type { ControlKind, FieldDescriptor } from '../scanner/types';
import { createDemoBundle } from '../vault/demoFixtures';

describe('Model-Backed Local ONNX Inference (Held-out Unseen Paraphrases)', () => {
  it('runs Xenova/paraphrase-multilingual-MiniLM-L12-v2 offline from local files and measures held-out accuracy & latency', async () => {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = path.resolve(process.cwd(), 'public', 'models') + path.sep;

    const loadStart = performance.now();
    const extractor = await pipeline(
      'feature-extraction',
      'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      { dtype: 'q8', local_files_only: true },
    );
    const loadMs = Math.round(performance.now() - loadStart);

    const embedFn = async (texts: string[]) => {
      if (texts.length === 0) return [];
      const out = await extractor(texts, { pooling: 'mean', normalize: true });
      return out.tolist() as number[][];
    };

    const demo = createDemoBundle();
    const concepts = buildConceptCatalog(demo.profile);
    const conceptTexts = concepts.map(
      (c) => `${c.label}. ${c.description}. Aliases: ${c.aliases.slice(0, 6).join(', ')}`,
    );
    const conceptVecArr = await embedFn(conceptTexts);
    const conceptVectors = new Map<string, number[]>();
    concepts.forEach((c, i) => {
      conceptVectors.set(c.id, conceptVecArr[i]!);
    });

    // Build descriptors directly from the safely parsed 4th unseen HTML form (no DOM needed in node env)
    const safeModel = parseHtmlToSafeModel(UNSEEN_HELD_OUT_HTML);
    const descriptors: FieldDescriptor[] = [];
    for (const sec of safeModel.sections) {
      for (const el of sec.elements) {
        const controlKind: ControlKind =
          el.tag === 'select'
            ? 'select'
            : el.tag === 'textarea'
              ? 'textarea'
              : el.type === 'email'
                ? 'email'
                : el.type === 'number'
                  ? 'number'
                  : el.type === 'file'
                    ? 'file'
                    : 'text';
        const ctx = `${el.label} ${sec.heading} ${el.helperText}`;
        descriptors.push({
          ephemeralId: el.ephemeralId,
          fingerprint: el.ephemeralId,
          controlKind,
          inputType: el.type,
          labels: [el.label],
          primaryLabel: sanitizeText(el.label),
          ariaDescribedByText: '',
          placeholder: el.placeholder,
          nameAttr: el.name,
          autocompleteAttr: el.autocomplete,
          idTokens: tokenizeIdentifier(el.name),
          fieldsetLegend: sec.legend,
          sectionHeading: sec.heading,
          helperText: el.helperText,
          repeatIndex: 0,
          inferredSubjectHint: inferSubjectHint(ctx),
          options: el.options.map((o) => ({ ...o, normalizedLabel: o.label.toLowerCase() })),
          isOccupied: false,
          constraints: { required: el.required, accept: el.accept },
        });
      }
    }

    const inferStart = performance.now();
    const matches = await rankFields(descriptors, concepts, [], {
      scopeOrigin: 'unseen:held-out',
      embedFn,
      conceptVectors,
    });
    const inferMs = Math.round(performance.now() - inferStart);

    const expectedPaths: Record<string, string> = {
      "Candidate's Given Name": 'person.firstName',
      'Family Surname': 'person.lastName',
      'Electronic Mail Contact': 'person.email',
      'Birth Date (DD-MM-YYYY)': 'person.dob',
      'Paternal Name': 'family.fatherName',
      'Current Postal PIN': 'addresses.current.postalCode',
      'Cumulative Grade Point Average': 'education[0].cgpa',
      'Upload Curriculum Vitae': 'documents.resume',
    };

    let correct = 0;
    let wrong = 0;
    let reviewOrAsk = 0;
    const perField: Array<{ label: string; predicted: string | null; expected: string; band: string; method: string; score: number }> = [];

    for (const m of matches) {
      const exp = expectedPaths[m.descriptor.primaryLabel] ?? '';
      const pred = m.best?.concept.path ?? null;
      if (m.band !== 'high') reviewOrAsk += 1;
      if (pred === exp) correct += 1;
      else wrong += 1;
      perField.push({
        label: m.descriptor.primaryLabel,
        predicted: pred,
        expected: exp,
        band: m.band,
        method: m.method,
        score: m.best?.score ?? 0,
      });
    }

    console.info(
      `[Model-Backed Held-out Benchmark] loadMs=${loadMs}, inferMs=${inferMs}, fields=${matches.length}, correct=${correct}, wrong=${wrong}, reviewOrAsk=${reviewOrAsk}, coverage=${((correct / matches.length) * 100).toFixed(1)}%`,
    );
    console.table(perField);

    // Also explicitly test a pure unseen Hindi/paraphrase embedding query without exact alias hit
    const paraphraseRes = await rankFields(
      [
        {
          ephemeralId: 'p-test',
          fingerprint: 'p-test',
          controlKind: 'text',
          inputType: 'text',
          labels: ['Where do you currently reside (city or town)?'],
          primaryLabel: 'Where do you currently reside (city or town)?',
          ariaDescribedByText: '',
          placeholder: '',
          nameAttr: 'x_res',
          autocompleteAttr: '',
          idTokens: [],
          fieldsetLegend: 'Current Address',
          sectionHeading: 'Current Residence',
          helperText: '',
          repeatIndex: 0,
          inferredSubjectHint: 'address',
          options: [],
          isOccupied: false,
          constraints: { required: false },
        },
      ],
      concepts,
      [],
      { scopeOrigin: 'unseen:paraphrase', embedFn, conceptVectors },
    );
    expect(paraphraseRes[0]?.method).toBe('semantic-embedding');
    expect(paraphraseRes[0]?.best?.concept.path).toBe('addresses.current.city');

    // Regression check: confirmation wrappers ("Confirm Full Name *", "Re-enter Full Name") must match person.fullName, NOT person.firstName
    const confirmMatches = await rankFields(
      [
        {
          ephemeralId: 'confirm-fn-1',
          fingerprint: 'confirm-fn-1',
          controlKind: 'text',
          inputType: 'text',
          labels: ['Confirm Full Name *'],
          primaryLabel: 'Confirm Full Name *',
          ariaDescribedByText: '',
          placeholder: '',
          nameAttr: 'confirm_full_name',
          autocompleteAttr: '',
          idTokens: ['confirm', 'full', 'name'],
          fieldsetLegend: 'Personal Details',
          sectionHeading: 'Personal Details',
          helperText: '',
          repeatIndex: 0,
          inferredSubjectHint: 'applicant',
          options: [],
          isOccupied: false,
          constraints: { required: true },
        },
        {
          ephemeralId: 'confirm-fn-2',
          fingerprint: 'confirm-fn-2',
          controlKind: 'text',
          inputType: 'text',
          labels: ['Re-enter Full Name'],
          primaryLabel: 'Re-enter Full Name',
          ariaDescribedByText: '',
          placeholder: '',
          nameAttr: 'reenter_name',
          autocompleteAttr: '',
          idTokens: ['reenter', 'name'],
          fieldsetLegend: 'Personal Details',
          sectionHeading: 'Personal Details',
          helperText: '',
          repeatIndex: 0,
          inferredSubjectHint: 'applicant',
          options: [],
          isOccupied: false,
          constraints: { required: true },
        },
      ],
      concepts,
      [],
      { scopeOrigin: 'unseen:confirm-name', embedFn, conceptVectors },
    );
    expect(confirmMatches[0]?.best?.concept.path).toBe('person.fullName');
    expect(confirmMatches[0]?.band).toBe('high');
    expect(confirmMatches[1]?.best?.concept.path).toBe('person.fullName');
    expect(confirmMatches[1]?.band).toBe('high');

    expect(matches.length).toBe(8);
    expect(correct).toBeGreaterThanOrEqual(7);
  }, 60000);
});
