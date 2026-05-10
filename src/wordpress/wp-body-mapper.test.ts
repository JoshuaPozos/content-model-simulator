/**
 * Tests for src/wordpress/wp-body-mapper.js — v0.6.1 commit 5.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { mapWordpressBodies } from './wp-body-mapper.js';
import type { Document } from '../types.js';

function doc(id: string, data: Record<string, unknown>): Document {
  return { id, contentType: 'post', data };
}

// ── Body conversion ──────────────────────────────────────────────

describe('mapWordpressBodies — body field conversion', () => {
  it('converts a paragraph + heading body to a Contentful RichText document', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { body: '<p>Welcome.</p><h2>Getting Started</h2>' }),
    ]);
    const body = out.data!.body as any;
    assert.equal(body.nodeType, 'document');
    assert.equal(body.content.length, 2);
    assert.equal(body.content[0].nodeType, 'paragraph');
    assert.equal(body.content[1].nodeType, 'heading-2');
  });

  it('converts marks (bold/italic/code) inside a paragraph', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { body: '<p><strong>bold</strong> <em>italic</em> <code>code</code></p>' }),
    ]);
    const para = (out.data!.body as any).content[0];
    const marks = para.content.map((n: any) => n.marks?.map((m: any) => m.type).join(',') || '').filter(Boolean);
    assert.ok(marks.includes('bold'));
    assert.ok(marks.includes('italic'));
    assert.ok(marks.includes('code'));
  });

  it('converts unordered + ordered lists', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { body: '<ul><li>A</li><li>B</li></ul><ol><li>1</li></ol>' }),
    ]);
    const body = out.data!.body as any;
    assert.equal(body.content[0].nodeType, 'unordered-list');
    assert.equal(body.content[1].nodeType, 'ordered-list');
  });

  it('handles plain-text bodies (wraps as one paragraph)', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { body: 'Just plain text.' }),
    ]);
    const body = out.data!.body as any;
    assert.equal(body.nodeType, 'document');
    assert.equal(body.content[0].nodeType, 'paragraph');
    assert.equal(body.content[0].content[0].value, 'Just plain text.');
  });

  it('drops an empty body field (keeps inference flexible)', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { title: 'T', body: '' }),
    ]);
    assert.equal((out.data as Record<string, unknown>).body, undefined);
    assert.equal((out.data as Record<string, unknown>).title, 'T');
  });

  it('drops a whitespace-only body', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { body: '   \n   ' }),
    ]);
    assert.equal((out.data as Record<string, unknown>).body, undefined);
  });
});

// ── Excerpt conversion ───────────────────────────────────────────

describe('mapWordpressBodies — excerpt field', () => {
  it('converts excerpt the same way as body', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { excerpt: '<p>A short summary.</p>' }),
    ]);
    const excerpt = out.data!.excerpt as any;
    assert.equal(excerpt.nodeType, 'document');
    assert.equal(excerpt.content[0].nodeType, 'paragraph');
  });

  it('drops an empty excerpt', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { title: 'T', excerpt: '' }),
    ]);
    assert.equal((out.data as Record<string, unknown>).excerpt, undefined);
  });
});

// ── Pass-through + invariants ────────────────────────────────────

describe('mapWordpressBodies — invariants', () => {
  it('passes non-HTML fields through unchanged', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', {
        title: 'Hello',
        slug: 'hello',
        publishDate: '2024-01-01T12:00:00Z',
        body: '<p>Body</p>',
      }),
    ]);
    assert.equal(out.data!.title, 'Hello');
    assert.equal(out.data!.slug, 'hello');
    assert.equal(out.data!.publishDate, '2024-01-01T12:00:00Z');
    assert.equal((out.data!.body as any).nodeType, 'document');
  });

  it('does not touch documents that have no body/excerpt fields', () => {
    const input: Document[] = [
      doc('wp_author_jdoe', { login: 'jdoe' }),
    ];
    input[0].contentType = 'author';
    const [out] = mapWordpressBodies(input);
    assert.equal(out, input[0], 'should return the same reference when nothing changed');
  });

  it('does not mutate the input documents', () => {
    const docs: Document[] = [doc('wp_42', { body: '<p>X</p>' })];
    const snapshot = JSON.parse(JSON.stringify(docs));
    mapWordpressBodies(docs);
    assert.deepEqual(docs, snapshot);
  });

  it('does not touch fields named body/excerpt on non-string values', () => {
    const [out] = mapWordpressBodies([
      doc('wp_42', { body: { nodeType: 'document', data: {}, content: [] } }),
    ]);
    // The pre-shaped RichText document should pass through untouched.
    assert.equal((out.data!.body as any).nodeType, 'document');
  });
});
