/**
 * Tests for src/sanity/portable-text-to-richtext.js — v0.6.0 M5.
 *
 * Verifies each Portable Text → Contentful RichText mapping rule:
 * paragraph, headings, lists (bullet/number, consecutive grouping),
 * blockquote, decorator marks (bold/italic/underline/code), hyperlink
 * annotations, unknown-mark fallback with warning, non-block skip,
 * empty input. Also verifies the result is structurally a valid
 * Contentful RichText document (root `nodeType: 'document'`).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { portableTextToRichText, isPortableText } from './portable-text-to-richtext.js';

function span(text: string, marks: string[] = []) {
  return { _type: 'span', _key: `s-${text.slice(0, 4)}`, text, marks };
}

function block(style: string | undefined, children: ReturnType<typeof span>[], extra: Record<string, unknown> = {}) {
  return { _type: 'block', _key: `b-${style}`, style, children, markDefs: [], ...extra };
}

// ── Document shape ───────────────────────────────────────────────

describe('portableTextToRichText — document shape', () => {
  it('produces a Contentful RichText document at the root', () => {
    const { document } = portableTextToRichText([block('normal', [span('Hi')])]);
    assert.equal(document.nodeType, 'document');
    assert.ok(Array.isArray(document.content));
    assert.deepEqual(document.data, {});
  });

  it('returns an empty document for an empty input', () => {
    const { document, warnings } = portableTextToRichText([]);
    assert.deepEqual(document, { nodeType: 'document', data: {}, content: [] });
    assert.deepEqual(warnings, []);
  });
});

// ── Block-level mapping ──────────────────────────────────────────

describe('portableTextToRichText — block styles', () => {
  it('maps `normal` to paragraph', () => {
    const { document } = portableTextToRichText([block('normal', [span('Hello')])]);
    assert.equal(document.content[0].nodeType, 'paragraph');
  });

  it('maps `h1`..`h6` to heading-1..heading-6', () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const { document } = portableTextToRichText([block(`h${level}`, [span(`H${level}`)])]);
      assert.equal(document.content[0].nodeType, `heading-${level}`);
    }
  });

  it('maps `blockquote` to blockquote', () => {
    const { document } = portableTextToRichText([block('blockquote', [span('Quoted')])]);
    assert.equal(document.content[0].nodeType, 'blockquote');
  });

  it('warns and falls back to paragraph for unknown block styles', () => {
    const { document, warnings } = portableTextToRichText([block('h7' as any, [span('weird')])]);
    assert.equal(document.content[0].nodeType, 'paragraph');
    assert.ok(warnings.some(w => w.code === 'unknown-block-style'));
  });
});

// ── Text + decorator marks ───────────────────────────────────────

describe('portableTextToRichText — span marks', () => {
  it('wraps text nodes with bold/italic/underline/code marks', () => {
    const { document } = portableTextToRichText([
      block('normal', [
        span('plain'),
        span('bold', ['strong']),
        span('italic', ['em']),
        span('underline', ['underline']),
        span('code', ['code']),
      ]),
    ]);
    const ps = document.content[0].content!;
    assert.deepEqual(ps[0].marks, []);
    assert.deepEqual(ps[1].marks, [{ type: 'bold' }]);
    assert.deepEqual(ps[2].marks, [{ type: 'italic' }]);
    assert.deepEqual(ps[3].marks, [{ type: 'underline' }]);
    assert.deepEqual(ps[4].marks, [{ type: 'code' }]);
  });

  it('warns and drops unknown marks while preserving text', () => {
    const { document, warnings } = portableTextToRichText([
      block('normal', [span('mystery', ['highlight-yellow'])]),
    ]);
    const textNode = document.content[0].content![0];
    assert.equal(textNode.value, 'mystery');
    assert.deepEqual(textNode.marks, []);
    assert.ok(warnings.some(w => w.code === 'unknown-mark'));
  });
});

// ── Hyperlink annotations ────────────────────────────────────────

describe('portableTextToRichText — annotations', () => {
  it('wraps a span in a hyperlink node when its mark refs a link markDef', () => {
    const { document } = portableTextToRichText([
      {
        _type: 'block', _key: 'b1', style: 'normal',
        children: [
          { _type: 'span', _key: 's1', text: 'Click ', marks: [] },
          { _type: 'span', _key: 's2', text: 'here', marks: ['link1'] },
        ],
        markDefs: [{ _key: 'link1', _type: 'link', href: 'https://example.com' }],
      },
    ]);
    const para = document.content[0];
    const [, linkNode] = para.content!;
    assert.equal(linkNode.nodeType, 'hyperlink');
    assert.deepEqual(linkNode.data, { uri: 'https://example.com' });
    assert.equal(linkNode.content?.[0].value, 'here');
  });

  it('warns and unwraps unknown annotations, keeping the text', () => {
    const { document, warnings } = portableTextToRichText([
      {
        _type: 'block', _key: 'b1', style: 'normal',
        children: [{ _type: 'span', _key: 's1', text: 'Highlighted', marks: ['custom1'] }],
        markDefs: [{ _key: 'custom1', _type: 'customAnnotation' }],
      },
    ]);
    const textNode = document.content[0].content![0];
    assert.equal(textNode.nodeType, 'text');
    assert.equal(textNode.value, 'Highlighted');
    assert.ok(warnings.some(w => w.code === 'unknown-annotation'));
  });
});

// ── Lists ────────────────────────────────────────────────────────

describe('portableTextToRichText — lists', () => {
  it('groups consecutive bullet items into one unordered-list', () => {
    const { document } = portableTextToRichText([
      block('normal', [span('A')], { listItem: 'bullet' }),
      block('normal', [span('B')], { listItem: 'bullet' }),
      block('normal', [span('C')], { listItem: 'bullet' }),
    ]);
    assert.equal(document.content.length, 1);
    const ul = document.content[0];
    assert.equal(ul.nodeType, 'unordered-list');
    assert.equal(ul.content?.length, 3);
    assert.equal(ul.content![0].nodeType, 'list-item');
    // Each list-item wraps a paragraph
    assert.equal(ul.content![0].content![0].nodeType, 'paragraph');
  });

  it('separates bullet and number lists into distinct list nodes', () => {
    const { document } = portableTextToRichText([
      block('normal', [span('A')], { listItem: 'bullet' }),
      block('normal', [span('1')], { listItem: 'number' }),
      block('normal', [span('B')], { listItem: 'bullet' }),
    ]);
    assert.equal(document.content.length, 3);
    assert.equal(document.content[0].nodeType, 'unordered-list');
    assert.equal(document.content[1].nodeType, 'ordered-list');
    assert.equal(document.content[2].nodeType, 'unordered-list');
  });

  it('warns when list items are nested (level > 1) and flattens', () => {
    const { document, warnings } = portableTextToRichText([
      block('normal', [span('A')], { listItem: 'bullet', level: 1 }),
      block('normal', [span('B')], { listItem: 'bullet', level: 2 }),
    ]);
    const ul = document.content[0];
    assert.equal(ul.content?.length, 2);
    assert.ok(warnings.some(w => w.code === 'nested-list-flattened'));
  });

  it('returns an empty paragraph (no list items) when listItem style is unknown', () => {
    const { warnings } = portableTextToRichText([
      block('normal', [span('A')], { listItem: 'roman' as any }),
    ]);
    assert.ok(warnings.some(w => w.code === 'unknown-list-style'));
  });
});

// ── Non-block / mixed input ──────────────────────────────────────

describe('portableTextToRichText — non-block items', () => {
  it('skips non-block items and warns', () => {
    const { document, warnings } = portableTextToRichText([
      block('normal', [span('Real block')]),
      { _type: 'image', asset: { _ref: 'image-abc' } },
      block('normal', [span('Another')]),
    ]);
    assert.equal(document.content.length, 2);
    assert.ok(warnings.some(w => w.code === 'non-block-skipped'));
  });

  it('skips null/undefined entries silently', () => {
    const { document, warnings } = portableTextToRichText([
      null, undefined,
      block('normal', [span('Survivor')]),
    ] as unknown[]);
    assert.equal(document.content.length, 1);
    assert.equal(warnings.length, 0);
  });
});

// ── isPortableText helper ────────────────────────────────────────

describe('isPortableText', () => {
  it('detects PT arrays', () => {
    assert.equal(isPortableText([{ _type: 'block', children: [] }]), true);
    assert.equal(isPortableText([{ _type: 'block', children: [] }, { _type: 'image' }]), true);
  });

  it('rejects non-PT arrays', () => {
    assert.equal(isPortableText([]), false);
    assert.equal(isPortableText(['plain', 'strings']), false);
    assert.equal(isPortableText([{ _type: 'image' }]), false);
    assert.equal(isPortableText('not an array'), false);
    assert.equal(isPortableText(null), false);
  });
});
