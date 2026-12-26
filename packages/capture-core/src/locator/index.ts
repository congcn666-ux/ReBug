import type { BoundingBox, LocatorBundle } from '@rebug/protocol';

const TEST_ID_ATTRS = ['data-testid', 'data-test-id', 'data-cy', 'data-test'] as const;

const INTERACTIVE_TAGS = new Set([
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'option',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'checkbox',
  'radio',
  'switch',
  'option',
  'combobox',
  'textbox',
  'searchbox',
  'spinbutton',
  'slider',
]);

const DYNAMIC_ID_PATTERNS: RegExp[] = [
  /^:r[0-9a-z]+:$/i, // React useId()
  /^rc[_-](?:select|tabs|dialog|menu|trigger)[_-]?\d+/i, // AntD / rc-components
  /^el-id-\d+(?:-\d+)?$/i, // Element Plus
  /^mui-\d+/i, // Material UI
  /^radix-[:a-z0-9-]+$/i, // Radix UI
  /^headlessui-[a-z-]+-\d+$/i, // Headless UI
  /^ember\d+$/i,
  /^ng-\d+$/i,
  /^css-[a-z0-9]{5,}$/i, // Emotion / CSS-in-JS
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, // UUID
  /[-_][0-9a-f]{6,}$/i, // trailing hex hash
  /[-_]\d{5,}$/, // trailing long random digits
  /^\d+$/, // pure numeric ID
];

const CSS_IN_JS_CLASS_PATTERNS: RegExp[] = [
  /^css-[a-z0-9]{5,}$/i,
  /^sc-[a-zA-Z]{5,}$/,
  /^jss\d+$/,
  /^emotion-[a-z0-9]+$/i,
  /__[a-zA-Z0-9]{5,}$/,
  /_[0-9a-f]{5,}$/i,
];

const TAILWIND_UTILITY_PATTERN =
  /^(?:(?:hover|focus|focus-visible|active|disabled|group-hover|dark|sm|md|lg|xl|2xl):)*(?:flex|inline-flex|grid|inline-grid|block|inline-block|inline|hidden|relative|absolute|fixed|sticky|static|container|items-|justify-|content-|self-|place-|gap-|space-[xy]-|p[xytrbl]?-|m[xytrbl]?-|w-|h-|min-[wh]-|max-[wh]-|size-|text-|font-|leading-|tracking-|bg-|from-|via-|to-|border|rounded|shadow|ring|outline|opacity-|z-|overflow-|cursor-|select-|transition|duration-|ease-|animate-|transform|scale-|rotate-|translate-|sr-only|truncate|whitespace-|break-|col-|row-|order-|shrink|grow|basis-|aspect-|inset-|top-|right-|bottom-|left-|fill-|stroke-|divide-)/;

function cleanWhitespace(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

function escapeCssIdentifier(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/([^\w-])/g, '\\$1');
}

function getTestId(el: Element): string | undefined {
  for (const attr of TEST_ID_ATTRS) {
    const val = el.getAttribute(attr)?.trim();
    if (val) return val;
  }
  return undefined;
}

/**
 * Returns true if the given DOM `id` looks human-authored and stable across reloads.
 */
export function isStableId(id: string | null | undefined): boolean {
  if (!id) return false;
  const trimmed = id.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return false;
  return !DYNAMIC_ID_PATTERNS.some((p) => p.test(trimmed));
}

/**
 * Filters out Tailwind atomic utilities and CSS-in-JS generated hash class names.
 */
export function isMeaningfulClass(cls: string): boolean {
  if (!cls || cls.length > 48) return false;
  if (cls.includes('[') || cls.includes(']') || cls.includes(':')) return false;
  if (CSS_IN_JS_CLASS_PATTERNS.some((p) => p.test(cls))) return false;
  if (TAILWIND_UTILITY_PATTERN.test(cls)) return false;
  return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(cls);
}

/**
 * Walks up from a raw click target (e.g. an icon <span> or <svg>) to the nearest
 * semantically interactive ancestor (e.g. <button> or <a href>).
 */
export function normalizeInteractiveTarget(target: Element | null, maxDepth = 6): Element | null {
  if (!target) return null;
  let current: Element | null = target;
  let depth = 0;

  while (current && depth <= maxDepth) {
    const tag = current.tagName.toLowerCase();
    if (INTERACTIVE_TAGS.has(tag)) return current;
    if (tag === 'a' && current.hasAttribute('href')) return current;
    const role = current.getAttribute('role')?.toLowerCase();
    if (role && INTERACTIVE_ROLES.has(role)) return current;
    if (current.getAttribute('contenteditable') === 'true') return current;
    current = current.parentElement;
    depth += 1;
  }

  return target;
}

