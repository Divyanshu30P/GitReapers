import { detectBlockedReason, sanitizeText, tokenizeIdentifier } from './safety';
import type {
  ControlKind,
  FieldConstraints,
  FieldDescriptor,
  FieldOption,
  ScanResult,
  SubjectHint,
} from './types';

export interface DomTargetEntry {
  ephemeralId: string;
  fingerprint: string;
  controlKind: ControlKind;
  element: HTMLElement;
  radioGroup?: HTMLInputElement[];
}

export class DomTargetRegistry {
  private byId = new Map<string, DomTargetEntry>();
  private byFingerprint = new Map<string, DomTargetEntry>();
  private elementMeta = new WeakMap<HTMLElement, string>();

  clear(): void {
    this.byId.clear();
    this.byFingerprint.clear();
  }

  register(entry: DomTargetEntry): void {
    this.byId.set(entry.ephemeralId, entry);
    this.byFingerprint.set(entry.fingerprint, entry);
    this.elementMeta.set(entry.element, entry.ephemeralId);
    if (entry.radioGroup) {
      for (const radio of entry.radioGroup) {
        this.elementMeta.set(radio, entry.ephemeralId);
      }
    }
  }

  get(ephemeralId: string): DomTargetEntry | undefined {
    return this.byId.get(ephemeralId);
  }

  findByFingerprint(fingerprint: string): DomTargetEntry | undefined {
    return this.byFingerprint.get(fingerprint);
  }

  getIdForElement(el: HTMLElement): string | undefined {
    return this.elementMeta.get(el);
  }

  entries(): DomTargetEntry[] {
    return Array.from(this.byId.values());
  }
}

let ephemeralCounter = 0;
function nextEphemeralId(): string {
  ephemeralCounter += 1;
  return `fs-field-${ephemeralCounter}`;
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function isElementHidden(el: HTMLElement): string | undefined {
  if (el.hasAttribute('hidden')) return 'Element has hidden attribute';
  if (el.closest('[hidden]')) return 'Inside hidden ancestor';
  if (el.closest('[inert]')) return 'Inside inert subtree';
  if (el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"]')) {
    return 'Marked aria-hidden';
  }
  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'hidden') {
    return 'Hidden input';
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    let cur: HTMLElement | null = el;
    while (cur) {
      const style = window.getComputedStyle(cur);
      if (style.display === 'none') return 'CSS display:none';
      if (style.visibility === 'hidden' || style.visibility === 'collapse') return 'CSS visibility:hidden';
      if (style.opacity === '0') return 'CSS opacity:0';
      cur = cur.parentElement;
    }
    // Check zero-box only when browser layout engine is active (documentElement has width > 0)
    const rootRect = document.documentElement.getBoundingClientRect();
    if (rootRect.width > 0 && rootRect.height > 0) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        return 'Zero layout dimensions';
      }
    }
  }
  return undefined;
}

function resolveIdListText(rootDoc: Document | ShadowRoot, idList: string | null): string {
  if (!idList) return '';
  const parts: string[] = [];
  for (const id of idList.split(/\s+/)) {
    if (!id) continue;
    const node =
      'getElementById' in rootDoc && typeof rootDoc.getElementById === 'function'
        ? rootDoc.getElementById(id)
        : rootDoc.querySelector(`#${CSS.escape(id)}`);
    if (node) {
      const text = sanitizeText(node.textContent, 160);
      if (text) parts.push(text);
    }
  }
  return sanitizeText(parts.join(' '), 220);
}

function collectLabelsForElement(el: HTMLElement, rootNode: Document | ShadowRoot): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  const add = (text: string) => {
    const clean = sanitizeText(text, 180);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      labels.push(clean);
    }
  };

  if ('labels' in el && (el as HTMLInputElement).labels) {
    for (const lbl of Array.from((el as HTMLInputElement).labels ?? [])) {
      // Avoid including nested input placeholder/option text if label wraps a select
      const cloneText = extractLabelOwnText(lbl);
      add(cloneText || lbl.textContent || '');
    }
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel) {
    add(extractLabelOwnText(wrappingLabel) || wrappingLabel.textContent || '');
  }

  const id = el.getAttribute('id');
  if (id) {
    const forLabels = rootNode.querySelectorAll(`label[for="${CSS.escape(id)}"]`);
    for (const lbl of Array.from(forLabels)) {
      add(extractLabelOwnText(lbl as HTMLElement) || lbl.textContent || '');
    }
  }

  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) add(ariaLabel);

  const labelledBy = resolveIdListText(rootNode, el.getAttribute('aria-labelledby'));
  if (labelledBy) add(labelledBy);

  return labels;
}

