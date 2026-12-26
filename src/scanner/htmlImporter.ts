import { parseHtmlToSafeModel } from './htmlParserCore';
import type { ImportedFormModel } from './types';

let workerInstance: Worker | null = null;
let reqSeq = 0;

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./htmlImportWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return workerInstance;
}

export async function importHtmlSafely(rawHtml: string): Promise<ImportedFormModel> {
  const worker = getWorker();
  if (!worker) {
    return parseHtmlToSafeModel(rawHtml);
  }

  reqSeq += 1;
  const id = `parse-${reqSeq}`;

  return new Promise<ImportedFormModel>((resolve, reject) => {
    const handleMessage = (
      ev: MessageEvent<{ id: string; ok: boolean; model?: ImportedFormModel; error?: string }>,
    ) => {
      if (ev.data.id !== id) return;
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      if (ev.data.ok && ev.data.model) {
        resolve(ev.data.model);
      } else {
        reject(new Error(ev.data.error ?? 'HTML import failed'));
      }
    };

    const handleError = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      // Graceful fallback if worker fails in constrained environment
      try {
        resolve(parseHtmlToSafeModel(rawHtml));
      } catch (err) {
        reject(err);
      }
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({ id, html: rawHtml });
  });
}
