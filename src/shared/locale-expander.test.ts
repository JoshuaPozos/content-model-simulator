/**
 * Tests for src/shared/locale-expander.js — v0.6.0 M7 (originally
 * sanity-only; promoted to shared/ in v0.6.1 alongside the WordPress
 * adapter). The detector is source-agnostic — it only inspects field-
 * value shape, not the surrounding document's content type.
 *
 * Locale detection rules + the expand-by-locale fan-out behaviour.
 * Covers: positive detection (en, es, pt-BR), negative detection (Link
 * sys, RichText document, plain field-keyed objects), per-CT-per-field
 * localized scoping, baseLocale fallback when a locale value is missing,
 * the no-locales-detected no-op pass-through.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { detectLocales, expandDocumentsByLocale } from './locale-expander.js';
import type { Document } from '../types.js';

function doc(id: string, ct: string, data: Record<string, unknown>): Document {
  return { id, contentType: ct, data };
}

// ── Detection ────────────────────────────────────────────────────

describe('detectLocales — positive cases', () => {
  it('detects locales from `{en, es}` shape', () => {
    const { locales, localizedFields } = detectLocales([
      doc('p-1', 'post', { title: { en: 'Hi', es: 'Hola' } }),
    ]);
    assert.deepEqual(locales, ['en', 'es']);
    assert.deepEqual([...(localizedFields.get('post') || [])], ['title']);
  });

  it('detects regional locale codes (en-US, pt-BR)', () => {
    const { locales } = detectLocales([
      doc('p-1', 'post', { title: { 'en-US': 'Hi', 'pt-BR': 'Oi' } }),
    ]);
    assert.deepEqual(locales.sort(), ['en-US', 'pt-BR']);
  });

  it('detects a singleton locale object', () => {
    const { locales } = detectLocales([
      doc('p-1', 'post', { title: { en: 'Hi' } }),
    ]);
    assert.deepEqual(locales, ['en']);
  });

  it('aggregates locales across multiple docs / fields', () => {
    const { locales, localizedFields } = detectLocales([
      doc('p-1', 'post', { title: { en: 'Hi' }, subtitle: { en: 'Sub' } }),
      doc('p-2', 'post', { title: { es: 'Hola' } }),
      doc('a-1', 'author', { bio: { en: 'B' } }),
    ]);
    assert.deepEqual(locales.sort(), ['en', 'es']);
    assert.deepEqual([...(localizedFields.get('post') || [])].sort(), ['subtitle', 'title']);
    assert.deepEqual([...(localizedFields.get('author') || [])], ['bio']);
  });
});

describe('detectLocales — negative cases', () => {
  it('ignores Sanity refs and image shapes (have `_type`)', () => {
    const { locales, localizedFields } = detectLocales([
      doc('p-1', 'post', {
        category: { _type: 'reference', _ref: 'c-1' },
        hero: { _type: 'image', asset: { _ref: 'image-x' } },
      }),
    ]);
    assert.deepEqual(locales, []);
    assert.equal(localizedFields.size, 0);
  });

  it('ignores Contentful Link sys shapes', () => {
    const { locales } = detectLocales([
      doc('p-1', 'post', { author: { sys: { type: 'Link', linkType: 'Entry', id: 'a-1' } } }),
    ]);
    assert.deepEqual(locales, []);
  });

  it('ignores RichText documents', () => {
    const { locales } = detectLocales([
      doc('p-1', 'post', { body: { nodeType: 'document', data: {}, content: [] } }),
    ]);
    assert.deepEqual(locales, []);
  });

  it('ignores objects with arbitrary keys (not all locale codes)', () => {
    const { locales } = detectLocales([
      doc('p-1', 'post', { meta: { title: 'x', description: 'y' } }),
    ]);
    assert.deepEqual(locales, []);
  });

  it('ignores empty objects', () => {
    const { locales } = detectLocales([
      doc('p-1', 'post', { meta: {} }),
    ]);
    assert.deepEqual(locales, []);
  });
});

// ── Expansion ────────────────────────────────────────────────────

describe('expandDocumentsByLocale', () => {
  it('emits one Document per locale with the locale-specific value', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { title: { en: 'Hi', es: 'Hola' } }),
    ];
    const { locales, localizedFields } = detectLocales(docs);
    const expanded = expandDocumentsByLocale(docs, locales, localizedFields, { baseLocale: 'en' });
    assert.equal(expanded.length, 2);
    const byLocale = Object.fromEntries(expanded.map(d => [d.locale, d.data!.title]));
    assert.equal(byLocale.en, 'Hi');
    assert.equal(byLocale.es, 'Hola');
  });

  it('preserves non-localized fields verbatim across locale variants', () => {
    const docs: Document[] = [
      doc('p-1', 'post', {
        title: { en: 'Hi', es: 'Hola' },
        slug: 'hello',
        author: { sys: { type: 'Link', linkType: 'Entry', id: 'a-1' } },
      }),
    ];
    const { locales, localizedFields } = detectLocales(docs);
    const expanded = expandDocumentsByLocale(docs, locales, localizedFields, { baseLocale: 'en' });
    for (const e of expanded) {
      assert.equal(e.data!.slug, 'hello');
      assert.deepEqual(e.data!.author, { sys: { type: 'Link', linkType: 'Entry', id: 'a-1' } });
    }
  });

  it('falls back to baseLocale value when a locale is missing for a field', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { title: { en: 'Hi' } }), // 'es' missing
    ];
    const { localizedFields } = detectLocales(docs);
    const expanded = expandDocumentsByLocale(docs, ['en', 'es'], localizedFields, { baseLocale: 'en' });
    const esDoc = expanded.find(d => d.locale === 'es');
    assert.ok(esDoc, 'expected an es variant');
    assert.equal(esDoc.data!.title, 'Hi'); // baseLocale fallback
  });

  it('is a no-op when no locale-shaped fields are present (just tags with baseLocale)', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { title: 'Hi', slug: 'hello' }),
    ];
    const { locales, localizedFields } = detectLocales(docs);
    assert.deepEqual(locales, []);
    const expanded = expandDocumentsByLocale(docs, locales, localizedFields, { baseLocale: 'en' });
    assert.equal(expanded.length, 1);
    assert.equal(expanded[0].locale, 'en');
    assert.equal(expanded[0].data!.title, 'Hi');
  });

  it('does not mutate input documents', () => {
    const docs: Document[] = [
      doc('p-1', 'post', { title: { en: 'Hi', es: 'Hola' } }),
    ];
    const snapshot = JSON.parse(JSON.stringify(docs));
    const { locales, localizedFields } = detectLocales(docs);
    expandDocumentsByLocale(docs, locales, localizedFields, { baseLocale: 'en' });
    assert.deepEqual(docs, snapshot);
  });
});