export function computeImplicitRole(el: Element): string | undefined {
  const explicit = el.getAttribute('role')?.trim().toLowerCase();
  if (explicit) return explicit;

  const tag = el.tagName.toLowerCase();
  switch (tag) {
    case 'button':
      return 'button';
    case 'a':
      return el.hasAttribute('href') ? 'link' : undefined;
    case 'textarea':
      return 'textbox';
    case 'select':
      return 'combobox';
    case 'img':
      return 'img';
    case 'nav':
      return 'navigation';
    case 'dialog':
      return 'dialog';
    case 'ul':
    case 'ol':
      return 'list';
    case 'li':
      return 'listitem';
    case 'table':
      return 'table';
    case 'tr':
      return 'row';
    case 'td':
      return 'cell';
    case 'th':
      return 'columnheader';
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return 'heading';
    case 'input': {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
      if (type === 'search') return 'searchbox';
      if (type === 'number') return 'spinbutton';
      if (type === 'range') return 'slider';
      if (type === 'hidden') return undefined;
      return 'textbox';
    }
    default:
      return undefined;
  }
}

export function findAssociatedLabel(el: Element): string | undefined {
  const doc = el.ownerDocument;
  const id = el.getAttribute('id');
  if (id && doc) {
    const labelEl = doc.querySelector(`label[for="${escapeCssIdentifier(id)}"]`);
    const text = cleanWhitespace(labelEl?.textContent);
    if (text) return text;
  }

  const enclosingLabel = el.closest('label');
  if (enclosingLabel) {
    // Clone or filter out input text to read clean label text
    const parts: string[] = [];
    for (const node of Array.from(enclosingLabel.childNodes)) {
      if (node.nodeType === 3 /* TEXT_NODE */) {
        const t = cleanWhitespace(node.textContent);
        if (t) parts.push(t);
      } else if (node.nodeType === 1 && node !== el && !(node as Element).contains(el)) {
        const t = cleanWhitespace(node.textContent);
        if (t) parts.push(t);
      }
    }
    const combined = cleanWhitespace(parts.join(' '));
    if (combined) return combined;
  }

  return undefined;
}

export function computeAccessibleName(el: Element): string | undefined {
  const ariaLabel = cleanWhitespace(el.getAttribute('aria-label'));
  if (ariaLabel) return ariaLabel;

  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (labelledBy && el.ownerDocument) {
    const texts = labelledBy
      .split(/\s+/)
      .map((refId) => cleanWhitespace(el.ownerDocument.getElementById(refId)?.textContent))
      .filter(Boolean);
    if (texts.length > 0) return texts.join(' ');
  }

  const label = findAssociatedLabel(el);
  if (label) return label;

  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset') {
      const val = cleanWhitespace(el.getAttribute('value'));
      if (val) return val;
    }
    const placeholder = cleanWhitespace(el.getAttribute('placeholder'));
    if (placeholder) return placeholder;
  }

  if (tag === 'img') {
    const alt = cleanWhitespace(el.getAttribute('alt'));
    if (alt) return alt;
  }

  const title = cleanWhitespace(el.getAttribute('title'));
  if (title) return title;

  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
    const text = cleanWhitespace(el.textContent);
    if (text && text.length <= 64) return text;
  }

  return undefined;
}

function getNthOfTypeIndex(el: Element): number {
  const parent = el.parentElement;
  if (!parent) return 1;
  let index = 1;
  for (const child of Array.from(parent.children)) {
    if (child === el) return index;
    if (child.tagName === el.tagName) index += 1;
  }
  return index;
}

function hasSameTagSiblings(el: Element): boolean {
  const parent = el.parentElement;
  if (!parent) return false;
  let count = 0;
  for (const child of Array.from(parent.children)) {
    if (child.tagName === el.tagName) count += 1;
    if (count > 1) return true;
  }
  return false;
}

/**
 * Builds a concise semantic CSS selector anchored at the nearest stable testId/id ancestor.
 */