function extractLabelOwnText(labelEl: HTMLElement): string {
  const parts: string[] = [];
  for (const child of Array.from(labelEl.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      parts.push(child.textContent ?? '');
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const elem = child as HTMLElement;
      const tag = elem.tagName.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') continue;
      parts.push(elem.textContent ?? '');
    }
  }
  return sanitizeText(parts.join(' '), 180);
}

function findFieldsetLegend(el: HTMLElement): string {
  const fs = el.closest('fieldset');
  if (!fs) return '';
  const legend = fs.querySelector('legend');
  return sanitizeText(legend?.textContent, 160);
}

function findNearestSectionHeading(el: HTMLElement): string {
  const section = el.closest('section, article, [role="region"], [data-section], .form-section, fieldset');
  if (section) {
    const heading = section.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"], legend');
    if (heading && !heading.contains(el)) {
      const txt = sanitizeText(heading.textContent, 160);
      if (txt) return txt;
    }
  }
  // Walk backwards across siblings/ancestors for nearest heading
  let cur: HTMLElement | null = el;
  while (cur) {
    let prev = cur.previousElementSibling;
    while (prev) {
      if (/^H[1-6]$/.test(prev.tagName) || prev.getAttribute('role') === 'heading') {
        const txt = sanitizeText(prev.textContent, 160);
        if (txt) return txt;
      }
      const nestedHeading = prev.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]');
      if (nestedHeading) {
        const txt = sanitizeText(nestedHeading.textContent, 160);
        if (txt) return txt;
      }
      prev = prev.previousElementSibling;
    }
    cur = cur.parentElement;
  }
  return '';
}

function findNeighborHelperText(el: HTMLElement): string {
  const parts: string[] = [];
  const container = el.closest('.field, .form-field, .form-group, .control-group, td, div, p') ?? el.parentElement;
  if (container) {
    const hints = container.querySelectorAll('small, .hint, .helper, .help-text, .description, [data-hint]');
    for (const h of Array.from(hints)) {
      if (h.contains(el)) continue;
      const txt = sanitizeText(h.textContent, 200);
      if (txt) parts.push(txt);
    }
  }
  if (el.nextElementSibling && ['SMALL', 'SPAN', 'P', 'DIV'].includes(el.nextElementSibling.tagName)) {
    const sib = el.nextElementSibling;
    if (!sib.querySelector('input, select, textarea')) {
      const txt = sanitizeText(sib.textContent, 180);
      if (txt && !parts.includes(txt)) parts.push(txt);
    }
  }
  return sanitizeText(parts.join(' '), 240);
}

function detectRepeatIndex(el: HTMLElement, root: ParentNode): number {
  const rowContainer = el.closest('[data-repeat-row], tr, .repeat-row, .qualification-row, .education-row, fieldset');
  if (!rowContainer || !rowContainer.parentElement) return 0;
  const tag = rowContainer.tagName;
  const siblings = Array.from(rowContainer.parentElement.children).filter(
    (c) =>
      c.tagName === tag &&
      (rowContainer.hasAttribute('data-repeat-row')
        ? c.hasAttribute('data-repeat-row')
        : rowContainer.className
          ? c.className === rowContainer.className
          : true),
  );
  if (siblings.length <= 1) return 0;
  const idx = siblings.indexOf(rowContainer);
  void root;
  return idx >= 0 ? idx : 0;
}

export function inferSubjectHint(contextText: string): SubjectHint {
  const low = contextText.toLowerCase();
  if (/\b(emergency\s*contact|in\s*case\s*of\s*emergency)\b/.test(low)) return 'emergency';
  if (/\b(father|paternal|pita|पिता)\b/.test(low)) return 'father';
  if (/\b(mother|maternal|mata|माता)\b/.test(low)) return 'mother';
  if (/\b(guardian|अभिभावक|parent\/guardian)\b/.test(low)) return 'guardian';
  if (/\b(education|qualification|academic|university|college|school|degree|cgpa|gpa|percentage|marks|10th|12th|class\s*x|class\s*xii|hsc|ssc|btech|graduation)\b/.test(low)) {
    return 'education';
  }
  if (/\b(address|street|city|state|district|pin\s*code|pincode|postal|zip|residence|correspondence|permanent)\b/.test(low)) {
    return 'address';
  }
  if (/\b(applicant|candidate|student|personal|your|self)\b/.test(low)) return 'applicant';
  return 'unknown';
}

