import { describe, expect, it } from 'vitest';
import { parseFileConstraints } from '../documents/constraints';
import { buildPdfFromJpegBytes, isPdfBytes, prepareCompliantDocument, readPngDimensions } from '../documents/processor';
import { extractProfileFieldsFromLines, extractTextLinesFromPdf, normalizeDateStringToIso } from '../documents/profileExtractor';
import { buildPlanItemForMatch } from '../planner/planner';
import type { FieldDescriptor } from '../scanner/types';
import { transformDateForField } from '../transforms/dates';
import { transformNameForConcept } from '../transforms/names';
import { resolveOptionMatch, validateValueAgainstConstraints } from '../transforms/options';
import { transformPhoneForField, transformPostalCode } from '../transforms/phones';
import { computeCgpaValue, computeConvertedPercentage } from '../transforms/scores';
import { createDemoBundle, createSyntheticPdf, createSyntheticPng } from '../vault/demoFixtures';

function makeDescriptor(overrides: Partial<FieldDescriptor>): FieldDescriptor {
  return {
    ephemeralId: 'f1',
    fingerprint: 'fp1',
    controlKind: 'text',
    inputType: 'text',
    labels: ['Test'],
    primaryLabel: 'Test',
    ariaDescribedByText: '',
    placeholder: '',
    nameAttr: '',
    autocompleteAttr: '',
    idTokens: [],
    fieldsetLegend: '',
    sectionHeading: '',
    helperText: '',
    repeatIndex: 0,
    inferredSubjectHint: 'unknown',
    options: [],
    isOccupied: false,
    constraints: { required: false },
    ...overrides,
  };
}

