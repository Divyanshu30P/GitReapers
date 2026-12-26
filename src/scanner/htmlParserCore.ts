import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { sanitizeText } from './safety';
import type { ImportedFormElement, ImportedFormModel, ImportedFormSection } from './types';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type TextNode = DefaultTreeAdapterTypes.TextNode;

export const HTML_IMPORT_LIMITS = {
  maxBytes: 2.5 * 1024 * 1024, // 2.5 MB
  maxDepth: 64,
  maxNodes: 25000,
};

const DANGEROUS_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'link',
  'meta',
  'base',
  'template',
  'canvas',
  'audio',
  'video',
  'img',
  'source',
  'track',
]);

function getAttr(el: Element, name: string): string | undefined {
  const found = el.attrs?.find((a) => a.name.toLowerCase() === name.toLowerCase());
  return found?.value;
}

function hasAttr(el: Element, name: string): boolean {
  return Boolean(el.attrs?.some((a) => a.name.toLowerCase() === name.toLowerCase()));
}

function isHiddenStyle(styleVal: string | undefined): boolean {
  if (!styleVal) return false;
  const low = styleVal.toLowerCase();
  return /display\s*:\s*none/.test(low) || /visibility\s*:\s*hidden/.test(low);
}

function isNodeHidden(el: Element): boolean {
  if (hasAttr(el, 'hidden')) return true;
  if (getAttr(el, 'aria-hidden') === 'true') return true;
  if (el.tagName.toLowerCase() === 'input' && (getAttr(el, 'type') ?? '').toLowerCase() === 'hidden') return true;
  if (isHiddenStyle(getAttr(el, 'style'))) return true;
  return false;
}

function extractText(node: Node): string {
  if (node.nodeName === '#text') {
    return (node as TextNode).value;
  }
  if ('childNodes' in node && Array.isArray(node.childNodes)) {
    return node.childNodes
      .filter((c) => c.nodeName === '#text' || !DANGEROUS_TAGS.has((c as Element).tagName?.toLowerCase?.() ?? ''))
      .map(extractText)
      .join(' ');
  }
  return '';
}

function extractLabelTextExcludingControls(el: Element): string {
  if (!el.childNodes) return '';
  const parts: string[] = [];
  for (const child of el.childNodes) {
    if (child.nodeName === '#text') {
      parts.push((child as TextNode).value);
    } else if ('tagName' in child) {
      const childEl = child as Element;
      const tag = childEl.tagName.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || DANGEROUS_TAGS.has(tag)) {
        continue;
      }
      parts.push(extractText(childEl));
    }
  }
  return sanitizeText(parts.join(' '), 180);
}