function mapInputControlKind(el: HTMLElement): { controlKind: ControlKind; inputType: string } {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return { controlKind: 'textarea', inputType: 'textarea' };
  if (tag === 'select') return { controlKind: 'select', inputType: 'select' };
  if (tag === 'input') {
    const rawType = (el.getAttribute('type') || 'text').toLowerCase();
    switch (rawType) {
      case 'email':
        return { controlKind: 'email', inputType: 'email' };
      case 'tel':
        return { controlKind: 'tel', inputType: 'tel' };
      case 'number':
        return { controlKind: 'number', inputType: 'number' };
      case 'date':
        return { controlKind: 'date', inputType: 'date' };
      case 'url':
        return { controlKind: 'url', inputType: 'url' };
      case 'radio':
        return { controlKind: 'radio-group', inputType: 'radio' };
      case 'checkbox':
        return { controlKind: 'checkbox', inputType: 'checkbox' };
      case 'file':
        return { controlKind: 'file', inputType: 'file' };
      case 'text':
      case 'search':
        return { controlKind: 'text', inputType: rawType };
      default:
        return { controlKind: 'text', inputType: rawType };
    }
  }
  return { controlKind: 'unsupported', inputType: tag };
}

function collectControlCandidates(
  root: ParentNode,
  ignoreSelector?: string,
): Array<{ el: HTMLElement; rootNode: Document | ShadowRoot }> {
  const collected: Array<{ el: HTMLElement; rootNode: Document | ShadowRoot }> = [];
  const docRoot: Document | ShadowRoot =
    root instanceof Document ? root : root instanceof ShadowRoot ? root : (root.ownerDocument ?? document);

  const walk = (node: ParentNode, currentRoot: Document | ShadowRoot) => {
    const children = Array.from(node.children ?? []);
    for (const child of children) {
      const htmlChild = child as HTMLElement;
      if (ignoreSelector && htmlChild.matches && htmlChild.matches(ignoreSelector)) {
        continue;
      }
      const tag = htmlChild.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'select' ||
        tag === 'textarea' ||
        tag === 'iframe' ||
        htmlChild.isContentEditable ||
        htmlChild.getAttribute('contenteditable') === 'true' ||
        htmlChild.getAttribute('role') === 'combobox' ||
        htmlChild.getAttribute('role') === 'textbox'
      ) {
        collected.push({ el: htmlChild, rootNode: currentRoot });
      }
      if (htmlChild.shadowRoot) {
        walk(htmlChild.shadowRoot, htmlChild.shadowRoot);
      }
      walk(htmlChild, currentRoot);
    }
  };

  walk(root, docRoot);
  return collected;
}

