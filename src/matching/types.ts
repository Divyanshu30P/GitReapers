import type { ControlKind, FieldDescriptor } from '../scanner/types';

export type ConceptSubject = 'applicant' | 'father' | 'mother' | 'guardian' | 'emergency' | 'education' | 'address' | 'document' | 'other';
export type ConceptDataType = 'text' | 'name' | 'email' | 'phone' | 'date' | 'url' | 'number' | 'percentage' | 'cgpa' | 'postalCode' | 'file' | 'boolean';

export interface ConceptEntry {
  id: string;
  path: string;
  label: string;
  description: string;
  aliases: string[];
  subject: ConceptSubject;
  dataType: ConceptDataType;
  compatibleControls: ControlKind[];
  sensitivity: 'ordinary' | 'derived' | 'document';
  addressScope?: 'current' | 'permanent' | 'any';
  educationLevel?: string;
  repeatIndexHint?: number;
}

export type MatchMethod =
  | 'learned-rule'
  | 'autocomplete'
  | 'exact-alias'
  | 'semantic-embedding'
  | 'lexical-fallback'
  | 'unresolved';

export type MatchConfidenceBand = 'high' | 'review' | 'ask';

export interface MatchCandidate {
  concept: ConceptEntry;
  score: number;
  cosineScore: number;
  tokenOverlap: number;
  contextScore: number;
  method: MatchMethod;
  reason: string;
}

export interface FieldMatchResult {
  ephemeralId: string;
  descriptor: FieldDescriptor;
  best: MatchCandidate | null;
  candidates: MatchCandidate[];
  runnerUpMargin: number;
  band: MatchConfidenceBand;
  method: MatchMethod;
  evidence: string[];
  reason: string;
  conflictWarning?: string;
}

export type ModelStatus = 'loading' | 'ready' | 'rules-only';

export interface EmbeddingBatchResponse {
  vectors: number[][];
  modelId: string;
  usedFallback: boolean;
}
