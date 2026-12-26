import { attachPreparedFileToInput } from '../../src/documents/attach';
import { DomTargetRegistry, scanDom } from '../../src/scanner/domScanner';

const registry = new DomTargetRegistry();
const initialOrigin = window.location.origin;

function isSameTopFrameOrigin(): boolean {
  return window === window.top && window.location.origin === initialOrigin;
}

function isElementStillVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden' && !(el as HTMLInputElement).disabled;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Validate sender belongs to our own extension and request matches current origin
  if (sender.id !== chrome.runtime.id) {
    sendResponse({ ok: false, error: 'Untrusted sender' });
    return;
  }
  if (!isSameTopFrameOrigin()) {
    sendResponse({ ok: false, error: 'Blocked cross-origin or iframe context' });
    return;
  }
  if (message?.expectedOrigin && message.expectedOrigin !== window.location.origin) {
    sendResponse({ ok: false, error: `Origin mismatch: expected ${message.expectedOrigin}, got ${window.location.origin}` });
    return;
  }

  if (message?.type === 'FORMSAATHI_SCAN') {
    const scanResult = scanDom(document.body, registry);
    sendResponse({
      ok: true,
      origin: window.location.origin,
      hostname: window.location.hostname,
      scanResult,
    });
    return;
  }

  if (message?.type === 'FORMSAATHI_APPLY') {
    const items = (message.items ?? []) as Array<{
      ephemeralId: string;
      fingerprint: string;
      value?: string;
      isFile?: boolean;
      filePayload?: { name: string; mime: string; bytes: number[] };
    }>;

    const results: Array<{ ephemeralId: string; ok: boolean; error?: string }> = [];

    for (const item of items) {
      const target = registry.get(item.ephemeralId);
      if (!target || !isElementStillVisible(target.element)) {
        results.push({ ephemeralId: item.ephemeralId, ok: false, error: 'Target stale or hidden at apply time' });
        continue;
      }

      // Re-scan single element fingerprint to prevent stale/swapped target writes
      const currentRes = scanDom(document.body, new DomTargetRegistry());
      const matchedCurrent = currentRes.eligible.find(
        (d) => d.fingerprint === item.fingerprint,
      );
      if (!matchedCurrent) {
        results.push({ ephemeralId: item.ephemeralId, ok: false, error: 'Field fingerprint changed since scan' });
        continue;
      }

      if (item.isFile && item.filePayload && target.element instanceof HTMLInputElement) {
        const bytes = new Uint8Array(item.filePayload.bytes);
        const outcome = attachPreparedFileToInput(target.element, {
          ok: true,
          originalName: item.filePayload.name,
          originalMime: item.filePayload.mime,
          originalBytes: bytes.length,
          outputName: item.filePayload.name,
          outputMime: item.filePayload.mime,
          outputBytes: bytes.length,
          outputData: bytes,
          converted: false,
          croppedOrPadded: false,
          notes: [],
        });
        results.push({ ephemeralId: item.ephemeralId, ok: outcome.ok, error: outcome.error });
        continue;
      }

      const el = target.element;
      if (target.controlKind === 'radio-group' && target.radioGroup) {
        const radio = target.radioGroup.find((r) => r.value === item.value);
        if (!radio) {
          results.push({ ephemeralId: item.ephemeralId, ok: false, error: 'Radio option missing' });
        } else {
          radio.checked = true;
          radio.dispatchEvent(new Event('input', { bubbles: true }));
          radio.dispatchEvent(new Event('change', { bubbles: true }));
          results.push({ ephemeralId: item.ephemeralId, ok: radio.checked });
        }
        continue;
      }

      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        const proto =
          el instanceof HTMLSelectElement
            ? HTMLSelectElement.prototype
            : el instanceof HTMLTextAreaElement
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, item.value ?? '');
        else el.value = item.value ?? '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        results.push({ ephemeralId: item.ephemeralId, ok: el.value === (item.value ?? '') });
      }
    }

    sendResponse({ ok: true, results });
  }
});