export function scanDom(
  root: ParentNode,
  registry: DomTargetRegistry,
  options?: { ignoreSelector?: string },
): ScanResult {
  registry.clear();
  const eligible: FieldDescriptor[] = [];
  const blocked: FieldDescriptor[] = [];
  const unsupported: FieldDescriptor[] = [];
  const skipped: FieldDescriptor[] = [];
  const warnings: string[] = [];

  const rawControls = collectControlCandidates(root, options?.ignoreSelector);
  const processedRadios = new Set<HTMLInputElement>();

  for (const { el, rootNode } of rawControls) {
    const tag = el.tagName.toLowerCase();

    if (tag === 'iframe') {
      const frame = el as HTMLIFrameElement;
      let accessible = false;
      try {
        accessible = Boolean(frame.contentDocument);
      } catch {
        accessible = false;
      }
      if (!accessible) {
        const eid = nextEphemeralId();
        unsupported.push({
          ephemeralId: eid,
          fingerprint: stableHash(`iframe:${frame.title || frame.name || eid}`),
          controlKind: 'unsupported',
          inputType: 'iframe',
          labels: [sanitizeText(frame.title || frame.getAttribute('aria-label') || 'Embedded frame', 120)],
          primaryLabel: sanitizeText(frame.title || frame.getAttribute('aria-label') || 'Embedded frame', 120),
          ariaDescribedByText: '',
          placeholder: '',
          nameAttr: sanitizeText(frame.name, 80),
          autocompleteAttr: '',
          idTokens: tokenizeIdentifier(frame.id),
          fieldsetLegend: '',
          sectionHeading: findNearestSectionHeading(frame),
          helperText: '',
          repeatIndex: 0,
          inferredSubjectHint: 'unknown',
          options: [],
          isOccupied: false,
          constraints: { required: false },
          unsupportedReason: 'Inaccessible or cross-origin iframe requires manual completion',
        });
      }
      continue;
    }

    // Custom non-native widget
    if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') {
      const hiddenReason = isElementHidden(el);
      if (hiddenReason) continue;
      const labels = collectLabelsForElement(el, rootNode);
      const eid = nextEphemeralId();
      unsupported.push({
        ephemeralId: eid,
        fingerprint: stableHash(`custom:${labels.join('|')}:${el.getAttribute('role') ?? 'contenteditable'}`),
        controlKind: 'unsupported',
        inputType: el.getAttribute('role') ?? 'contenteditable',
        labels,
        primaryLabel: labels[0] ?? 'Custom widget',
        ariaDescribedByText: resolveIdListText(rootNode, el.getAttribute('aria-describedby')),
        placeholder: '',
        nameAttr: '',
        autocompleteAttr: '',
        idTokens: tokenizeIdentifier(el.id),
        fieldsetLegend: findFieldsetLegend(el),
        sectionHeading: findNearestSectionHeading(el),
        helperText: findNeighborHelperText(el),
        repeatIndex: detectRepeatIndex(el, root),
        inferredSubjectHint: inferSubjectHint(labels.join(' ')),
        options: [],
        isOccupied: sanitizeText(el.textContent, 10).length > 0,
        constraints: { required: el.getAttribute('aria-required') === 'true' },
        unsupportedReason: 'Unsupported custom widget; fill manually',
      });
      continue;
    }

    // Handle radio grouping (one logical target per radio group)
    if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'radio') {
      if (processedRadios.has(el)) continue;
      const groupName = el.name;
      const groupScope = el.form ?? root;
      const groupRadios = groupName
        ? (Array.from(groupScope.querySelectorAll(`input[type="radio"][name="${CSS.escape(groupName)}"]`)) as HTMLInputElement[])
        : [el];
      for (const r of groupRadios) processedRadios.add(r);

      const visibleRadios = groupRadios.filter((r) => !isElementHidden(r) && !r.disabled);
      const fieldsetLegend = findFieldsetLegend(el);
      const sectionHeading = findNearestSectionHeading(el);
      const helperText = findNeighborHelperText(el);
      const ariaDescribedByText = resolveIdListText(rootNode, el.getAttribute('aria-describedby'));

      const groupOptions: FieldOption[] = visibleRadios.map((r) => {
        const lbl = collectLabelsForElement(r, rootNode)[0] || r.value || 'Option';
        return {
          value: sanitizeText(r.value, 120),
          label: lbl,
          normalizedLabel: lbl.toLowerCase().trim(),
        };
      });

      const primaryLabel = fieldsetLegend || sanitizeText(el.getAttribute('aria-label'), 120) || sanitizeText(groupName, 80) || 'Choice group';
      const eid = nextEphemeralId();
      const repeatIndex = detectRepeatIndex(el, root);
      const contextJoined = [primaryLabel, sectionHeading, fieldsetLegend, helperText].join(' ');

      const descriptor: FieldDescriptor = {
        ephemeralId: eid,
        fingerprint: stableHash(`radio:${sectionHeading}:${fieldsetLegend}:${primaryLabel}:${repeatIndex}`),
        controlKind: 'radio-group',
        inputType: 'radio',
        labels: [primaryLabel],
        primaryLabel,
        ariaDescribedByText,
        placeholder: '',
        nameAttr: sanitizeText(groupName, 80),
        autocompleteAttr: '',
        idTokens: tokenizeIdentifier(el.id),
        fieldsetLegend,
        sectionHeading,
        helperText,
        repeatIndex,
        inferredSubjectHint: inferSubjectHint(contextJoined),
        options: groupOptions,
        isOccupied: groupRadios.some((r) => r.checked),
        constraints: {
          required: groupRadios.some((r) => r.required),
        },
      };

      if (visibleRadios.length === 0) {
        descriptor.skippedReason = 'All options hidden or disabled';
        skipped.push(descriptor);
        continue;
      }

      const blockedReason = detectBlockedReason(descriptor);
      if (blockedReason) {
        descriptor.blockedReason = blockedReason;
        blocked.push(descriptor);
        continue;
      }

      registry.register({
        ephemeralId: eid,
        fingerprint: descriptor.fingerprint,
        controlKind: 'radio-group',
        element: visibleRadios[0]!,
        radioGroup: visibleRadios,
      });
      eligible.push(descriptor);
      continue;
    }

    const { controlKind, inputType } = mapInputControlKind(el);
    const labels = collectLabelsForElement(el, rootNode);
    const fieldsetLegend = findFieldsetLegend(el);
    const sectionHeading = findNearestSectionHeading(el);
    const helperText = findNeighborHelperText(el);
    const ariaDescribedByText = resolveIdListText(rootNode, el.getAttribute('aria-describedby'));
    const placeholder = sanitizeText(el.getAttribute('placeholder'), 140);
    const nameAttr = sanitizeText(el.getAttribute('name'), 100);
    const autocompleteAttr = sanitizeText(el.getAttribute('autocomplete'), 80);
    const idTokens = tokenizeIdentifier(el.getAttribute('id'));
    const repeatIndex = detectRepeatIndex(el, root);

    const primaryLabel =
      labels[0] ||
      placeholder ||
      (idTokens.length > 0 ? idTokens.join(' ') : '') ||
      sanitizeText(nameAttr.replace(/[_\-]+/g, ' '), 100) ||
      'Unlabeled field';

    const constraints: FieldConstraints = {
      required: (el as HTMLInputElement).required === true || el.getAttribute('aria-required') === 'true',
      pattern: el.getAttribute('pattern') ?? undefined,
      min: el.getAttribute('min') ?? undefined,
      max: el.getAttribute('max') ?? undefined,
      step: el.getAttribute('step') ?? undefined,
      minLength: el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? (el.minLength > 0 ? el.minLength : undefined) : undefined,
      maxLength: el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? (el.maxLength > 0 ? el.maxLength : undefined) : undefined,
      accept: el instanceof HTMLInputElement ? el.accept || undefined : undefined,
      multiple: el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.multiple : undefined,
    };

    const selectOptions: FieldOption[] =
      el instanceof HTMLSelectElement
        ? Array.from(el.options).map((opt) => {
            const label = sanitizeText(opt.textContent, 140);
            return {
              value: sanitizeText(opt.value, 140),
              label,
              normalizedLabel: label.toLowerCase(),
            };
          })
        : [];

    let isOccupied = false;
    if (el instanceof HTMLInputElement) {
      if (el.type.toLowerCase() === 'checkbox') {
        isOccupied = el.checked;
      } else if (el.type.toLowerCase() === 'file') {
        isOccupied = Boolean(el.files && el.files.length > 0);
      } else {
        isOccupied = el.value.trim().length > 0;
      }
    } else if (el instanceof HTMLTextAreaElement) {
      isOccupied = el.value.trim().length > 0;
    } else if (el instanceof HTMLSelectElement) {
      const selectedOpt = el.options[el.selectedIndex];
      isOccupied = Boolean(el.value.trim().length > 0 && selectedOpt && !/^(select|choose|--)/i.test(selectedOpt.textContent?.trim() ?? ''));
    }

    const contextJoined = [primaryLabel, ...labels, fieldsetLegend, sectionHeading, helperText].join(' ');
    const eid = nextEphemeralId();
    const descriptor: FieldDescriptor = {
      ephemeralId: eid,
      fingerprint: stableHash(`${controlKind}:${sectionHeading}:${fieldsetLegend}:${primaryLabel}:${repeatIndex}`),
      controlKind,
      inputType,
      labels,
      primaryLabel,
      ariaDescribedByText,
      placeholder,
      nameAttr,
      autocompleteAttr,
      idTokens,
      fieldsetLegend,
      sectionHeading,
      helperText,
      repeatIndex,
      inferredSubjectHint: inferSubjectHint(contextJoined),
      options: selectOptions,
      isOccupied,
      constraints,
    };

    const blockedReason = detectBlockedReason(descriptor);
    if (blockedReason) {
      descriptor.blockedReason = blockedReason;
      blocked.push(descriptor);
      continue;
    }

    const hiddenReason = isElementHidden(el);
    if (hiddenReason) {
      descriptor.skippedReason = hiddenReason;
      skipped.push(descriptor);
      continue;
    }

    if ((el as HTMLInputElement).disabled) {
      descriptor.skippedReason = 'Control is disabled';
      skipped.push(descriptor);
      continue;
    }

    if ((el as HTMLInputElement).readOnly) {
      descriptor.skippedReason = 'Control is read-only';
      skipped.push(descriptor);
      continue;
    }

    registry.register({
      ephemeralId: eid,
      fingerprint: descriptor.fingerprint,
      controlKind,
      element: el,
    });
    eligible.push(descriptor);
  }

  return {
    eligible,
    blocked,
    unsupported,
    skipped,
    scannedAt: Date.now(),
    warnings,
  };
}
