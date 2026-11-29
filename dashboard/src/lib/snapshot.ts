/**
 * Preparing a recorded web page (an rrweb full snapshot) to be drawn at its full length, for the
 * heatmap: the whole page in one tall frame rather than one window that scrolls.
 *
 * A tall frame changes what the page's CSS means by the window's height: `min-height: 100vh` would
 * stretch to the length of the page. So window-height units are turned into the pixels they were in
 * the visitor's window before the page is built. Pure: the snapshot is copied, never changed.
 */

import type { DomEvent } from './data';

interface SerializedNode {
  type: number;
  tagName?: string;
  attributes?: Record<string, unknown>;
  childNodes?: SerializedNode[];
  textContent?: string;
  isStyle?: boolean;
  [key: string]: unknown;
}

// The lookbehind anchors a number at its first digit, so a long run of digits (which a page, or anyone
// with the public key, can upload) is read once instead of being retried from every position.
const VIEWPORT_UNITS = /(?<![\d.])(-?(?:\d+(?:\.\d+)?|\.\d+))(dvh|svh|lvh|vh|vmax|vmin)\b/g;

/** CSS with vh (and dvh, svh, lvh, vmax, vmin) written as the pixels they were in this window. */
export function fixViewportUnits(css: string, width: number, height: number): string {
  if (!css || !/v(?:h|max|min)\b/.test(css)) return css;
  return css.replace(VIEWPORT_UNITS, (_m, n: string, unit: string) => {
    const base = unit === 'vmax' ? Math.max(width, height) : unit === 'vmin' ? Math.min(width, height) : height;
    const px = (Number(n) * base) / 100;
    return `${Math.round(px * 100) / 100}px`;
  });
}

function fixNode(node: SerializedNode, width: number, height: number): SerializedNode {
  const out: SerializedNode = { ...node };
  if (node.attributes) {
    const attrs: Record<string, unknown> = { ...node.attributes };
    for (const k of ['style', '_cssText']) if (typeof attrs[k] === 'string') attrs[k] = fixViewportUnits(attrs[k] as string, width, height);
    out.attributes = attrs;
  }
  if (typeof node.textContent === 'string' && (node.isStyle || /^style$/i.test(String(node.tagName ?? ''))))
    out.textContent = fixViewportUnits(node.textContent, width, height);
  if (node.childNodes) {
    const parentIsStyle = /^style$/i.test(String(node.tagName ?? ''));
    out.childNodes = node.childNodes.map((c) =>
      parentIsStyle && c.type === 3 && typeof c.textContent === 'string'
        ? { ...c, textContent: fixViewportUnits(c.textContent, width, height) }
        : fixNode(c, width, height),
    );
  }
  return out;
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A style attribute change: a string, or rrweb's per-property object (value, [value, priority] or false). */
function fixStyleValue(style: unknown, width: number, height: number): unknown {
  if (typeof style === 'string') return fixViewportUnits(style, width, height);
  if (!obj(style)) return style;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(style)) {
    out[k] =
      typeof v === 'string'
        ? fixViewportUnits(v, width, height)
        : Array.isArray(v) && typeof v[0] === 'string'
          ? [fixViewportUnits(v[0], width, height), ...v.slice(1)]
          : v;
  }
  return out;
}

/** A change to the page (rrweb incremental event) with its window-height units fixed. */
function fixChange(data: Record<string, unknown>, width: number, height: number): Record<string, unknown> {
  const fix = (css: unknown) => (typeof css === 'string' ? fixViewportUnits(css, width, height) : css);
  const list = (v: unknown, each: (item: Record<string, unknown>) => Record<string, unknown>) =>
    Array.isArray(v) ? v.map((item) => (obj(item) ? each(item) : item)) : v;
  switch (data.source) {
    case 0: // DOM changes: added nodes, and changed attributes
      return {
        ...data,
        adds: list(data.adds, (a) => (obj(a.node) ? { ...a, node: fixNode(a.node as SerializedNode, width, height) } : a)),
        attributes: list(data.attributes, (a) =>
          obj(a.attributes)
            ? { ...a, attributes: { ...a.attributes, ...('style' in a.attributes ? { style: fixStyleValue(a.attributes.style, width, height) } : {}) } }
            : a,
        ),
      };
    case 8: // style sheet rules added
      return { ...data, adds: list(data.adds, (a) => ({ ...a, rule: fix(a.rule) })) };
    case 13: // one style property set
      return obj(data.set) ? { ...data, set: { ...data.set, value: fix(data.set.value) } } : data;
    case 15: // adopted style sheets
      return { ...data, styles: list(data.styles, (st) => ({ ...st, rules: list(st.rules, (r) => ({ ...r, rule: fix(r.rule) })) })) };
    default:
      return data;
  }
}

/**
 * The events to build a page from, ready for a tall frame: the meta event (window size), the full
 * snapshot with no scroll offset, and any changes after it, all with window-height units fixed.
 */
export function tallPageEvents(events: DomEvent[], width: number, height: number): DomEvent[] {
  return events.map((e) => {
    if (e.type === 3 && obj(e.data)) return { ...e, data: fixChange(e.data, width, height) };
    if (e.type !== 2) return e;
    const data = (e.data ?? {}) as { node?: SerializedNode; initialOffset?: unknown };
    if (!data.node) return e;
    return { ...e, data: { ...data, node: fixNode(data.node, width, height), initialOffset: { top: 0, left: 0 } } };
  });
}

/** A short name for an element on the drawn page: its label, else its own words, else its tag. */
export function elementName(el: Element): string {
  const attr = (n: string) => el.getAttribute(n)?.trim() || '';
  const words = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const name = attr('data-ut-label') || attr('aria-label') || attr('title') || attr('alt') || words;
  const tag = el.tagName.toLowerCase();
  if (!name) return tag === 'a' ? 'Link' : tag === 'button' ? 'Button' : `<${tag}>`;
  return name.length > 48 ? `${name.slice(0, 47)}…` : name;
}