export function buildCssSelector(el: Element): string {
  const segments: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && depth < 6) {
    const tag = current.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') {
      segments.unshift(tag);
      break;
    }

    // Anchor 1: testId attribute
    let matchedTestAttr: { attr: string; value: string } | undefined;
    for (const attr of TEST_ID_ATTRS) {
      const v = current.getAttribute(attr)?.trim();
      if (v) {
        matchedTestAttr = { attr, value: v };
        break;
      }
    }
    if (matchedTestAttr) {
      segments.unshift(`${tag}[${matchedTestAttr.attr}="${matchedTestAttr.value.replace(/"/g, '\\"')}"]`);
      break;
    }

    // Anchor 2: stable human-authored id
    const rawId = current.getAttribute('id');
    if (isStableId(rawId)) {
      segments.unshift(`#${escapeCssIdentifier(rawId!.trim())}`);
      break;
    }

    // Segment: tag + up to 2 meaningful classes + optional name/type + :nth-of-type if ambiguous
    let part = tag;
    const meaningfulClasses = Array.from(current.classList)
      .filter(isMeaningfulClass)
      .slice(0, 2);
    if (meaningfulClasses.length > 0) {
      part += meaningfulClasses.map((c) => `.${escapeCssIdentifier(c)}`).join('');
    } else if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const nameAttr = current.getAttribute('name')?.trim();
      if (nameAttr) {
        part += `[name="${nameAttr.replace(/"/g, '\\"')}"]`;
      }
    }

    if (hasSameTagSiblings(current)) {
      part += `:nth-of-type(${getNthOfTypeIndex(current)})`;
    }

    segments.unshift(part);
    current = current.parentElement;
    depth += 1;
  }

  return segments.join(' > ');
}

/**
 * Builds a deterministic structural XPath fallback.
 */
export function buildXPath(el: Element): string {
  const testId = getTestId(el);
  if (testId) {
    for (const attr of TEST_ID_ATTRS) {
      if (el.getAttribute(attr)?.trim() === testId) {
        return `//${el.tagName.toLowerCase()}[@${attr}="${testId.replace(/"/g, '\\"')}"]`;
      }
    }
  }

  const rawId = el.getAttribute('id');
  if (isStableId(rawId)) {
    return `//${el.tagName.toLowerCase()}[@id="${rawId!.trim().replace(/"/g, '\\"')}"]`;
  }

  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current.nodeType === 1) {
    const tag = current.tagName.toLowerCase();
    const index = getNthOfTypeIndex(current);
    const needIndex = hasSameTagSiblings(current);
    parts.unshift(needIndex ? `${tag}[${index}]` : tag);
    if (tag === 'html') break;
    current = current.parentElement;
  }
  return `/${parts.join('/')}`;
}

function extractBoundingBox(el: Element): BoundingBox | undefined {
  if (typeof el.getBoundingClientRect !== 'function') return undefined;
  const rect = el.getBoundingClientRect();
  if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y)) return undefined;
  if (rect.width === 0 && rect.height === 0 && rect.x === 0 && rect.y === 0) return undefined;
  return {
    x: Number(rect.x.toFixed(1)),
    y: Number(rect.y.toFixed(1)),
    width: Number(Math.max(0, rect.width).toFixed(1)),
    height: Number(Math.max(0, rect.height).toFixed(1)),
  };
}

/**
 * Extracts a multi-strategy ranked LocatorBundle from a DOM Element.
 */
export function extractLocatorBundle(rawElement: Element): LocatorBundle {
  const el = normalizeInteractiveTarget(rawElement) ?? rawElement;
  const tagName = el.tagName.toLowerCase();
  const testId = getTestId(el);
  const roleName = computeImplicitRole(el);
  const accName = computeAccessibleName(el);
  const label = findAssociatedLabel(el);
  const placeholder = cleanWhitespace(el.getAttribute('placeholder')) || undefined;

  let text: string | undefined;
  if (tagName !== 'input' && tagName !== 'textarea' && tagName !== 'select') {
    const rawText = cleanWhitespace(el.textContent);
    if (rawText && rawText.length <= 64) {
      text = rawText;
    }
  }

  const rawId = el.getAttribute('id');
  const stableId = isStableId(rawId) ? rawId!.trim() : undefined;
  const cssSelector = buildCssSelector(el);
  const xpath = buildXPath(el);
  const boundingBox = extractBoundingBox(el);

  return {
    tagName,
    ...(testId ? { testId } : {}),
    ...(roleName ? { role: accName ? { role: roleName, name: accName } : { role: roleName } } : {}),
    ...(label ? { label } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(text ? { text } : {}),
    ...(stableId ? { id: stableId } : {}),
    cssSelector,
    xpath,
    ...(boundingBox ? { boundingBox } : {}),
  };
}
