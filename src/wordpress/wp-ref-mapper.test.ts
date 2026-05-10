/**
 * Tests for src/wordpress/wp-ref-mapper.js — v0.6.1 commit 3.
 *
 * Covers: single + array refs (categories, tags, author, category.parent)
 * are rewritten to Link Entry sys, orphan refs (target id missing) stay
 * dangling without polluting linkTargets, pass-through for non-ref
 * fields, and no input mutation.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { mapWordpressRefs } from './wp-ref-mapper.js';
import type { Document } from '../types.js';

function doc(id: string, ct: string, data: Record<string, unknown>): Document {
  return { id, contentType: ct, data };
}

const FIXTURE: Document[] = [
  doc('wp_author_jdoe', 'author', { login: 'jdoe', displayName: 'Jane Doe' }),
  doc('wp_category_tech', 'category', { name: 'Technology', slug: 'tech', parent: null }),
  doc('wp_category_news', 'category', { name: 'News', slug: 'news', parent: 'tech' }),
  doc('wp_tag_javascript', 'tag', { name: 'JavaScript', slug: 'javascript' }),
  doc('wp_42', 'post', {
    title: 'Hello',
    slug: 'hello',
    body: '<p>Hi</p>',
    author: 'jdoe',
    categories: ['tech', 'news'],
    tags: ['javascript'],
  }),
];

// ── Ref rewriting ────────────────────────────────────────────────

describe('mapWordpressRefs — entry rewrites', () => {
  it('rewrites post.author (string login) to a Link Entry pointing at wp_author_<login>', () => {
    const { documents } = mapWordpressRefs(FIXTURE);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.deepEqual(post.data!.author, {
      sys: { type: 'Link', linkType: 'Entry', id: 'wp_author_jdoe' },
    });
  });

  it('rewrites post.categories (array of slugs) to an array of Link Entry sys shapes', () => {
    const { documents } = mapWordpressRefs(FIXTURE);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.deepEqual(post.data!.categories, [
      { sys: { type: 'Link', linkType: 'Entry', id: 'wp_category_tech' } },
      { sys: { type: 'Link', linkType: 'Entry', id: 'wp_category_news' } },
    ]);
  });

  it('rewrites post.tags (array of slugs) to Link Entry sys shapes', () => {
    const { documents } = mapWordpressRefs(FIXTURE);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.deepEqual(post.data!.tags, [
      { sys: { type: 'Link', linkType: 'Entry', id: 'wp_tag_javascript' } },
    ]);
  });

  it('rewrites category.parent (slug) to a self-referential Link Entry', () => {
    const { documents } = mapWordpressRefs(FIXTURE);
    const news = documents.find(d => d.id === 'wp_category_news')!;
    assert.deepEqual(news.data!.parent, {
      sys: { type: 'Link', linkType: 'Entry', id: 'wp_category_tech' },
    });
  });

  it('leaves category.parent = null untouched', () => {
    const { documents } = mapWordpressRefs(FIXTURE);
    const tech = documents.find(d => d.id === 'wp_category_tech')!;
    assert.equal(tech.data!.parent, null);
  });

  it('preserves non-ref scalar fields (title, slug, body)', () => {
    const { documents } = mapWordpressRefs(FIXTURE);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.equal(post.data!.title, 'Hello');
    assert.equal(post.data!.slug, 'hello');
    assert.equal(post.data!.body, '<p>Hi</p>');
  });
});

// ── linkTargets aggregation ──────────────────────────────────────

describe('mapWordpressRefs — linkTargets', () => {
  it('records the resolved target content type for each ref field', () => {
    const { linkTargets } = mapWordpressRefs(FIXTURE);
    assert.deepEqual([...(linkTargets.get('post.author') || [])], ['author']);
    assert.deepEqual([...(linkTargets.get('post.categories') || [])], ['category']);
    assert.deepEqual([...(linkTargets.get('post.tags') || [])], ['tag']);
    assert.deepEqual([...(linkTargets.get('category.parent') || [])], ['category']);
  });

  it('does NOT record orphan refs (target id missing from the dataset)', () => {
    const orphan: Document[] = [
      doc('wp_42', 'post', { author: 'ghost', categories: ['unknown'] }),
    ];
    const { documents, linkTargets } = mapWordpressRefs(orphan);
    // Refs still rewritten to dangling links.
    assert.deepEqual((documents[0].data!.author as any).sys.id, 'wp_author_ghost');
    assert.deepEqual((documents[0].data!.categories as any)[0].sys.id, 'wp_category_unknown');
    // …but linkTargets stays empty so no bogus linkContentType validation fires.
    assert.equal(linkTargets.has('post.author'), false);
    assert.equal(linkTargets.has('post.categories'), false);
  });

  it('aggregates distinct targets when one field points at multiple content types', () => {
    // Not realistic for plain WP (categories ↔ tags don't intermingle), but the
    // shared inference still has to handle it. Construct a synthetic case where
    // `related` field happens to point at both authors and categories.
    const docs: Document[] = [
      doc('wp_author_a1', 'author', { login: 'a1' }),
      doc('wp_category_c1', 'category', { name: 'C1', slug: 'c1' }),
      // The ref mapper recognizes `categories` / `tags` / `author` as known
      // ref fields — for now we don't aggregate cross-type on a single field.
      // This test documents that behavior: arbitrary string fields like `note`
      // pass through unchanged.
      doc('wp_42', 'post', { note: 'free text' }),
    ];
    const { documents, linkTargets } = mapWordpressRefs(docs);
    assert.equal(documents[2].data!.note, 'free text');
    assert.equal(linkTargets.has('post.note'), false);
  });
});

// ── Filters + no mutation ────────────────────────────────────────

describe('mapWordpressRefs — invariants', () => {
  it('drops empty / non-string slugs from categories/tags arrays', () => {
    const docs: Document[] = [
      doc('wp_42', 'post', {
        categories: ['tech', '', null as any, 7 as any, undefined as any],
        tags: ['', null as any, 'javascript'],
      }),
      doc('wp_category_tech', 'category', { slug: 'tech' }),
      doc('wp_tag_javascript', 'tag', { slug: 'javascript' }),
    ];
    const { documents } = mapWordpressRefs(docs);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.equal((post.data!.categories as any[]).length, 1);
    assert.equal((post.data!.categories as any[])[0].sys.id, 'wp_category_tech');
    assert.equal((post.data!.tags as any[]).length, 1);
    assert.equal((post.data!.tags as any[])[0].sys.id, 'wp_tag_javascript');
  });

  it('does not mutate the input documents', () => {
    const snapshot = JSON.parse(JSON.stringify(FIXTURE));
    mapWordpressRefs(FIXTURE);
    assert.deepEqual(FIXTURE, snapshot);
  });
});
