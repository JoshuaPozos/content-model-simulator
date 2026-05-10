/**
 * Tests for src/sanity/sanity-ref-mapper.js — v0.6.0 M4.
 *
 * Verifies that `{_type: 'reference', _ref}` shapes — including those
 * nested in arrays, in plain objects, and in deeply nested structures —
 * are rewritten to the Contentful Entry-link shape
 * `{ sys: { type: 'Link', linkType: 'Entry', id: <_ref> } }`. Asset
 * references (`{_type: 'image', asset: {_ref}}`) are intentionally left
 * unchanged here (M6 handles those).
 *
 * Also verifies `mapDocumentRefs` produces the cross-content-type
 * `linkTargets` table used downstream for inferring
 * `linkContentType` validations.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { mapRefsToContentful, mapDocumentRefs } from './sanity-ref-mapper.js';
import type { Document } from '../types.js';

// ── mapRefsToContentful — single-value transform ─────────────────

describe('mapRefsToContentful — single ref', () => {
  it('rewrites a top-level Sanity reference to a Contentful Entry Link', () => {
    const { value, refIds } = mapRefsToContentful({ _type: 'reference', _ref: 'doc-1' });
    assert.deepEqual(value, { sys: { type: 'Link', linkType: 'Entry', id: 'doc-1' } });
    assert.deepEqual(refIds, ['doc-1']);
  });

  it('preserves extra ref metadata by dropping it (_key, _weak, _strengthenOnPublish)', () => {
    const { value } = mapRefsToContentful({
      _type: 'reference', _ref: 'doc-1', _key: 'abc', _weak: true, _strengthenOnPublish: false,
    });
    // Resulting Link should be the canonical Contentful shape only.
    assert.deepEqual(value, { sys: { type: 'Link', linkType: 'Entry', id: 'doc-1' } });
  });

  it('rewrites refs inside arrays', () => {
    const { value, refIds } = mapRefsToContentful([
      { _type: 'reference', _ref: 't-1' },
      { _type: 'reference', _ref: 't-2' },
    ]);
    assert.deepEqual(value, [
      { sys: { type: 'Link', linkType: 'Entry', id: 't-1' } },
      { sys: { type: 'Link', linkType: 'Entry', id: 't-2' } },
    ]);
    assert.deepEqual(refIds.sort(), ['t-1', 't-2']);
  });

  it('recurses into plain objects, rewriting nested refs', () => {
    const { value, refIds } = mapRefsToContentful({
      author: { _type: 'reference', _ref: 'a-1' },
      meta: { related: { _type: 'reference', _ref: 'a-2' } },
    });
    assert.deepEqual(value, {
      author: { sys: { type: 'Link', linkType: 'Entry', id: 'a-1' } },
      meta: { related: { sys: { type: 'Link', linkType: 'Entry', id: 'a-2' } } },
    });
    assert.deepEqual(refIds.sort(), ['a-1', 'a-2']);
  });

  it('does NOT rewrite image references (M6 handles asset links separately)', () => {
    const image = { _type: 'image', asset: { _ref: 'image-abc', _type: 'reference' } };
    const { value, refIds } = mapRefsToContentful(image);
    // Image shape preserved end-to-end — inner asset ref is not classified
    // as an entry link, so it must not appear in refIds and the asset object
    // must keep its original shape.
    assert.equal((value as any)._type, 'image');
    assert.equal((value as any).asset._ref, 'image-abc');
    assert.equal((value as any).asset._type, 'reference');
    assert.deepEqual(refIds, []);
  });

  it('passes through primitives and null/undefined', () => {
    assert.equal(mapRefsToContentful('hello').value, 'hello');
    assert.equal(mapRefsToContentful(42).value, 42);
    assert.equal(mapRefsToContentful(true).value, true);
    assert.equal(mapRefsToContentful(null).value, null);
    assert.equal(mapRefsToContentful(undefined).value, undefined);
  });

  it('does not mutate the input value', () => {
    const input = { _type: 'reference', _ref: 'x' };
    const snapshot = JSON.parse(JSON.stringify(input));
    mapRefsToContentful(input);
    assert.deepEqual(input, snapshot);
  });

  it('returns an empty refIds list when no refs are present', () => {
    const { refIds } = mapRefsToContentful({ title: 'Hello', count: 3, nested: { tags: ['a', 'b'] } });
    assert.deepEqual(refIds, []);
  });
});

// ── mapDocumentRefs — cross-document linkTargets ────────────────

describe('mapDocumentRefs', () => {
  function doc(id: string, contentType: string, data: Record<string, unknown>): Document {
    return { id, contentType, data };
  }

  it('rewrites refs in every doc.data and returns a per-field linkTargets map', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { author: { _type: 'reference', _ref: 'a-1' } }),
      doc('a-1', 'author', { name: 'Alice' }),
    ];
    const { documents, linkTargets } = mapDocumentRefs(docs);

    // Post.author rewritten.
    assert.deepEqual(
      documents[0].data!.author,
      { sys: { type: 'Link', linkType: 'Entry', id: 'a-1' } },
    );
    // Author untouched (no refs).
    assert.deepEqual(documents[1].data!.name, 'Alice');

    // linkTargets resolves 'post.author' → ['author']
    assert.deepEqual([...(linkTargets.get('post.author') || [])], ['author']);
  });

  it('aggregates distinct target content types across docs', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { related: { _type: 'reference', _ref: 'a-1' } }),
      doc('p-2', 'post', { related: { _type: 'reference', _ref: 'c-1' } }),
      doc('a-1', 'author', {}),
      doc('c-1', 'category', {}),
    ];
    const { linkTargets } = mapDocumentRefs(docs);
    const targets = [...(linkTargets.get('post.related') || [])].sort();
    assert.deepEqual(targets, ['author', 'category']);
  });

  it('handles arrays of refs (tags pattern)', () => {
    const docs: Document[] = [
      doc('p-1', 'post', {
        tags: [
          { _type: 'reference', _ref: 't-1', _key: 'k1' },
          { _type: 'reference', _ref: 't-2', _key: 'k2' },
        ],
      }),
      doc('t-1', 'tag', {}),
      doc('t-2', 'tag', {}),
    ];
    const { documents, linkTargets } = mapDocumentRefs(docs);
    assert.deepEqual(
      documents[0].data!.tags,
      [
        { sys: { type: 'Link', linkType: 'Entry', id: 't-1' } },
        { sys: { type: 'Link', linkType: 'Entry', id: 't-2' } },
      ],
    );
    assert.deepEqual([...(linkTargets.get('post.tags') || [])], ['tag']);
  });

  it('omits orphan refs from linkTargets (target id not in doc set)', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { author: { _type: 'reference', _ref: 'missing' } }),
    ];
    const { documents, linkTargets } = mapDocumentRefs(docs);
    // Ref still rewritten — just no target type added.
    assert.deepEqual(
      documents[0].data!.author,
      { sys: { type: 'Link', linkType: 'Entry', id: 'missing' } },
    );
    // The fieldKey is created but the set is empty → we drop it.
    assert.equal(linkTargets.has('post.author'), false);
  });

  it('does not mutate the input documents', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { author: { _type: 'reference', _ref: 'a-1' } }),
    ];
    const snapshot = JSON.parse(JSON.stringify(docs));
    mapDocumentRefs(docs);
    assert.deepEqual(docs, snapshot);
  });
});
