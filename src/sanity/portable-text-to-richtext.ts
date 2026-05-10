/**
 * Content Model Simulator — Portable Text → Contentful RichText (v0.6.0 M5)
 *
 * Converts an array of Sanity Portable Text blocks into a Contentful
 * RichText document (the structured `nodeType` tree, not HTML). The
 * result is what `contentful-import` expects for a RichText field.
 *
 * Mappings (best-effort):
 * - Block style `normal` → `paragraph`
 * - Block style `h1`..`h6` → `heading-1`..`heading-6`
 * - Block style `blockquote` → `blockquote`
 * - `listItem: 'bullet'` → `unordered-list` of `list-item` (one per block)
 * - `listItem: 'number'` → `ordered-list` of `list-item`
 * - Span marks: `strong` → `bold`, `em` → `italic`, `underline` → `underline`,
 *   `code` → `code`. Unknown marks are dropped and surfaced as warnings.
 * - markDefs of `_type: 'link'` with `href` → `hyperlink` wrapping the spans
 *
 * Limitations (deferred):
 * - Nested lists (`level > 1`) flatten to level-1 + warning. Contentful
 *   supports nested lists but the data shape is unambiguous only when the
 *   Sanity dataset itself uses `level` consistently; many don't.
 * - Custom block types (e.g., `_type: 'image'` inline blocks, custom
 *   embeds) skip with a warning rather than guessing `embedded-entry-block`
 *   — we don't have enough info to resolve the target id reliably.
 * - Annotations beyond `link` (custom mark defs) drop the annotation and
 *   keep the underlying text, with a warning.
 *
 * Zero-dependency. Pure function (no I/O, no input mutation).
 */

// ── Public types ─────────────────────────────────────────────────

import type { RichTextNode, RichTextDocument } from '../transform/rich-text.js';

export interface RichTextWarning {
  code:
    | 'unknown-block-style'
    | 'unknown-list-style'
    | 'unknown-mark'
    | 'unknown-annotation'
    | 'nested-list-flattened'
    | 'non-block-skipped';
  detail: string;
}

export interface RichTextResult {
  document: RichTextDocument;
  warnings: RichTextWarning[];
}

// ── Constants ────────────────────────────────────────────────────

const MARK_TO_RICHTEXT: Record<string, string> = {
  strong: 'bold',
  em: 'italic',
  underline: 'underline',
  code: 'code',
};

// ── Internal types for the input shape ───────────────────────────

interface PTSpan {
  _type: 'span' | string;
  _key?: string;
  text?: string;
  marks?: string[];
}

interface PTMarkDef {
  _key: string;
  _type: string;
  href?: string;
  [key: string]: unknown;
}

interface PTBlock {
  _type: string;
  _key?: string;
  style?: string;
  listItem?: 'bullet' | 'number';
  level?: number;
  children?: PTSpan[];
  markDefs?: PTMarkDef[];
}

// ── Public API ───────────────────────────────────────────────────

export function portableTextToRichText(blocks: readonly unknown[]): RichTextResult {
  const warnings: RichTextWarning[] = [];
  const content: RichTextNode[] = [];

  let i = 0;
  while (i < blocks.length) {
    const raw = blocks[i];
    if (!raw || typeof raw !== 'object') {
      i++;
      continue;
    }
    const b = raw as PTBlock;

    // Non-block nodes (custom embeds, inline images, etc.) — skip with warning.
    if (b._type !== 'block') {
      warnings.push({ code: 'non-block-skipped', detail: `Skipped Portable Text node of type "${b._type}"` });
      i++;
      continue;
    }

    if (b.listItem) {
      // Group consecutive list items with the same listItem style into one list.
      const listNodeType = listStyleToNodeType(b.listItem);
      if (!listNodeType) {
        warnings.push({ code: 'unknown-list-style', detail: `Unknown listItem style "${b.listItem}"` });
        i++;
        continue;
      }
      const items: RichTextNode[] = [];
      while (i < blocks.length) {
        const next = blocks[i] as PTBlock | null;
        if (!next || next._type !== 'block' || next.listItem !== b.listItem) break;
        if ((next.level ?? 1) > 1) {
          warnings.push({
            code: 'nested-list-flattened',
            detail: `Nested list (level ${next.level}) flattened to level 1`,
          });
        }
        items.push({
          nodeType: 'list-item',
          data: {},
          content: [
            {
              nodeType: 'paragraph',
              data: {},
              content: convertSpans(next.children || [], next.markDefs || [], warnings),
            },
          ],
        });
        i++;
      }
      content.push({ nodeType: listNodeType, data: {}, content: items });
      continue;
    }

    // Non-list block.
    content.push({
      nodeType: styleToNodeType(b.style, warnings),
      data: {},
      content: convertSpans(b.children || [], b.markDefs || [], warnings),
    });
    i++;
  }

  return {
    document: { nodeType: 'document', data: {}, content },
    warnings,
  };
}

// ── Internals ────────────────────────────────────────────────────

function styleToNodeType(style: string | undefined, warnings: RichTextWarning[]): string {
  switch (style) {
    case undefined:
    case 'normal':
      return 'paragraph';
    case 'h1': return 'heading-1';
    case 'h2': return 'heading-2';
    case 'h3': return 'heading-3';
    case 'h4': return 'heading-4';
    case 'h5': return 'heading-5';
    case 'h6': return 'heading-6';
    case 'blockquote': return 'blockquote';
    default:
      warnings.push({ code: 'unknown-block-style', detail: `Unknown block style "${style}" mapped to paragraph` });
      return 'paragraph';
  }
}

function listStyleToNodeType(listItem: string): string | null {
  if (listItem === 'bullet') return 'unordered-list';
  if (listItem === 'number') return 'ordered-list';
  return null;
}

function convertSpans(spans: PTSpan[], markDefs: PTMarkDef[], warnings: RichTextWarning[]): RichTextNode[] {
  const markDefMap = new Map(markDefs.map(d => [d._key, d]));
  const out: RichTextNode[] = [];

  for (const span of spans) {
    if (!span || span._type !== 'span') continue;

    const text = span.text || '';
    const inputMarks = span.marks || [];

    // Separate decorators (bold/italic/etc — RichText `marks`) from
    // annotations (link/custom — RichText structural wrappers).
    const decorators: Array<{ type: string }> = [];
    const annotations: PTMarkDef[] = [];
    for (const mark of inputMarks) {
      const def = markDefMap.get(mark);
      if (def) {
        annotations.push(def);
      } else if (MARK_TO_RICHTEXT[mark]) {
        decorators.push({ type: MARK_TO_RICHTEXT[mark] });
      } else {
        warnings.push({ code: 'unknown-mark', detail: `Unknown mark "${mark}" dropped (text preserved)` });
      }
    }

    let node: RichTextNode = {
      nodeType: 'text',
      value: text,
      marks: decorators,
      data: {},
    };

    // Wrap by annotation — last annotation wraps innermost.
    for (const annotation of annotations) {
      if (annotation._type === 'link' && typeof annotation.href === 'string') {
        node = {
          nodeType: 'hyperlink',
          data: { uri: annotation.href },
          content: [node],
        };
      } else {
        warnings.push({
          code: 'unknown-annotation',
          detail: `Unknown annotation "${annotation._type}" dropped (text preserved)`,
        });
      }
    }

    out.push(node);
  }

  return out;
}

/** True when an array looks like Portable Text (at least one `block` element). */
export function isPortableText(value: unknown): value is unknown[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.some(v => v && typeof v === 'object' && (v as Record<string, unknown>)._type === 'block');
}
