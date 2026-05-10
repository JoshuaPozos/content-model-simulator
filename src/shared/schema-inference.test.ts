/**
 * Tests for src/shared/schema-inference.js — v0.6.0 M2 (originally Sanity-only;
 * promoted to shared/ in v0.6.1 so WordPress and future source adapters can
 * reuse it. The detection logic is intentionally generic — it recognizes
 * both Sanity-shaped (`_type: 'reference'`, `_type: 'image'`) and
 * Contentful-shaped (`{sys: {type: 'Link', linkType: 'Entry'/'Asset'}}`)
 * values without caring which source produced them).
 *
 * Field-type inference is what differentiates a useful pull from a
 * placeholder. These tests cover the per-shape mapping (string sizes,
 * numbers, booleans, dates, refs, images, arrays of each), the
 * dominant-shape selection under disagreement (with warning), the
 * presence-based `required` flag, and the few "no perfect mapping"
 * fallbacks (mixed arrays, unknown shapes).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { inferSchemas } from './schema-inference.js';
import type { DocumentSamplesByType } from './schema-inference.js';

function group(typeId: string, docs: Array<Record<string, unknown>>): DocumentSamplesByType {
  return new Map([[typeId, docs]]);
}

// ── Primitive types ──────────────────────────────────────────────

describe('inferSchemas — primitive shapes', () => {
  it('infers Symbol for short strings and Text for long strings', () => {
    const long = 'x'.repeat(300);
    const { schemas } = inferSchemas(group('post', [
      { title: 'short title', body: long },
      { title: 'another', body: long },
    ]));
    const fields = schemas[0].fields;
    assert.equal(fields.find(f => f.id === 'title')!.type, 'Symbol');
    assert.equal(fields.find(f => f.id === 'body')!.type, 'Text');
  });

  it('infers Integer vs Number', () => {
    const { schemas } = inferSchemas(group('product', [
      { stock: 5, price: 9.99 },
      { stock: 10, price: 12.50 },
    ]));
    const f = (id: string) => schemas[0].fields.find(x => x.id === id)!;
    assert.equal(f('stock').type, 'Integer');
    assert.equal(f('price').type, 'Number');
  });

  it('infers Boolean', () => {
    const { schemas } = inferSchemas(group('post', [
      { featured: true }, { featured: false },
    ]));
    assert.equal(schemas[0].fields[0].type, 'Boolean');
  });

  it('infers Date for ISO 8601 strings', () => {
    const { schemas } = inferSchemas(group('event', [
      { publishedAt: '2025-05-01T10:00:00Z', dateOnly: '2025-05-01' },
    ]));
    const f = (id: string) => schemas[0].fields.find(x => x.id === id)!;
    assert.equal(f('publishedAt').type, 'Date');
    assert.equal(f('dateOnly').type, 'Date');
  });
});

// ── Sanity-specific shapes ───────────────────────────────────────

describe('inferSchemas — Sanity-specific shapes', () => {
  it('infers Link (Entry) for { _type: reference, _ref }', () => {
    const { schemas } = inferSchemas(group('post', [
      { author: { _type: 'reference', _ref: 'author-1' } },
      { author: { _type: 'reference', _ref: 'author-2' } },
    ]));
    const f = schemas[0].fields[0];
    assert.equal(f.type, 'Link');
    assert.equal(f.linkType, 'Entry');
  });

  it('infers Link (Asset) for { _type: image, asset: {_ref} }', () => {
    const { schemas } = inferSchemas(group('post', [
      { hero: { _type: 'image', asset: { _ref: 'image-abc', _type: 'reference' } } },
    ]));
    const f = schemas[0].fields[0];
    assert.equal(f.type, 'Link');
    assert.equal(f.linkType, 'Asset');
  });

  it('infers Array<Link Entry> for arrays of references', () => {
    const { schemas } = inferSchemas(group('post', [
      { tags: [
        { _type: 'reference', _ref: 't-1' },
        { _type: 'reference', _ref: 't-2' },
      ] },
    ]));
    const f = schemas[0].fields[0];
    assert.equal(f.type, 'Array');
    assert.deepEqual(f.items, { type: 'Link', linkType: 'Entry' });
  });

  it('infers Array<Link Asset> for arrays of images', () => {
    const { schemas } = inferSchemas(group('gallery', [
      { photos: [
        { _type: 'image', asset: { _ref: 'a' } },
        { _type: 'image', asset: { _ref: 'b' } },
      ] },
    ]));
    const f = schemas[0].fields[0];
    assert.equal(f.type, 'Array');
    assert.deepEqual(f.items, { type: 'Link', linkType: 'Asset' });
  });

  it('infers Array<Symbol> for arrays of short strings', () => {
    const { schemas } = inferSchemas(group('post', [
      { keywords: ['a', 'b', 'c'] },
    ]));
    const f = schemas[0].fields[0];
    assert.equal(f.type, 'Array');
    assert.deepEqual(f.items, { type: 'Symbol' });
  });

  it('infers Object for plain key/value objects', () => {
    const { schemas } = inferSchemas(group('feature', [
      { title: { en: 'Power', es: 'Potencia' } },
    ]));
    const f = schemas[0].fields[0];
    assert.equal(f.type, 'Object');
  });
});

// ── Disagreement & warnings ──────────────────────────────────────

describe('inferSchemas — disagreement handling', () => {
  it('picks the majority shape and emits a type-conflict warning', () => {
    // 4 strings, 1 number — string should win, with a warning.
    const { schemas, warnings } = inferSchemas(group('mixed', [
      { value: 'a' }, { value: 'b' }, { value: 'c' }, { value: 'd' }, { value: 1 },
    ]));
    assert.equal(schemas[0].fields[0].type, 'Symbol');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].code, 'type-conflict');
    assert.equal(warnings[0].fieldId, 'value');
    assert.match(warnings[0].message, /mixed value shapes/);
  });

  it('collapses mixed-content arrays to Object with a warning', () => {
    const { schemas, warnings } = inferSchemas(group('mixed', [
      { items: [{ _type: 'reference', _ref: 'x' }, 'plain-string'] },
    ]));
    const f = schemas[0].fields[0];
    assert.equal(f.type, 'Object'); // fallback
    assert.ok(f.items === undefined, 'Object fallback should not carry items');
    assert.ok(warnings.some(w => /collapsed to Object|Contentful arrays/.test(w.message)));
  });
});

// ── Required + presence ─────────────────────────────────────────

describe('inferSchemas — required flag', () => {
  it('marks a field as required when present in every doc', () => {
    const { schemas } = inferSchemas(group('post', [
      { title: 'a' }, { title: 'b' }, { title: 'c' },
    ]));
    assert.equal(schemas[0].fields[0].required, true);
  });

  it('does NOT mark a field as required when missing from some docs', () => {
    const { schemas } = inferSchemas(group('post', [
      { title: 'a' }, { title: 'b' }, { other: 'c' },
    ]));
    const title = schemas[0].fields.find(f => f.id === 'title')!;
    assert.notEqual(title.required, true);
  });

  it('does NOT mark a field as required when value is null in some docs', () => {
    const { schemas } = inferSchemas(group('post', [
      { title: 'a' }, { title: null }, { title: 'c' },
    ] as Array<Record<string, unknown>>));
    const title = schemas[0].fields.find(f => f.id === 'title')!;
    assert.notEqual(title.required, true);
  });
});

// ── Multi-type orchestration ────────────────────────────────────

describe('inferSchemas — multi-type', () => {
  it('produces one schema per content type, sorted by id', () => {
    const samples: DocumentSamplesByType = new Map([
      ['post', [{ title: 'p' }]],
      ['author', [{ name: 'a' }]],
      ['category', [{ name: 'c' }]],
    ]);
    const { schemas } = inferSchemas(samples);
    assert.deepEqual(schemas.map(s => s.id), ['author', 'category', 'post']);
  });

  it('humanizes content type ids and field ids', () => {
    const { schemas } = inferSchemas(group('blogPost', [
      { mainImage: { _type: 'image', asset: { _ref: 'x' } }, publishedAt: '2025-01-01T00:00:00Z' },
    ]));
    assert.equal(schemas[0].name, 'Blog Post');
    const fieldNames = schemas[0].fields.map(f => f.name).sort();
    assert.deepEqual(fieldNames, ['Main Image', 'Published At']);
  });

  it('returns empty fields[] for a content type with no docs', () => {
    const { schemas } = inferSchemas(new Map([['ghost', []]]));
    assert.equal(schemas[0].fields.length, 0);
  });
});