describe('Transformations, Validation & Document Constraints', () => {
  it('handles name merging, ambiguous splits, and refuses mononym surname fabrication', () => {
    const merged = transformNameForConcept(
      { fullName: '', firstName: 'Asha', middleName: '', lastName: 'Rao' },
      'person.fullName',
    );
    expect(merged.ok).toBe(true);
    expect(merged.value).toBe('Asha Rao');

    const split = transformNameForConcept(
      { fullName: 'Asha Rao', firstName: '', lastName: '' },
      'person.lastName',
    );
    expect(split.ok).toBe(true);
    expect(split.value).toBe('Rao');
    expect(split.needsReview).toBe(true);

    const mononym = transformNameForConcept(
      { fullName: 'Asha', firstName: '', lastName: '' },
      'person.lastName',
    );
    expect(mononym.ok).toBe(false);
    expect(mononym.error).toMatch(/never fabricate/i);
  });

  it('validates leap days and formats dates by native input vs visible DD/MM/YYYY instruction', () => {
    const nativeRes = transformDateForField('2004-02-29', makeDescriptor({ controlKind: 'date', inputType: 'date' }));
    expect(nativeRes.ok).toBe(true);
    expect(nativeRes.value).toBe('2004-02-29');

    const invalidLeap = transformDateForField('2003-02-29', makeDescriptor({ controlKind: 'date', inputType: 'date' }));
    expect(invalidLeap.ok).toBe(false);

    const textRes = transformDateForField(
      '2003-04-09',
      makeDescriptor({ controlKind: 'text', placeholder: 'DD/MM/YYYY' }),
    );
    expect(textRes.ok).toBe(true);
    expect(textRes.value).toBe('09/04/2003');
    expect(textRes.needsReview).toBe(false);
  });

  it('formats Indian phone numbers via libphonenumber-js and preserves postal code as string', () => {
    const p10 = transformPhoneForField(
      '+919876543210',
      makeDescriptor({ controlKind: 'tel', helperText: '10-digit mobile number' }),
    );
    expect(p10.ok).toBe(true);
    expect(p10.value).toBe('9876543210');

    const p91 = transformPhoneForField(
      '9876543210',
      makeDescriptor({ controlKind: 'tel', helperText: '919876543210 format' }),
    );
    expect(p91.ok).toBe(true);
    expect(p91.value).toBe('919876543210');

    const pin = transformPostalCode('011001');
    expect(pin.ok).toBe(true);
    expect(pin.value).toBe('011001');
  });

  it('refuses unconfirmed universal CGPA multipliers and computes confirmed decimal formulas accurately', () => {
    const unconfirmed = computeConvertedPercentage({
      id: 'd1',
      level: 'Undergraduate',
      institution: 'Example Institute',
      boardOrUniversity: '',
      degree: 'BTech',
      branch: 'IT',
      year: 2026,
      cgpa: '8.2',
      scale: 10,
      percentage: null,
      marksObtained: null,
      maxMarks: null,
      conversion: null,
    });
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.error).toMatch(/No confirmed institution CGPA/i);

    const confirmed = computeConvertedPercentage({
      id: 'd1',
      level: 'Undergraduate',
      institution: 'Example Institute',
      boardOrUniversity: '',
      degree: 'BTech',
      branch: 'IT',
      year: 2026,
      cgpa: '8.2',
      scale: 10,
      percentage: null,
      marksObtained: null,
      maxMarks: null,
      conversion: { a: '10', b: '-7.5', formulaLabel: '10*CGPA-7.5', confirmed: true, scale: 10 },
    });
    expect(confirmed.ok).toBe(true);
    expect(confirmed.value).toBe('74.50');
    expect(confirmed.needsReview).toBe(true);

    const inverse = computeCgpaValue({
      id: 'd2',
      level: 'Undergraduate',
      institution: 'Example Institute',
      boardOrUniversity: '',
      degree: 'BTech',
      branch: 'IT',
      year: 2026,
      cgpa: null,
      scale: 10,
      percentage: '74.50',
      marksObtained: null,
      maxMarks: null,
      conversion: { a: '10', b: '-7.5', formulaLabel: '10*CGPA-7.5', confirmed: true, scale: 10 },
    });
    expect(inverse.ok).toBe(true);
    expect(inverse.value).toBe('8.20');
  });

  it('matches select options by alias without first-option fallback and refuses silent truncation', () => {
    const match = resolveOptionMatch('Maharashtra', [
      { value: '', label: '-- Select --', normalizedLabel: '-- select --' },
      { value: 'DL', label: 'Delhi', normalizedLabel: 'delhi' },
      { value: 'MH', label: 'MH', normalizedLabel: 'mh' },
    ]);
    expect(match.ok).toBe(true);
    expect(match.value).toBe('MH');

    const miss = resolveOptionMatch('Goa', [
      { value: 'DL', label: 'Delhi', normalizedLabel: 'delhi' },
    ]);
    expect(miss.ok).toBe(false);

    const lenErr = validateValueAgainstConstraints(
      '1234567',
      makeDescriptor({ constraints: { required: false, maxLength: 6 } }),
    );
    expect(lenErr).toMatch(/never truncating silently/i);
  });

  it('enforces strict under 2 MB vs inclusive max 2 MB, detects image dims, and rejects conflicting/ambiguous file fields', async () => {
    const under2MbDesc = makeDescriptor({
      controlKind: 'file',
      primaryLabel: 'Resume / CV',
      helperText: 'PDF under 2 MB',
      constraints: { required: false, accept: 'application/pdf' },
    });
    const underConstraints = parseFileConstraints(under2MbDesc);
    expect(underConstraints.strictMax).toBe(true);
    expect(underConstraints.maxBytes).toBe(2_000_000);

    // Exact 2,000,000 bytes MUST FAIL strict "under 2 MB"
    const exact2MbPdf = createSyntheticPdf('Exact 2MB', 'Boundary test', 2_000_000);
    expect(exact2MbPdf.length).toBe(2_000_000);
    expect(isPdfBytes(exact2MbPdf)).toBe(true);

    const failExact = await prepareCompliantDocument(
      { bytes: exact2MbPdf, mime: 'application/pdf', name: 'cv.pdf' },
      underConstraints,
    );
    expect(failExact.ok).toBe(false);
    expect(failExact.error).toMatch(/strict "under 2,000,000 B"/i);

    // Small PDF under 2 MB succeeds and preserves exact bytes
    const smallPdf = createSyntheticPdf('Small CV', 'Asha Rao');
    const passSmall = await prepareCompliantDocument(
      { bytes: smallPdf, mime: 'application/pdf', name: 'cv.pdf' },
      underConstraints,
    );
    expect(passSmall.ok).toBe(true);
    expect(passSmall.outputData).toEqual(smallPdf);

    // Synthetic PNG is valid and dimensions are readable
    const png = createSyntheticPng(300, 345, 'photo');
    expect(readPngDimensions(png)).toEqual({ width: 300, height: 345 });

    // Conflicting constraints detected
    const conflictConstraints = parseFileConstraints(
      makeDescriptor({
        controlKind: 'file',
        primaryLabel: 'Photo',
        helperText: 'JPG only, 60-30 KB',
        constraints: { required: false, accept: 'application/pdf' },
      }),
    );
    expect(conflictConstraints.conflicts.length).toBeGreaterThanOrEqual(1);

    // Ambiguous document field warning
    const ambiguous = parseFileConstraints(
      makeDescriptor({
        controlKind: 'file',
        primaryLabel: 'Document Upload',
        helperText: 'Attach file',
      }),
    );
    expect(ambiguous.intent).toBe('ambiguous');
  });

  it('builds valid single-page PDF from JPEG bytes and allows explicit document mapping into ambiguous sections', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const pdfBytes = buildPdfFromJpegBytes(fakeJpeg, 400, 300);
    expect(isPdfBytes(pdfBytes)).toBe(true);
    const pdfText = new TextDecoder('latin1').decode(pdfBytes);
    expect(pdfText).toContain('/DCTDecode');
    expect(pdfText).toContain('%%EOF');

    const demo = createDemoBundle();
    const ambDesc = makeDescriptor({
      controlKind: 'file',
      primaryLabel: 'Supporting Document Upload',
      helperText: 'Attach document',
    });
    const autoBlocked = buildPlanItemForMatch(
      {
        ephemeralId: 'f1',
        descriptor: ambDesc,
        best: null,
        candidates: [],
        runnerUpMargin: 0,
        band: 'ask',
        method: 'unresolved',
        evidence: [],
        reason: 'ambiguous',
      },
      demo.profile,
    );
    expect(autoBlocked.conceptPath).toBe('');

    const manualAllowed = buildPlanItemForMatch(
      {
        ephemeralId: 'f1',
        descriptor: ambDesc,
        best: null,
        candidates: [],
        runnerUpMargin: 0,
        band: 'review',
        method: 'exact-alias',
        evidence: [],
        reason: 'User selected ID card',
      },
      demo.profile,
      'documents.id',
      true,
      'application/pdf',
    );
    expect(manualAllowed.validationError).toBeUndefined();
    expect(manualAllowed.conceptPath).toBe('documents.id');
    expect(manualAllowed.preferredOutputMime).toBe('application/pdf');
    expect(manualAllowed.approved).toBe(true);
  });

  it('extracts structured profile fields cleanly from PDF text lines and rejects non-PDF input', async () => {
    const extracted = extractProfileFieldsFromLines([
      'Asha Rao',
      'Bengaluru, Karnataka | 560001',
      'Email: asha.rao@example.test | Mobile: +91 9876543210',
      'Date of Birth: 15 Aug 2002',
      'Gender: Female',
      "Father's Name: Vijay Rao",
      "Mother's Name: Mira Rao",
      'Roll Number: 21CS1045',
      'Registration No: REG20210988',
      'B.Tech Computer Science and Engineering — CGPA: 8.75 / 10',
      'Class XII: 93.4%',
      'Class X: 95.0%',
      'LinkedIn: linkedin.com/in/asha-rao',
      'GitHub: https://github.com/asha-rao-dev',
    ]);

    expect(extracted.person.fullName).toBe('Asha Rao');
    expect(extracted.person.firstName).toBe('Asha');
    expect(extracted.person.lastName).toBe('Rao');
    expect(extracted.person.email).toBe('asha.rao@example.test');
    expect(extracted.person.phone).toBe('+91 98765 43210');
    expect(extracted.person.dob).toBe('2002-08-15');
    expect(extracted.person.gender).toBe('Female');
    expect(extracted.family.fatherName).toBe('Vijay Rao');
    expect(extracted.family.motherName).toBe('Mira Rao');
    expect(extracted.address.city).toBe('Bengaluru');
    expect(extracted.address.state).toBe('Karnataka');
    expect(extracted.address.postalCode).toBe('560001');
    expect(extracted.education.degree).toMatch(/B\.?Tech/i);
    expect(extracted.education.cgpa).toBe('8.75');
    expect(extracted.education.class12Pct).toBe('93.4');
    expect(extracted.education.class10Pct).toBe('95.0');
    expect(extracted.links.linkedin).toBe('https://linkedin.com/in/asha-rao');
    expect(extracted.links.github).toBe('https://github.com/asha-rao-dev');
    expect(extracted.customFacts).toEqual(
      expect.arrayContaining([
        { key: 'Roll Number', value: '21CS1045' },
        { key: 'Registration Number', value: 'REG20210988' },
      ]),
    );

    expect(normalizeDateStringToIso('29/02/2023')).toBeNull();
    expect(normalizeDateStringToIso('09/03/2003')).toBe('2003-03-09');
    await expect(extractTextLinesFromPdf(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/not a valid PDF/i);
  });
});
