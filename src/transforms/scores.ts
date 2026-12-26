import Decimal from 'decimal.js';
import type { EducationEntry } from '../vault/schema';
import type { TransformResult } from './names';

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export function computeConvertedPercentage(entry: EducationEntry): TransformResult {
  // 1. Prefer stored official percentage
  if (entry.percentage !== null && entry.percentage !== undefined && entry.percentage.trim() !== '') {
    try {
      const dec = new Decimal(entry.percentage.trim());
      if (dec.isNegative() || dec.gt(100)) {
        return {
          ok: false,
          value: '',
          transformed: false,
          needsReview: true,
          error: `Stored percentage ${entry.percentage}% is outside 0–100 range`,
        };
      }
      return {
        ok: true,
        value: dec.toFixed(2).replace(/\.00$/, ''),
        transformed: false,
        needsReview: false,
      };
    } catch {
      return { ok: false, value: '', transformed: false, needsReview: true, error: 'Invalid stored percentage' };
    }
  }

  // 2. If official marksObtained & maxMarks are stored, derive exact % with review
  if (entry.marksObtained && entry.maxMarks) {
    try {
      const obt = new Decimal(entry.marksObtained);
      const max = new Decimal(entry.maxMarks);
      if (max.lte(0) || obt.isNegative() || obt.gt(max)) {
        return { ok: false, value: '', transformed: false, needsReview: true, error: 'Invalid marks obtained / max marks' };
      }
      const pct = obt.div(max).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      return {
        ok: true,
        value: pct.toFixed(2),
        transformed: true,
        needsReview: true,
        conversionNote: `Computed (${obt.toString()} / ${max.toString()}) × 100 = ${pct.toFixed(2)}% (confirm derived score)`,
      };
    } catch {
      // fall through
    }
  }

  // 3. Institution-specific CGPA -> Percentage formula (NEVER hardcode universal multiplier!)
  if (entry.cgpa && entry.cgpa.trim() !== '') {
    if (!entry.conversion || !entry.conversion.confirmed) {
      return {
        ok: false,
        value: '',
        transformed: false,
        needsReview: true,
        error: `No confirmed institution CGPA→% formula for ${entry.institution || entry.level}. Add formula in Profile or enter official %.`,
      };
    }
    try {
      const cgpa = new Decimal(entry.cgpa.trim());
      const scale = new Decimal(entry.scale ?? entry.conversion.scale ?? 10);
      const a = new Decimal(entry.conversion.a);
      const b = new Decimal(entry.conversion.b || '0');

      if (a.isZero()) {
        return { ok: false, value: '', transformed: false, needsReview: true, error: 'Conversion multiplier "a" cannot be zero' };
      }
      if (cgpa.isNegative() || cgpa.gt(scale)) {
        return { ok: false, value: '', transformed: false, needsReview: true, error: `CGPA ${cgpa.toString()} exceeds scale ${scale.toString()}` };
      }

      const pct = a.mul(cgpa).plus(b).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (pct.isNegative() || pct.gt(100)) {
        return {
          ok: false,
          value: '',
          transformed: false,
          needsReview: true,
          error: `Formula result ${pct.toFixed(2)}% is out of 0–100% bounds`,
        };
      }

      const bSign = b.isZero() ? '' : b.isNegative() ? ` - ${b.abs().toString()}` : ` + ${b.toString()}`;
      return {
        ok: true,
        value: pct.toFixed(2),
        transformed: true,
        needsReview: true,
        conversionNote: `Derived via confirmed formula: ${a.toString()} × ${cgpa.toString()}${bSign} = ${pct.toFixed(2)}%`,
      };
    } catch {
      return { ok: false, value: '', transformed: false, needsReview: true, error: 'Invalid CGPA conversion formula numbers' };
    }
  }

  return {
    ok: false,
    value: '',
    transformed: false,
    needsReview: true,
    error: `Percentage missing for ${entry.level}`,
  };
}

export function computeCgpaValue(entry: EducationEntry): TransformResult {
  if (entry.cgpa && entry.cgpa.trim() !== '') {
    try {
      const cgpa = new Decimal(entry.cgpa.trim());
      const scale = new Decimal(entry.scale ?? 10);
      if (cgpa.isNegative() || cgpa.gt(scale)) {
        return { ok: false, value: '', transformed: false, needsReview: true, error: `CGPA ${cgpa.toString()} exceeds scale ${scale.toString()}` };
      }
      return { ok: true, value: cgpa.toString(), transformed: false, needsReview: false };
    } catch {
      return { ok: false, value: '', transformed: false, needsReview: true, error: 'Invalid CGPA value' };
    }
  }

  // Inverse conversion if percentage & confirmed formula exist
  if (entry.percentage && entry.conversion?.confirmed) {
    try {
      const pct = new Decimal(entry.percentage.trim());
      const a = new Decimal(entry.conversion.a);
      const b = new Decimal(entry.conversion.b || '0');
      const scale = new Decimal(entry.scale ?? entry.conversion.scale ?? 10);
      if (a.isZero()) {
        return { ok: false, value: '', transformed: false, needsReview: true, error: 'Multiplier "a" cannot be zero' };
      }
      const cgpa = pct.minus(b).div(a).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (cgpa.isNegative() || cgpa.gt(scale)) {
        return { ok: false, value: '', transformed: false, needsReview: true, error: 'Inverse CGPA out of scale range' };
      }
      return {
        ok: true,
        value: cgpa.toFixed(2),
        transformed: true,
        needsReview: true,
        conversionNote: `Inverse formula: (${pct.toString()} - ${b.toString()}) / ${a.toString()} = ${cgpa.toFixed(2)}`,
      };
    } catch {
      // fall through
    }
  }

  return { ok: false, value: '', transformed: false, needsReview: true, error: `CGPA missing for ${entry.level}` };
}
