import type { FieldDescriptor } from '../scanner/types';
import type { LearnedRule } from '../vault/schema';
import { embeddingClient } from './embeddingClient';
import { canonicalizeFieldStem, computeTokenOverlap, cosineSimilarity, normalizeLabelText } from './normalize';
import { inferFieldAddressScope, isConceptCompatibleWithField, resolveDeterministicMatch } from './rules';
import type { ConceptEntry, FieldMatchResult, MatchCandidate, MatchConfidenceBand } from './types';

export interface RankOptions {
  scopeOrigin: string;
  embedFn?: (texts: string[]) => Promise<number[][] | null>;
  conceptVectors?: Map<string, number[]> | null;
}

export function buildDescriptorContextText(d: FieldDescriptor): string {
  const extra = [d.fieldsetLegend || d.sectionHeading, d.helperText].filter(Boolean).join(', ');
  return extra ? `${d.primaryLabel} — ${extra}` : d.primaryLabel;
}

function findMatchingLearnedRules(
  descriptor: FieldDescriptor,
  rules: LearnedRule[],
  scopeOrigin: string,
): LearnedRule[] {
  const normLabel = normalizeLabelText(descriptor.primaryLabel);
  const normSection = normalizeLabelText(descriptor.sectionHeading || descriptor.fieldsetLegend);

  return rules.filter((r) => {
    if (r.scopeOrigin !== scopeOrigin && r.scopeOrigin !== '*') return false;
    if (normalizeLabelText(r.normalizedLabel) !== normLabel) return false;
    if (r.controlType !== descriptor.controlKind) return false;
    if (r.repeatIndex !== descriptor.repeatIndex) return false;
    if (r.subject !== descriptor.inferredSubjectHint && r.subject !== 'unknown' && descriptor.inferredSubjectHint !== 'unknown') {
      return false;
    }
    if (r.section && normSection && normalizeLabelText(r.section) !== normSection) {
      return false;
    }
    return true;
  });
}

