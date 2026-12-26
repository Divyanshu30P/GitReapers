import { CONCEPT_SCHEMA_VERSION } from './concepts';
import type { ConceptEntry, ModelStatus } from './types';

export const EMBEDDING_MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';

class LocalEmbeddingClient {
  private worker: Worker | null = null;
  private status: ModelStatus = 'loading';
  private lastError: string | null = null;
  private seq = 0;
  private conceptVectorCache = new Map<string, number[]>();
  private statusListeners = new Set<(status: ModelStatus, error: string | null) => void>();

  getStatus(): { status: ModelStatus; error: string | null } {
    return { status: this.status, error: this.lastError };
  }

  subscribeStatus(listener: (status: ModelStatus, error: string | null) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status, this.lastError);
    return () => this.statusListeners.delete(listener);
  }

  private setStatus(status: ModelStatus, error: string | null = null) {
    this.status = status;
    this.lastError = error;
    for (const fn of this.statusListeners) {
      fn(status, error);
    }
  }

  private getBaseUrl(): string {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/`;
    }
    return '/';
  }

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') {
      this.setStatus('rules-only', 'Web Workers unavailable in this environment');
      return null;
    }
    if (!this.worker) {
      this.worker = new Worker(new URL('./embeddingWorker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return this.worker;
  }

  private callWorker(payload: { type: 'init' | 'embed'; texts?: string[] }): Promise<{ vectors?: number[][] }> {
    const worker = this.ensureWorker();
    if (!worker) {
      return Promise.reject(new Error('Web Worker unavailable'));
    }
    this.seq += 1;
    const id = `emb-${this.seq}`;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('Embedding worker timed out'));
      }, 45000);

      const onMsg = (ev: MessageEvent<{ id: string; ok: boolean; vectors?: number[][]; error?: string }>) => {
        if (ev.data.id !== id) return;
        cleanup();
        if (ev.data.ok) {
          resolve({ vectors: ev.data.vectors });
        } else {
          reject(new Error(ev.data.error ?? 'Embedding worker error'));
        }
      };

      const onErr = (err: ErrorEvent) => {
        cleanup();
        reject(new Error(err.message || 'Worker crashed'));
      };

      const cleanup = () => {
        clearTimeout(timeout);
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
      };

      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage({
        id,
        type: payload.type,
        baseUrl: this.getBaseUrl(),
        texts: payload.texts,
      });
    });
  }

  async warmup(): Promise<ModelStatus> {
    if (this.status === 'ready') return 'ready';
    if (typeof Worker === 'undefined') {
      this.setStatus('rules-only', 'Web Worker unavailable');
      return 'rules-only';
    }
    this.setStatus('loading');
    try {
      await this.callWorker({ type: 'init' });
      this.setStatus('ready');
      return 'ready';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Model unavailable';
      this.setStatus('rules-only', msg);
      return 'rules-only';
    }
  }

  async embedTexts(texts: string[]): Promise<number[][] | null> {
    if (texts.length === 0) return [];
    if (this.status === 'rules-only') return null;
    try {
      const res = await this.callWorker({ type: 'embed', texts });
      if (this.status !== 'ready') this.setStatus('ready');
      return res.vectors ?? null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Model inference unavailable';
      this.setStatus('rules-only', msg);
      return null;
    }
  }

  async ensureConceptVectors(concepts: ConceptEntry[]): Promise<Map<string, number[]> | null> {
    const missing: ConceptEntry[] = [];
    for (const c of concepts) {
      const key = `${EMBEDDING_MODEL_ID}:${CONCEPT_SCHEMA_VERSION}:${c.id}:${c.label}`;
      if (!this.conceptVectorCache.has(key)) {
        missing.push(c);
      }
    }

    if (missing.length > 0) {
      const texts = missing.map(
        (c) => `${c.label}. ${c.description}. Aliases: ${c.aliases.slice(0, 6).join(', ')}`,
      );
      const vecs = await this.embedTexts(texts);
      if (!vecs) return null;
      missing.forEach((c, idx) => {
        const key = `${EMBEDDING_MODEL_ID}:${CONCEPT_SCHEMA_VERSION}:${c.id}:${c.label}`;
        const v = vecs[idx];
        if (v) this.conceptVectorCache.set(key, v);
      });
    }

    const result = new Map<string, number[]>();
    for (const c of concepts) {
      const key = `${EMBEDDING_MODEL_ID}:${CONCEPT_SCHEMA_VERSION}:${c.id}:${c.label}`;
      const vec = this.conceptVectorCache.get(key);
      if (vec) result.set(c.id, vec);
    }
    return result;
  }
}

export const embeddingClient = new LocalEmbeddingClient();
