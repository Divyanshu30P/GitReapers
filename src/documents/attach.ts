import type { PreparedDocumentResult } from './processor';

export interface AttachmentOutcome {
  ok: boolean;
  retainedName?: string;
  retainedBytes?: number;
  error?: string;
  fallbackDownloadRecommended?: boolean;
}

export function attachPreparedFileToInput(
  inputEl: HTMLInputElement,
  prepared: PreparedDocumentResult,
): AttachmentOutcome {
  if (!prepared.ok || !prepared.outputData) {
    return { ok: false, error: prepared.error ?? 'Prepared document bytes unavailable' };
  }
  if (typeof DataTransfer === 'undefined' || typeof File === 'undefined') {
    return { ok: false, error: 'Browser DataTransfer API unavailable', fallbackDownloadRecommended: true };
  }

  try {
    const file = new File([new Uint8Array(prepared.outputData)], prepared.outputName, {
      type: prepared.outputMime,
      lastModified: Date.now(),
    });
    const dt = new DataTransfer();
    dt.items.add(file);

    const filesDescriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
    if (filesDescriptor?.set) {
      filesDescriptor.set.call(inputEl, dt.files);
    } else {
      inputEl.files = dt.files;
    }

    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));

    const attached = inputEl.files?.[0];
    if (!attached || attached.size !== prepared.outputBytes) {
      return {
        ok: false,
        error: 'Target page rejected programmatic file assignment; download prepared copy and attach manually.',
        fallbackDownloadRecommended: true,
      };
    }

    return {
      ok: true,
      retainedName: attached.name,
      retainedBytes: attached.size,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'File attachment blocked',
      fallbackDownloadRecommended: true,
    };
  }
}