export function parseHtmlToSafeModel(rawHtml: string): ImportedFormModel {
  if (typeof rawHtml !== 'string') {
    throw new Error('Imported HTML must be a string.');
  }
  const byteLen = new TextEncoder().encode(rawHtml).length;
  if (byteLen > HTML_IMPORT_LIMITS.maxBytes) {
    throw new Error(`Imported HTML exceeds ${HTML_IMPORT_LIMITS.maxBytes / 1024} KB safety limit.`);
  }

  const doc = parse(rawHtml);

  const strippedCounts = {
    scripts: 0,
    hiddenInputs: 0,
    eventHandlers: 0,
    externalResources: 0,
    defaultValues: 0,
  };

  let nodeCount = 0;
  let maxDepthObserved = 0;
  let title = 'Imported HTML Form';

  const idTextMap = new Map<string, string>();
  const labelForMap = new Map<string, string[]>();

  // First pass: collect safe id->text, label[for], and count stripped dangerous nodes/attrs
  const preScan = (node: Node, depth: number) => {
    nodeCount += 1;
    if (nodeCount > HTML_IMPORT_LIMITS.maxNodes) {
      throw new Error(`Imported HTML exceeds ${HTML_IMPORT_LIMITS.maxNodes} DOM nodes limit.`);
    }
    if (depth > HTML_IMPORT_LIMITS.maxDepth) {
      throw new Error(`Imported HTML exceeds maximum nesting depth of ${HTML_IMPORT_LIMITS.maxDepth}.`);
    }
    maxDepthObserved = Math.max(maxDepthObserved, depth);

    if ('tagName' in node) {
      const el = node as Element;
      const tag = el.tagName.toLowerCase();

      for (const attr of el.attrs ?? []) {
        const nameLow = attr.name.toLowerCase();
        if (nameLow.startsWith('on')) strippedCounts.eventHandlers += 1;
        if (
          (nameLow === 'src' || nameLow === 'href' || nameLow === 'action' || nameLow === 'formaction') &&
          attr.value.trim() !== ''
        ) {
          strippedCounts.externalResources += 1;
        }
      }

      if (tag === 'script') {
        strippedCounts.scripts += 1;
        return;
      }
      if (DANGEROUS_TAGS.has(tag)) {
        return;
      }
      if (tag === 'title') {
        const t = sanitizeText(extractText(el), 120);
        if (t) title = t;
      }
      if (isNodeHidden(el)) {
        if (tag === 'input' || tag === 'select' || tag === 'textarea') {
          strippedCounts.hiddenInputs += 1;
          return;
        }
        // Count any descendant controls inside a hidden container without emitting them
        const countHiddenChildren = (n: Node) => {
          if ('tagName' in n) {
            const t = (n as Element).tagName.toLowerCase();
            if (t === 'input' || t === 'select' || t === 'textarea') {
              strippedCounts.hiddenInputs += 1;
            }
          }
          if ('childNodes' in n && Array.isArray(n.childNodes)) {
            for (const c of n.childNodes) countHiddenChildren(c);
          }
        };
        for (const c of el.childNodes ?? []) countHiddenChildren(c);
        return;
      }

      const id = getAttr(el, 'id');
      if (id) {
        const txt = sanitizeText(extractText(el), 180);
        if (txt) idTextMap.set(id, txt);
      }

      if (tag === 'label') {
        const forId = getAttr(el, 'for');
        const txt = extractLabelTextExcludingControls(el);
        if (forId && txt) {
          const list = labelForMap.get(forId) ?? [];
          list.push(txt);
          labelForMap.set(forId, list);
        }
      }
    }

    if ('childNodes' in node && Array.isArray(node.childNodes)) {
      for (const child of node.childNodes) {
        preScan(child, depth + 1);
      }
    }
  };

  preScan(doc, 0);

  const sections: ImportedFormSection[] = [];
  let currentSection: ImportedFormSection = {
    id: 'sec-0',
    heading: 'General Fields',
    legend: '',
    elements: [],
  };
  let sectionIdx = 0;
  let elementIdx = 0;

  const ensureSection = (heading: string, legend: string) => {
    if (currentSection.elements.length > 0 || (heading && heading !== currentSection.heading)) {
      if (currentSection.elements.length > 0) {
        sections.push(currentSection);
      }
      sectionIdx += 1;
      currentSection = {
        id: `sec-${sectionIdx}`,
        heading: heading || currentSection.heading || 'Form Section',
        legend,
        elements: [],
      };
    } else {
      if (heading) currentSection.heading = heading;
      if (legend) currentSection.legend = legend;
    }
  };

  const extractControls = (
    node: Node,
    ctx: { wrappingLabel: string; legend: string; parentHelper: string; questionTitle: string },
  ) => {
    if (!('tagName' in node)) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (DANGEROUS_TAGS.has(tag) || isNodeHidden(el)) {
      return;
    }

    const role = (getAttr(el, 'role') ?? '').toLowerCase();

    if (/^h[1-6]$/.test(tag) || role === 'heading') {
      const headingText = sanitizeText(extractText(el), 140);
      if (headingText) {
        ensureSection(headingText, ctx.legend);
      }
      return;
    }

    if (role === 'listitem') {
      // ARIA question card (e.g. Google Forms): capture local role="heading" text as questionTitle
      let qTitle = '';
      const findHeading = (n: Node) => {
        if (qTitle || !('tagName' in n)) return;
        const cEl = n as Element;
        const cRole = (getAttr(cEl, 'role') ?? '').toLowerCase();
        if (/^h[1-6]$/.test(cEl.tagName.toLowerCase()) || cRole === 'heading') {
          qTitle = sanitizeText(extractText(cEl), 140);
          return;
        }
        for (const c of cEl.childNodes ?? []) findHeading(c);
      };
      findHeading(el);
      if (qTitle) ensureSection(qTitle, ctx.legend);
      for (const child of el.childNodes ?? []) {
        extractControls(child, { ...ctx, questionTitle: qTitle || ctx.questionTitle });
      }
      return;
    }

    if (role === 'radiogroup') {
      const labelledByIds = (getAttr(el, 'aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
      const labelledByText = sanitizeText(
        labelledByIds.map((id) => idTextMap.get(id) ?? '').filter(Boolean).join(' '),
        160,
      );
      const groupLabel = sanitizeText(getAttr(el, 'aria-label'), 160) || labelledByText || ctx.questionTitle || ctx.legend || 'Choice group';
      const radioOptions: Array<{ value: string; label: string }> = [];
      const collectAriaRadios = (n: Node) => {
        if (!('tagName' in n)) return;
        const cEl = n as Element;
        if (isNodeHidden(cEl)) return;
        if ((getAttr(cEl, 'role') ?? '').toLowerCase() === 'radio') {
          const optLabel = sanitizeText(getAttr(cEl, 'aria-label') || extractText(cEl), 140);
          const optVal = sanitizeText(getAttr(cEl, 'data-value') || optLabel, 140);
          if (optLabel) radioOptions.push({ value: optVal, label: optLabel });
          return;
        }
        for (const c of cEl.childNodes ?? []) collectAriaRadios(c);
      };
      collectAriaRadios(el);
      if (radioOptions.length > 0) {
        elementIdx += 1;
        currentSection.elements.push({
          ephemeralId: `imp-${elementIdx}`,
          tag: 'select',
          type: 'select',
          label: groupLabel,
          name: `aria_radio_${elementIdx}`,
          autocomplete: '',
          placeholder: '',
          helperText: ctx.parentHelper,
          required: getAttr(el, 'aria-required') === 'true',
          disabled: false,
          readOnly: false,
          options: [{ value: '', label: '-- Select --' }, ...radioOptions],
        });
        return;
      }
    }

    if (role === 'listbox') {
      const labelledByIds = (getAttr(el, 'aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
      const labelledByText = sanitizeText(
        labelledByIds.map((id) => idTextMap.get(id) ?? '').filter(Boolean).join(' '),
        160,
      );
      const listLabel = sanitizeText(getAttr(el, 'aria-label'), 160) || labelledByText || ctx.questionTitle || ctx.legend || 'Dropdown choice';
      const listOptions: Array<{ value: string; label: string }> = [];
      const collectAriaOpts = (n: Node) => {
        if (!('tagName' in n)) return;
        const cEl = n as Element;
        if ((getAttr(cEl, 'role') ?? '').toLowerCase() === 'option') {
          const optLabel = sanitizeText(getAttr(cEl, 'aria-label') || extractText(cEl), 140);
          const optVal = sanitizeText(getAttr(cEl, 'data-value') ?? optLabel, 140);
          if (optLabel) listOptions.push({ value: optVal, label: optLabel });
          return;
        }
        for (const c of cEl.childNodes ?? []) collectAriaOpts(c);
      };
      collectAriaOpts(el);
      if (listOptions.length > 0) {
        elementIdx += 1;
        currentSection.elements.push({
          ephemeralId: `imp-${elementIdx}`,
          tag: 'select',
          type: 'select',
          label: listLabel,
          name: `aria_listbox_${elementIdx}`,
          autocomplete: '',
          placeholder: '',
          helperText: ctx.parentHelper,
          required: getAttr(el, 'aria-required') === 'true',
          disabled: false,
          readOnly: false,
          options: listOptions,
        });
        return;
      }
    }

    if (role === 'checkbox') {
      // Only handle standalone ARIA checkbox if no native input[type="checkbox"] inside
      let hasNative = false;
      const checkNative = (n: Node) => {
        if (!('tagName' in n)) return;
        if ((n as Element).tagName.toLowerCase() === 'input') hasNative = true;
        for (const c of (n as Element).childNodes ?? []) checkNative(c);
      };
      checkNative(el);
      if (!hasNative) {
        const cbLabel = sanitizeText(getAttr(el, 'aria-label') || extractText(el), 160) || ctx.questionTitle || 'Checkbox';
        elementIdx += 1;
        currentSection.elements.push({
          ephemeralId: `imp-${elementIdx}`,
          tag: 'input',
          type: 'checkbox',
          label: cbLabel,
          name: `aria_cb_${elementIdx}`,
          autocomplete: '',
          placeholder: '',
          helperText: ctx.parentHelper,
          required: getAttr(el, 'aria-required') === 'true',
          disabled: false,
          readOnly: false,
          options: [],
        });
        return;
      }
    }

    if (tag === 'fieldset') {
      let legendText = '';
      for (const child of el.childNodes ?? []) {
        if ('tagName' in child && (child as Element).tagName.toLowerCase() === 'legend') {
          legendText = sanitizeText(extractText(child), 140);
          break;
        }
      }
      ensureSection(legendText || currentSection.heading, legendText);
      for (const child of el.childNodes ?? []) {
        extractControls(child, { ...ctx, legend: legendText || ctx.legend });
      }
      return;
    }

    if (tag === 'label') {
      const labelTxt = extractLabelTextExcludingControls(el);
      for (const child of el.childNodes ?? []) {
        extractControls(child, { ...ctx, wrappingLabel: labelTxt || ctx.wrappingLabel });
      }
      return;
    }

    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const rawType = tag === 'input' ? (getAttr(el, 'type') ?? 'text').toLowerCase() : tag;
      if (rawType === 'submit' || rawType === 'reset' || rawType === 'button' || rawType === 'image') {
        return; // Never reconstruct submission/action buttons from untrusted HTML
      }

      if (tag === 'input' && rawType !== 'radio' && rawType !== 'checkbox' && getAttr(el, 'value')) {
        strippedCounts.defaultValues += 1;
      }
      if (tag === 'textarea' && sanitizeText(extractText(el), 10).length > 0) {
        strippedCounts.defaultValues += 1;
      }

      const elId = getAttr(el, 'id') ?? '';
      const ariaLabel = sanitizeText(getAttr(el, 'aria-label'), 160);
      const labelledByIds = (getAttr(el, 'aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
      const labelledByText = sanitizeText(
        labelledByIds.map((id) => idTextMap.get(id) ?? '').filter(Boolean).join(' '),
        160,
      );
      const describedByIds = (getAttr(el, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      const describedByText = sanitizeText(
        describedByIds.map((id) => idTextMap.get(id) ?? '').filter(Boolean).join(' '),
        200,
      );

      const forLabels = elId ? labelForMap.get(elId) ?? [] : [];
      const placeholder = sanitizeText(getAttr(el, 'placeholder'), 120);
      const nameAttr = sanitizeText(getAttr(el, 'name'), 80);

      const resolvedLabel =
        forLabels[0] ||
        ctx.wrappingLabel ||
        ariaLabel ||
        labelledByText ||
        placeholder ||
        ctx.questionTitle ||
        nameAttr ||
        `Field ${elementIdx + 1}`;

      const options: Array<{ value: string; label: string }> = [];
      if (tag === 'select') {
        const walkOptions = (n: Node) => {
          if (!('tagName' in n)) return;
          const optEl = n as Element;
          if (optEl.tagName.toLowerCase() === 'option') {
            const optLabel = sanitizeText(extractText(optEl), 120);
            const optValue = sanitizeText(getAttr(optEl, 'value') ?? optLabel, 120);
            options.push({ value: optValue, label: optLabel || optValue });
          } else {
            for (const c of optEl.childNodes ?? []) walkOptions(c);
          }
        };
        walkOptions(el);
      } else if (rawType === 'radio') {
        const val = sanitizeText(getAttr(el, 'value') ?? resolvedLabel, 100);
        options.push({ value: val, label: resolvedLabel });
      }

      const numOrUndef = (v: string | undefined): number | undefined => {
        if (!v) return undefined;
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? n : undefined;
      };

      elementIdx += 1;
      const item: ImportedFormElement = {
        ephemeralId: `imp-${elementIdx}`,
        tag,
        type: rawType,
        label: resolvedLabel,
        name: nameAttr,
        autocomplete: sanitizeText(getAttr(el, 'autocomplete'), 60),
        placeholder,
        helperText: sanitizeText([describedByText, ctx.parentHelper].filter(Boolean).join(' '), 220),
        required: hasAttr(el, 'required') || getAttr(el, 'aria-required') === 'true',
        disabled: hasAttr(el, 'disabled'),
        readOnly: hasAttr(el, 'readonly'),
        pattern: getAttr(el, 'pattern'),
        min: getAttr(el, 'min'),
        max: getAttr(el, 'max'),
        step: getAttr(el, 'step'),
        minLength: numOrUndef(getAttr(el, 'minlength')),
        maxLength: numOrUndef(getAttr(el, 'maxlength')),
        accept: getAttr(el, 'accept'),
        multiple: hasAttr(el, 'multiple'),
        options,
        radioGroupName: rawType === 'radio' ? nameAttr || `radio-group-${elementIdx}` : undefined,
      };

      currentSection.elements.push(item);
      return;
    }

    // Collect sibling helper text in field wrapper divs
    let localHelper = ctx.parentHelper;
    const childHints: string[] = [];
    for (const child of el.childNodes ?? []) {
      if ('tagName' in child) {
        const cEl = child as Element;
        const cTag = cEl.tagName.toLowerCase();
        const cls = (getAttr(cEl, 'class') ?? '').toLowerCase();
        if (cTag === 'small' || cls.includes('hint') || cls.includes('help') || cls.includes('note')) {
          const txt = sanitizeText(extractText(cEl), 180);
          if (txt) childHints.push(txt);
        }
      }
    }
    if (childHints.length > 0) {
      localHelper = sanitizeText(childHints.join(' '), 220);
    }

    for (const child of el.childNodes ?? []) {
      extractControls(child, { ...ctx, parentHelper: localHelper });
    }
  };

  for (const child of doc.childNodes ?? []) {
    extractControls(child, { wrappingLabel: '', legend: '', parentHelper: '', questionTitle: '' });
  }
  if (currentSection.elements.length > 0) {
    sections.push(currentSection);
  }

  const warnings: string[] = [
    'Local inert preview only: CSS visibility, original JavaScript logic, and server-side validation/submission cannot be reconstructed.',
  ];
  if (strippedCounts.scripts > 0 || strippedCounts.eventHandlers > 0) {
    warnings.push(
      `Stripped ${strippedCounts.scripts} script tag(s) and ${strippedCounts.eventHandlers} inline event handler(s) for safety.`,
    );
  }
  if (strippedCounts.hiddenInputs > 0) {
    warnings.push(`Discarded ${strippedCounts.hiddenInputs} hidden control(s).`);
  }
  if (strippedCounts.defaultValues > 0) {
    warnings.push(`Cleared ${strippedCounts.defaultValues} pre-filled default text value(s) from untrusted HTML.`);
  }
  if (maxDepthObserved > 32) {
    warnings.push(`Deeply nested HTML (${maxDepthObserved} levels) flattened into safe sections.`);
  }

  return {
    title,
    sections,
    warnings,
    strippedCounts,
  };
}
