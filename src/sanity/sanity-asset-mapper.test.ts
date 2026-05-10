/**
 * Tests for src/sanity/sanity-asset-mapper.js — v0.6.0 M6.
 *
 * Verifies that Sanity image references (`{_type: 'image', asset: {_ref}}`)
 * are rewritten to plain URLs from the asset registry, that orphan refs
 * (asset id not in the registry) preserve the original shape, and that
 * `toAssetMetadata` produces the same on-disk shape as pull-contentful.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildAssetUrlMap,
  mapImageRefsToLinks,
  mapDocumentAssets,
  toAssetMetadata,
} from './sanity-asset-mapper.js';
import type { SanityImageAsset } from './sanity-reader.js';
import type { Document } from '../types.js';

const SAMPLE_ASSETS: SanityImageAsset[] = [
  {
    id: 'image-abc-100x100-jpg',
    url: 'https://cdn.sanity.io/images/proj/dataset/abc-100x100.jpg',
    originalFilename: 'hero.jpg',
    mimeType: 'image/jpeg',
    size: 50000,
    path: 'images/proj/dataset/abc-100x100.jpg',
  },
  {
    id: 'image-def-200x200-png',
    url: 'https://cdn.sanity.io/images/proj/dataset/def-200x200.png',
    originalFilename: 'logo.png',
    mimeType: 'image/png',
    size: 12000,
    path: 'images/proj/dataset/def-200x200.png',
  },
];

// ── buildAssetUrlMap ─────────────────────────────────────────────

describe('buildAssetUrlMap', () => {
  it('builds an id→url map from the SanityImageAsset[]', () => {
    const map = buildAssetUrlMap(SAMPLE_ASSETS);
    assert.equal(map.size, 2);
    assert.equal(map.get('image-abc-100x100-jpg'), 'https://cdn.sanity.io/images/proj/dataset/abc-100x100.jpg');
    assert.equal(map.get('image-def-200x200-png'), 'https://cdn.sanity.io/images/proj/dataset/def-200x200.png');
  });
});

// ── mapImageRefsToLinks (single value) ───────────────────────────

describe('mapImageRefsToLinks', () => {
  it('rewrites a top-level image reference to a Contentful Link/Asset sys', () => {
    const ref = { _type: 'image', asset: { _ref: 'image-abc-100x100-jpg', _type: 'reference' } };
    const { value, assetIds } = mapImageRefsToLinks(ref);
    assert.deepEqual(value, { sys: { type: 'Link', linkType: 'Asset', id: 'image-abc-100x100-jpg' } });
    assert.deepEqual(assetIds, ['image-abc-100x100-jpg']);
  });

  it('rewrites image references inside arrays', () => {
    const arr = [
      { _type: 'image', asset: { _ref: 'image-abc-100x100-jpg' } },
      { _type: 'image', asset: { _ref: 'image-def-200x200-png' } },
    ];
    const { value, assetIds } = mapImageRefsToLinks(arr);
    assert.deepEqual(value, [
      { sys: { type: 'Link', linkType: 'Asset', id: 'image-abc-100x100-jpg' } },
      { sys: { type: 'Link', linkType: 'Asset', id: 'image-def-200x200-png' } },
    ]);
    assert.deepEqual(assetIds.sort(), ['image-abc-100x100-jpg', 'image-def-200x200-png']);
  });

  it('rewrites even when the asset id is not in the dataset (dangling link)', () => {
    const ref = { _type: 'image', asset: { _ref: 'image-missing' } };
    const { value, assetIds } = mapImageRefsToLinks(ref);
    assert.deepEqual(value, { sys: { type: 'Link', linkType: 'Asset', id: 'image-missing' } });
    assert.deepEqual(assetIds, ['image-missing']);
  });

  it('recurses into nested objects, rewriting only image shapes', () => {
    const data = {
      title: 'Post',
      hero: { _type: 'image', asset: { _ref: 'image-abc-100x100-jpg' } },
      meta: {
        backup: { _type: 'image', asset: { _ref: 'image-def-200x200-png' } },
      },
      author: { _type: 'reference', _ref: 'author-1' }, // entry ref — untouched
    };
    const { value } = mapImageRefsToLinks(data);
    assert.deepEqual(value, {
      title: 'Post',
      hero: { sys: { type: 'Link', linkType: 'Asset', id: 'image-abc-100x100-jpg' } },
      meta: { backup: { sys: { type: 'Link', linkType: 'Asset', id: 'image-def-200x200-png' } } },
      author: { _type: 'reference', _ref: 'author-1' },
    });
  });

  it('passes primitives and Link Entry shapes through unchanged', () => {
    const { value: v1 } = mapImageRefsToLinks('hello');
    assert.equal(v1, 'hello');
    const linkEntry = { sys: { type: 'Link', linkType: 'Entry', id: 'x' } };
    const { value: v2 } = mapImageRefsToLinks(linkEntry);
    assert.deepEqual(v2, linkEntry);
  });

  it('does not mutate input', () => {
    const ref = { _type: 'image', asset: { _ref: 'image-abc-100x100-jpg' } };
    const snapshot = JSON.parse(JSON.stringify(ref));
    mapImageRefsToLinks(ref);
    assert.deepEqual(ref, snapshot);
  });
});

// ── mapDocumentAssets ────────────────────────────────────────────

describe('mapDocumentAssets', () => {
  function doc(id: string, contentType: string, data: Record<string, unknown>): Document {
    return { id, contentType, data };
  }

  it('rewrites image refs in every doc.data and returns an assetLinks map', () => {
    const docs: Document[] = [
      doc('p-1', 'post', {
        hero: { _type: 'image', asset: { _ref: 'image-abc-100x100-jpg' } },
      }),
    ];
    const { documents, assetLinks } = mapDocumentAssets(docs, SAMPLE_ASSETS);
    assert.deepEqual(documents[0].data!.hero, {
      sys: { type: 'Link', linkType: 'Asset', id: 'image-abc-100x100-jpg' },
    });
    assert.deepEqual([...(assetLinks.get('post.hero') || [])], ['image-abc-100x100-jpg']);
  });

  it('omits orphan-only fields from assetLinks', () => {
    const docs: Document[] = [
      doc('p-1', 'post', {
        hero: { _type: 'image', asset: { _ref: 'image-missing' } },
      }),
    ];
    const { assetLinks } = mapDocumentAssets(docs, SAMPLE_ASSETS);
    assert.equal(assetLinks.has('post.hero'), false);
  });
});

// ── toAssetMetadata ──────────────────────────────────────────────

describe('toAssetMetadata', () => {
  it('produces the same shape as pull-contentful assets.json', () => {
    const meta = toAssetMetadata(SAMPLE_ASSETS);
    assert.equal(meta.length, 2);
    assert.deepEqual(meta[0], {
      id: 'image-abc-100x100-jpg',
      title: 'hero.jpg',
      fileName: 'hero.jpg',
      contentType: 'image/jpeg',
      url: 'https://cdn.sanity.io/images/proj/dataset/abc-100x100.jpg',
      size: 50000,
    });
  });

  it('falls back to an extension-derived filename when originalFilename is missing', () => {
    const assets: SanityImageAsset[] = [{
      id: 'image-xyz',
      url: 'https://cdn.sanity.io/x.gif',
      originalFilename: '',
      mimeType: 'image/gif',
      size: 0,
      path: '',
    }];
    const [meta] = toAssetMetadata(assets);
    assert.equal(meta.fileName, 'image-xyz.gif');
    assert.equal(meta.contentType, 'image/gif');
  });
});
