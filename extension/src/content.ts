import { attachPreparedFileToInput } from '../../src/documents/attach';
import { DomTargetRegistry, readEligibleTargetValues, scanDom } from '../../src/scanner/domScanner';
import { checkOriginEncryptedVault, readOriginEncryptedVaultEnvelope } from '../../src/vault/webVaultSync';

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

type OnMessageHandler = Parameters<typeof chrome.runtime.onMessage.addListener>[0];
const w = window as unknown as { __formsaathiMsgHandler?: OnMessageHandler };
if (w.__formsaathiMsgHandler) {
  try {
    chrome.runtime.onMessage.removeListener(w.__formsaathiMsgHandler);
  } catch {
    // Previous extension runtime was reloaded/invalidated
  }
}

const handleMessage: OnMessageHandler = (message, sender, sendResponse) => {
    try {
      // Validate sender belongs to our own extension and request matches current origin
      if (sender.id !== chrome.runtime.id) {
        sendResponse({ ok: false, error: 'Untrusted sender' });
        return false;
      }
      if (!isSameTopFrameOrigin()) {
        sendResponse({ ok: false, error: 'Blocked cross-origin or iframe context' });
        return false;
      }
      if (message?.expectedOrigin && message.expectedOrigin !== window.location.origin) {
        sendResponse({ ok: false, error: `Origin mismatch: expected ${message.expectedOrigin}, got ${window.location.origin}` });
        return false;
      }

      const scanRoot = document.body ?? document.documentElement;

      if (message?.type === 'FORMSAATHI_SCAN') {
        const scanResult = scanDom(scanRoot, registry);
        sendResponse({
          ok: true,
          origin: window.location.origin,
          hostname: window.location.hostname,
          scanResult,
        });
        return false;
      }

      if (message?.type === 'FORMSAATHI_CAPTURE_TYPED') {
        const targets = (message.targets ?? []) as Array<{ ephemeralId: string; fingerprint: string }>;
        const captured = readEligibleTargetValues(targets, registry, scanRoot);
        sendResponse({ ok: true, captured });
        return false;
      }

      if (message?.type === 'FORMSAATHI_CHECK_WEB_VAULT') {
        void checkOriginEncryptedVault()
          .then((res) => sendResponse({ ok: true, exists: res.exists, updatedAt: res.updatedAt }))
          .catch(() => sendResponse({ ok: true, exists: false }));
        return true;
      }

      if (message?.type === 'FORMSAATHI_FETCH_ENCRYPTED_BACKUP') {
        void readOriginEncryptedVaultEnvelope()
          .then((backup) => sendResponse({ ok: true, backup }))
          .catch((err) =>
            sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Could not read website vault' }),
          );
        return true;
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
        const currentRes = scanDom(scanRoot, new DomTargetRegistry());
        const currentFingerprints = new Set(currentRes.eligible.map((d) => d.fingerprint));

      for (const item of items) {
        try {
          const target = registry.get(item.ephemeralId) ?? registry.findByFingerprint(item.fingerprint);
        if (!target || !isElementStillVisible(target.element)) {
          results.push({ ephemeralId: item.ephemeralId, ok: false, error: 'Target stale or hidden at apply time' });
          continue;
        }

        if (!currentFingerprints.has(item.fingerprint)) {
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

        if (target.ariaRole === 'radiogroup' && target.ariaOptions) {
          const matchOpt = target.ariaOptions.find((o) => o.value === item.value);
          if (!matchOpt) {
            results.push({ ephemeralId: item.ephemeralId, ok: false, error: 'ARIA radio option missing' });
          } else {
            matchOpt.element.click();
            results.push({
              ephemeralId: item.ephemeralId,
              ok: matchOpt.element.getAttribute('aria-checked') === 'true',
            });
          }
          continue;
        }

        if (target.ariaRole === 'listbox' && target.ariaOptions) {
          const matchOpt = target.ariaOptions.find((o) => o.value === item.value);
          if (!matchOpt) {
            results.push({ ephemeralId: item.ephemeralId, ok: false, error: 'ARIA listbox option missing' });
          } else {
            target.element.click();
            matchOpt.element.click();
            results.push({
              ephemeralId: item.ephemeralId,
              ok: matchOpt.element.getAttribute('aria-selected') === 'true',
            });
          }
          continue;
        }

        if (target.ariaRole === 'checkbox') {
          const curChecked = target.element.getAttribute('aria-checked') === 'true';
          const wantChecked = ['true', 'yes', '1', 'on'].includes((item.value ?? '').toLowerCase());
          if (curChecked !== wantChecked) target.element.click();
          results.push({
            ephemeralId: item.ephemeralId,
            ok: target.element.getAttribute('aria-checked') === String(wantChecked),
          });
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
            el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
            results.push({ ephemeralId: item.ephemeralId, ok: el.value === (item.value ?? '') });
          }
        } catch (itemErr) {
          results.push({
            ephemeralId: item.ephemeralId,
            ok: false,
            error: itemErr instanceof Error ? itemErr.message : 'Item apply failed',
          });
        }
      }

      sendResponse({ ok: true, results });
      return false;
    }
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Content script error' });
      return false;
    }
    return false;
};
w.__formsaathiMsgHandler = handleMessage;
chrome.runtime.onMessage.addListener(handleMessage);