export async function rankFields(
  descriptors: FieldDescriptor[],
  conceptCatalog: ConceptEntry[],
  learnedRules: LearnedRule[],
  options: RankOptions,
): Promise<FieldMatchResult[]> {
  const results = new Map<string, FieldMatchResult>();
  const unresolved: FieldDescriptor[] = [];

  for (const desc of descriptors) {
    // 1. Check scoped learned rules first
    const matchedRules = findMatchingLearnedRules(desc, learnedRules, options.scopeOrigin);
    if (matchedRules.length > 1) {
      const uniquePaths = new Set(matchedRules.map((r) => r.targetPath));
      if (uniquePaths.size > 1) {
        // Conflict: force review!
        const candidates: MatchCandidate[] = matchedRules
          .map((r) => conceptCatalog.find((c) => c.path === r.targetPath))
          .filter((c): c is ConceptEntry => Boolean(c))
          .map((c) => ({
            concept: c,
            score: 0.72,
            cosineScore: 0,
            tokenOverlap: 1,
            contextScore: 1,
            method: 'learned-rule' as const,
            reason: 'Conflicting remembered rules for this context',
          }));
        results.set(desc.ephemeralId, {
          ephemeralId: desc.ephemeralId,
          descriptor: desc,
          best: candidates[0] ?? null,
          candidates,
          runnerUpMargin: 0,
          band: 'review',
          method: 'learned-rule',
          evidence: ['Multiple remembered mappings exist for this label/context'],
          reason: 'Conflicting learned mappings require confirmation',
          conflictWarning: 'Conflicting remembered rules detected',
        });
        continue;
      }
    }

    if (matchedRules.length >= 1) {
      const rule = matchedRules[0]!;
      const concept = conceptCatalog.find((c) => c.path === rule.targetPath);
      if (concept) {
        const compat = isConceptCompatibleWithField(desc, concept);
        if (compat.ok || rule.relationNote) {
          const cand: MatchCandidate = {
            concept,
            score: 0.98,
            cosineScore: 1,
            tokenOverlap: 1,
            contextScore: 1,
            method: 'learned-rule',
            reason: rule.relationNote
              ? `Remembered relationship (${rule.relationNote}) in ${options.scopeOrigin}`
              : `Remembered mapping for "${desc.primaryLabel}" in ${options.scopeOrigin}`,
          };
          results.set(desc.ephemeralId, {
            ephemeralId: desc.ephemeralId,
            descriptor: desc,
            best: cand,
            candidates: [cand],
            runnerUpMargin: 1,
            band: 'high',
            method: 'learned-rule',
            evidence: [cand.reason],
            reason: cand.reason,
          });
          continue;
        }
      }
    }

    // 2. Deterministic rules (autocomplete + unambiguous exact alias)
    const det = resolveDeterministicMatch(desc, conceptCatalog);
    if (det) {
      const addrScope = inferFieldAddressScope(desc);
      const isAmbiguousAddress = det.concept.subject === 'address' && addrScope === 'ambiguous';
      const isGuardian = det.concept.subject === 'guardian';
      const band: MatchConfidenceBand = isAmbiguousAddress || isGuardian ? 'review' : 'high';
      const cand: MatchCandidate = {
        concept: det.concept,
        score: det.score,
        cosineScore: 0,
        tokenOverlap: 1,
        contextScore: 1,
        method: det.method,
        reason: det.reason,
      };
      results.set(desc.ephemeralId, {
        ephemeralId: desc.ephemeralId,
        descriptor: desc,
        best: cand,
        candidates: [cand],
        runnerUpMargin: 0.4,
        band,
        method: det.method,
        evidence: [det.reason],
        reason: isAmbiguousAddress
          ? `${det.reason} (address type current vs permanent not explicit)`
          : det.reason,
      });
      continue;
    }

    unresolved.push(desc);
  }

  // 3. Batch ONLY unresolved labels through local embedding worker (with lexical fallback)
  let queryVectors: number[][] | null = null;
  let queryLabelOnlyVectors: number[][] | null = null;
  let conceptVectors: Map<string, number[]> | null = options.conceptVectors ?? null;

  if (unresolved.length > 0) {
    const queryTexts = unresolved.map(buildDescriptorContextText);
    const labelOnlyTexts = unresolved.map((d) => d.primaryLabel);
    if (options.embedFn) {
      queryVectors = await options.embedFn(queryTexts);
      if (queryVectors) {
        queryLabelOnlyVectors = await options.embedFn(labelOnlyTexts);
      }
    } else {
      const status = embeddingClient.getStatus().status;
      if (status !== 'rules-only') {
        conceptVectors = await embeddingClient.ensureConceptVectors(conceptCatalog);
        if (conceptVectors) {
          queryVectors = await embeddingClient.embedTexts(queryTexts);
          if (queryVectors) {
            queryLabelOnlyVectors = await embeddingClient.embedTexts(labelOnlyTexts);
          }
        }
      }
    }
  }

  const useEmbeddings = Boolean(queryVectors && conceptVectors && queryVectors.length === unresolved.length);

  unresolved.forEach((desc, idx) => {
    const qText = buildDescriptorContextText(desc);
    const qVec = useEmbeddings ? queryVectors![idx]! : null;
    const qLblVec = useEmbeddings && queryLabelOnlyVectors ? queryLabelOnlyVectors[idx]! : null;
    const scored: MatchCandidate[] = [];

    for (const concept of conceptCatalog) {
      const compat = isConceptCompatibleWithField(desc, concept);
      if (!compat.ok) continue;

      const conceptText = `${concept.label} ${concept.description} ${concept.aliases.join(' ')}`;
      const canonicalConceptText = `${canonicalizeFieldStem(concept.label)} ${concept.aliases.map(canonicalizeFieldStem).join(' ')}`;
      const tokenOverlap = Math.max(
        computeTokenOverlap(qText, conceptText),
        computeTokenOverlap(canonicalizeFieldStem(desc.primaryLabel), canonicalConceptText),
      );

      let cosineScore = 0;
      if (qVec && conceptVectors) {
        const cVec = conceptVectors.get(concept.id);
        if (cVec) {
          const ctxCos = Math.max(0, cosineSimilarity(qVec, cVec));
          const lblCos = qLblVec ? Math.max(0, cosineSimilarity(qLblVec, cVec)) : 0;
          cosineScore = Math.max(ctxCos, lblCos);
        }
      }

      // Heuristic from spec:
      // 0.70 * nonnegative cosine + 0.20 * token overlap + 0.10 * context compatibility
      // When model is unavailable (rules-only), use lexical + context fallback clearly labeled
      const score = useEmbeddings
        ? 0.7 * cosineScore + 0.2 * tokenOverlap + 0.1 * compat.contextScore
        : 0.75 * tokenOverlap + 0.25 * compat.contextScore;

      const method = useEmbeddings ? 'semantic-embedding' : 'lexical-fallback';
      const evidenceParts: string[] = [];
      if (useEmbeddings) {
        evidenceParts.push(`cosine=${cosineScore.toFixed(2)}`);
      }
      evidenceParts.push(`token=${tokenOverlap.toFixed(2)}`);
      evidenceParts.push(`ctx=${compat.contextScore.toFixed(2)}`);

      scored.push({
        concept,
        score: Number(score.toFixed(4)),
        cosineScore: Number(cosineScore.toFixed(4)),
        tokenOverlap: Number(tokenOverlap.toFixed(4)),
        contextScore: Number(compat.contextScore.toFixed(4)),
        method,
        reason: `${useEmbeddings ? 'Local semantic embedding' : 'Lexical fallback'} (${evidenceParts.join(', ')})`,
      });
    }

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0] ?? null;
    const runnerUp = scored[1] ?? null;
    const margin = best ? (runnerUp ? Number((best.score - runnerUp.score).toFixed(4)) : best.score) : 0;

    let band: MatchConfidenceBand = 'ask';
    let conflictWarning: string | undefined;

    if (best) {
      if (useEmbeddings) {
        if (best.score >= 0.85 && margin >= 0.15) {
          band = 'high';
        } else if (best.score >= 0.6) {
          band = 'review';
          if (best.score >= 0.85 && margin < 0.15) {
            conflictWarning = `Close tie with ${runnerUp?.concept.label} (margin ${margin.toFixed(2)})`;
          }
        } else {
          band = 'ask';
        }
      } else {
        // Lexical fallback never auto-promotes to high without strong exact-rule match
        band = best.score >= 0.55 ? 'review' : 'ask';
      }

      const addrScope = inferFieldAddressScope(desc);
      if (best.concept.subject === 'address' && addrScope === 'ambiguous' && band === 'high') {
        band = 'review';
        conflictWarning = 'Address scope (current vs permanent) is ambiguous';
      }
      if (best.concept.subject === 'guardian' && band === 'high') {
        band = 'review';
      }
      if (best.concept.sensitivity === 'derived' && band === 'high') {
        band = 'review';
      }
    }

    results.set(desc.ephemeralId, {
      ephemeralId: desc.ephemeralId,
      descriptor: desc,
      best: band === 'ask' && (!best || best.score < 0.35) ? null : best,
      candidates: scored.slice(0, 5),
      runnerUpMargin: margin,
      band,
      method: best ? best.method : 'unresolved',
      evidence: best ? [best.reason] : ['No compatible profile concept met minimum similarity'],
      reason: best ? best.reason : 'No confident match found — choose a fact, add one, or skip',
      conflictWarning,
    });
  });

  // Preserve original descriptor order
  return descriptors.map((d) => results.get(d.ephemeralId)!);
}
