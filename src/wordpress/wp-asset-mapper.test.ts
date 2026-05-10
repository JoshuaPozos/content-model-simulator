/**
 * Tests for src/wordpress/wp-asset-mapper.js — v0.6.1 commit 4.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { mapWordpressAssets } from './wp-asset-mapper.js';
import type { Document } from '../types.js';

function doc(id: string, ct: string, data: Record<string, unknown>): Document {
  return { id, contentType: ct, data };
}

const FIXTURE: Document[] = [
  doc('wp_author_jdoe', 'author', { login: 'jdoe' }),
  doc('wp_55', 'attachment', {
    title: 'Hero Image',
    url: 'https://example.com/wp-content/uploads/hero.jpg',
    mimeType: 'image/jpeg',
  }),
  doc('wp_56', 'attachment', {
    title: 'Doc',
    url: 'https://example.com/wp-content/uploads/manual.pdf',
    mimeType: 'application/pdf',
  }),
  doc('wp_42', 'post', {
    title: 'Hello',
    body: '<p>Hi</p>',
    meta: { _thumbnail_id: '55', custom_field: 'x' },
  }),
];

// ── Attachment extraction ────────────────────────────────────────

describe('mapWordpressAssets — attachments → assets.json shape', () => {
  it('extracts attachments into the assets array with the Contentful asset shape', () => {
    const { assets } = mapWordpressAssets(FIXTURE);
    assert.equal(assets.length, 2);
    const hero = assets.find(a => a.id === 'wp_55')!;
    assert.deepEqual(hero, {
      id: 'wp_55',
      title: 'Hero Image',
      fileName: 'hero.jpg',
      contentType: 'image/jpeg',
      url: 'https://example.com/wp-content/uploads/hero.jpg',
      size: 0,
    });
  });

  it('drops attachment documents from the returned documents array', () => {
    const { documents } = mapWordpressAssets(FIXTURE);
    assert.ok(!documents.some(d => d.contentType === 'attachment'));
  });

  it('preserves non-attachment documents in order', () => {
    const { documents } = mapWordpressAssets(FIXTURE);
    const types = documents.map(d => d.contentType);
    assert.deepEqual(types, ['author', 'post']);
  });

  it('falls back to a guessed mime type when the attachment doc has no mimeType', () => {
    const docs: Document[] = [
      doc('wp_60', 'attachment', { url: 'https://example.com/x.png' }),
    ];
    const { assets } = mapWordpressAssets(docs);
    assert.equal(assets[0].contentType, 'image/png');
  });

  it('uses the URL basename as the fileName', () => {
    const docs: Document[] = [
      doc('wp_70', 'attachment', { url: 'https://example.com/a/b/c/photo.gif?ver=2' }),
    ];
    const { assets } = mapWordpressAssets(docs);
    assert.equal(assets[0].fileName, 'photo.gif');
  });
});

// ── Featured-image rewrite ───────────────────────────────────────

describe('mapWordpressAssets — featured image', () => {
  it('rewrites meta._thumbnail_id (post_id) to a Link Asset sys on the parent doc', () => {
    const { documents } = mapWordpressAssets(FIXTURE);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.deepEqual(post.data!.featuredImage, {
      sys: { type: 'Link', linkType: 'Asset', id: 'wp_55' },
    });
  });

  it('strips _thumbnail_id from data.meta after rewriting', () => {
    const { documents } = mapWordpressAssets(FIXTURE);
    const post = documents.find(d => d.id === 'wp_42')!;
    const meta = post.data!.meta as Record<string, unknown> | undefined;
    assert.equal(meta?._thumbnail_id, undefined);
    // Non-internal meta survives
    assert.equal(meta?.custom_field, 'x');
  });

  it('removes the `meta` field entirely when only _thumbnail_id was inside', () => {
    const docs: Document[] = [
      doc('wp_55', 'attachment', { url: 'https://example.com/a.jpg', mimeType: 'image/jpeg' }),
      doc('wp_42', 'post', { title: 'T', meta: { _thumbnail_id: '55' } }),
    ];
    const { documents } = mapWordpressAssets(docs);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.equal((post.data as Record<string, unknown>).meta, undefined);
    assert.deepEqual(post.data!.featuredImage, {
      sys: { type: 'Link', linkType: 'Asset', id: 'wp_55' },
    });
  });

  it('does NOT rewrite when the referenced attachment is missing (dangling)', () => {
    const docs: Document[] = [
      doc('wp_42', 'post', { title: 'T', meta: { _thumbnail_id: '999' } }),
    ];
    const { documents } = mapWordpressAssets(docs);
    const post = documents.find(d => d.id === 'wp_42')!;
    // featuredImage NOT added; original meta preserved.
    assert.equal((post.data as Record<string, unknown>).featuredImage, undefined);
    assert.deepEqual((post.data as any).meta, { _thumbnail_id: '999' });
  });

  it('matches both prefixed (`wp_55`) and raw (`55`) thumbnail ids', () => {
    const docs: Document[] = [
      doc('wp_55', 'attachment', { url: 'https://example.com/a.jpg', mimeType: 'image/jpeg' }),
      doc('wp_42', 'post', { meta: { _thumbnail_id: 'wp_55' } }),
    ];
    const { documents } = mapWordpressAssets(docs);
    const post = documents.find(d => d.id === 'wp_42')!;
    assert.deepEqual(post.data!.featuredImage, {
      sys: { type: 'Link', linkType: 'Asset', id: 'wp_55' },
    });
  });
});

// ── assetLinkFields ──────────────────────────────────────────────

describe('mapWordpressAssets — assetLinkFields aggregation', () => {
  it('records `featuredImage` as a Link Asset field for the parent content type', () => {
    const { assetLinkFields } = mapWordpressAssets(FIXTURE);
    assert.deepEqual([...(assetLinkFields.get('post') || [])], ['featuredImage']);
  });

  it('does not record assetLinkFields when no featured image rewriting happened', () => {
    const docs: Document[] = [
      doc('wp_42', 'post', { title: 'T' }), // no meta._thumbnail_id
    ];
    const { assetLinkFields } = mapWordpressAssets(docs);
    assert.equal(assetLinkFields.size, 0);
  });
});

// ── Invariants ───────────────────────────────────────────────────

describe('mapWordpressAssets — invariants', () => {
  it('does not mutate the input documents', () => {
    const snapshot = JSON.parse(JSON.stringify(FIXTURE));
    mapWordpressAssets(FIXTURE);
    assert.deepEqual(FIXTURE, snapshot);
  });
});
