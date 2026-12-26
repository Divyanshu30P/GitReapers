export interface DomObserverController {
  disconnect: () => void;
  setSuppressMutations: (suppress: boolean) => void;
}

/**
 * Debounced (~250ms) MutationObserver that ignores assistant UI (`[data-formsaathi-ui]`)
 * and FormSaathi's own write batches (`suppressMutations`), triggering rescan only when
 * form structure or visibility changes.
 */
export function observeFormMutations(
  root: HTMLElement,
  onRelevantChange: () => void,
  debounceMs: number = 250,
): DomObserverController {
  let suppress = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const isInsideAssistantUi = (node: Node | null): boolean => {
    if (!node) return false;
    const el = node instanceof HTMLElement ? node : node.parentElement;
    return Boolean(el?.closest('[data-formsaathi-ui]'));
  };

  const hasControlImpact = (mutation: MutationRecord): boolean => {
    if (isInsideAssistantUi(mutation.target)) return false;
    if (mutation.type === 'attributes') {
      const attr = mutation.attributeName ?? '';
      return ['hidden', 'disabled', 'readonly', 'style', 'class', 'aria-hidden', 'inert'].includes(attr);
    }
    if (mutation.type === 'childList') {
      for (const n of [...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)]) {
        if (isInsideAssistantUi(n)) continue;
        if (n instanceof HTMLElement) {
          if (
            ['INPUT', 'SELECT', 'TEXTAREA', 'FIELDSET', 'LABEL', 'DIV', 'SECTION'].includes(n.tagName) ||
            n.querySelector('input, select, textarea')
          ) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const observer = new MutationObserver((mutations) => {
    if (suppress) return;
    if (!mutations.some(hasControlImpact)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!suppress) onRelevantChange();
    }, debounceMs);
  });

  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden', 'disabled', 'readonly', 'style', 'class', 'aria-hidden', 'inert'],
  });

  return {
    disconnect: () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    },
    setSuppressMutations: (val: boolean) => {
      suppress = val;
    },
  };
}
