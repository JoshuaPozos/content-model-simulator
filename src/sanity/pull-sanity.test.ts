/**
 * Tests for src/sanity/pull-sanity.js — M1 (skeleton + output contract).
 *
 * These tests guarantee that the output directory shape matches what the
 * rest of the pipeline (`simulate`, `to-import`, `diff`) consumes: same
 * shape as `pull` (Contentful) — `contentful-space.json` at the root,
 * `schemas/<id>.js` per content type, `data/entries.ndjson` with one
 * JSON-per-line entry.
 *
 * Field-type inference (M2) and Portable Text (M5) are tested separately.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';

import { pullSanity } from './pull-sanity.js';

// ── Fixture ──────────────────────────────────────────────────────

const FIXTURE = [
  // system type — must be filtered
  JSON.stringify({
    _id: 'system-group-1', _type: 'system.group',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r1',
    grants: [],
  }),
  // image asset — filtered from docs, kept in assets array
  JSON.stringify({
    _id: 'image-abc-100x100-jpg', _type: 'sanity.imageAsset',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r2',
    url: 'https://cdn.sanity.io/x/y/abc-100x100.jpg',
    originalFilename: 'a.jpg', mimeType: 'image/jpeg', size: 1000,
    path: 'images/x/y/abc-100x100.jpg',
  }),
  // category
  JSON.stringify({
    _id: 'cat-1', _type: 'category',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r3',
    title: 'Tech', slug: { _type: 'slug', current: 'tech' },
  }),
  // post #1
  JSON.stringify({
    _id: 'post-1', _type: 'post',
    _createdAt: '2025-03-01T10:00:00Z', _updatedAt: '2025-03-01T12:00:00Z', _rev: 'r4',
    title: 'Hello', slug: { _type: 'slug', current: 'hello' },
  }),
  // post #2
  JSON.stringify({
    _id: 'post-2', _type: 'post',
    _createdAt: '2025-03-02T10:00:00Z', _updatedAt: '2025-03-02T12:00:00Z', _rev: 'r5',
    title: 'World', slug: { _type: 'slug', current: 'world' },
  }),
  // draft post — filtered by default
  JSON.stringify({
    _id: 'drafts.post-3', _type: 'post',
    _createdAt: '2025-03-03T00:00:00Z', _updatedAt: '2025-03-03T00:00:00Z', _rev: 'r6',
    title: 'Draft',
  }),
  // product
  JSON.stringify({
    _id: 'product-1', _type: 'product',
    _createdAt: '2025-02-01T00:00:00Z', _updatedAt: '2025-02-01T00:00:00Z', _rev: 'r7',
    name: 'Widget', price: 9.99,
  }),
].join('\n');

// ── Test scaffolding ─────────────────────────────────────────────

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-sanity-test-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** Read a `schemas/<id>.js` file and return the exported schema object.
 *  The file is `export default <json>;` — we extract via regex so we don't
 *  need a dynamic import during tests. */
function readSchemaFile(filePath: string): unknown {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const match = raw.match(/export default ([\s\S]+);\s*$/);
  if (!match) throw new Error(`Schema file missing 'export default' shape: ${filePath}`);
  return JSON.parse(match[1]);
}

// ── M1: output contract ──────────────────────────────────────────

describe('pullSanity — M1 output contract', () => {
  it('creates the output directory with the three expected pieces', async () => {
    await pullSanity({ output: tmpDir, inputContent: FIXTURE });
    assert.ok(fs.existsSync(path.join(tmpDir, 'contentful-space.json')), 'contentful-space.json missing');
    assert.ok(fs.existsSync(path.join(tmpDir, 'schemas')), 'schemas/ dir missing');
    assert.ok(fs.existsSync(path.join(tmpDir, 'data')), 'data/ dir missing');
    assert.ok(fs.existsSync(path.join(tmpDir, 'data', 'entries.ndjson')), 'data/entries.ndjson missing');
  });

  it('writes contentful-space.json with locale + source metadata', async () => {
    await pullSanity({ output: tmpDir, inputContent: FIXTURE, source: 'my-export.ndjson' });
    const space = JSON.parse(fs.readFileSync(path.join(tmpDir, 'contentful-space.json'), 'utf-8'));
    assert.equal(space.baseLocale, 'en-US');
    assert.deepEqual(space.locales, ['en-US']);
    assert.equal(space.source, 'my-export.ndjson');
    assert.equal(space.sourceFormat, 'sanity-ndjson');
    assert.ok(space.pulledAt, 'pulledAt missing');
    // pulledAt should parse as an ISO date
    assert.ok(!isNaN(Date.parse(space.pulledAt)), `pulledAt not parseable: ${space.pulledAt}`);
  });

  it('respects a custom defaultLocale', async () => {
    await pullSanity({ output: tmpDir, inputContent: FIXTURE, defaultLocale: 'es-MX' });
    const space = JSON.parse(fs.readFileSync(path.join(tmpDir, 'contentful-space.json'), 'utf-8'));
    assert.equal(space.baseLocale, 'es-MX');
    assert.deepEqual(space.locales, ['es-MX']);
    // entries inherit the same locale
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    for (const line of lines) {
      assert.equal(JSON.parse(line).locale, 'es-MX');
    }
  });

  it('writes one schema file per distinct content type', async () => {
    await pullSanity({ output: tmpDir, inputContent: FIXTURE });
    const schemaFiles = fs.readdirSync(path.join(tmpDir, 'schemas')).sort();
    // expected types from fixture (drafts + system + assets filtered): category, post, product
    assert.deepEqual(schemaFiles, ['category.js', 'post.js', 'product.js']);
  });

  it('emits schemas with the Contentful shape (id, name, fields[])', async () => {
    await pullSanity({ output: tmpDir, inputContent: FIXTURE });
    const postSchema = readSchemaFile(path.join(tmpDir, 'schemas', 'post.js')) as any;
    assert.equal(postSchema.id, 'post');
    assert.equal(postSchema.name, 'Post');
    assert.ok(Array.isArray(postSchema.fields), 'fields must be an array');
    // M2 fills in inferred fields. The two post docs in the fixture share
    // `title` (Symbol) and `slug` (Symbol after sanity-reader normalization).
    const fieldIds = postSchema.fields.map((f: any) => f.id).sort();
    assert.deepEqual(fieldIds, ['slug', 'title']);
    assert.equal(postSchema.fields.find((f: any) => f.id === 'title').type, 'Symbol');
    assert.match(postSchema.description, /Field types inferred automatically/);
  });

  it('humanizes camelCase content type ids in the schema name', async () => {
    const fixture = [
      JSON.stringify({
        _id: 'a-1', _type: 'blogPost',
        _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r1',
        title: 't',
      }),
    ].join('\n');
    await pullSanity({ output: tmpDir, inputContent: fixture });
    const s = readSchemaFile(path.join(tmpDir, 'schemas', 'blogPost.js')) as any;
    assert.equal(s.name, 'Blog Post');
  });

  it('writes entries.ndjson where every line is valid JSON with the entry shape', async () => {
    await pullSanity({ output: tmpDir, inputContent: FIXTURE });
    const lines = fs
      .readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim()
      .split('\n');
    // 1 category + 2 posts + 1 product = 4 entries (drafts/system/assets filtered)
    assert.equal(lines.length, 4, `expected 4 entries, got ${lines.length}`);
    for (const line of lines) {
      const entry = JSON.parse(line);
      assert.ok(entry.contentType, 'entry missing contentType');
      assert.ok(entry.id, 'entry missing id');
      assert.equal(entry.locale, 'en-US');
      assert.equal(typeof entry.data, 'object');
    }
  });

  it('filters drafts and system types by default; opts in via flags', async () => {
    // Default — drafts filtered
    await pullSanity({ output: tmpDir, inputContent: FIXTURE });
    const linesDefault = fs
      .readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim()
      .split('\n');
    const idsDefault = linesDefault.map(l => JSON.parse(l).id);
    assert.ok(!idsDefault.includes('post-3'), 'draft should not be in default output');

    // With includeDrafts — draft becomes an entry. Re-use tmpDir but rewrite.
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    await pullSanity({ output: tmpDir, inputContent: FIXTURE, includeDrafts: true });
    const idsWithDrafts = fs
      .readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l).id);
    assert.ok(idsWithDrafts.includes('post-3'), 'draft should appear when includeDrafts=true');
  });

  it('returns the schemas, documents, assets, and warnings in memory too', async () => {
    const result = await pullSanity({ output: tmpDir, inputContent: FIXTURE });
    assert.equal(result.schemas.length, 3);
    assert.equal(result.documents.length, 4);
    assert.equal(result.assets.length, 1, 'sanity.imageAsset should be collected separately');
    assert.equal(result.assets[0].mimeType, 'image/jpeg');
    assert.ok(Array.isArray(result.warnings), 'warnings must be an array (may be empty)');
    assert.equal(result.output, tmpDir);
  });

  it('skips writing data/entries.ndjson when there are zero documents', async () => {
    // Only a system type and an asset — both filtered.
    const empty = [
      JSON.stringify({ _id: 's', _type: 'system.group', _createdAt: 'x', _updatedAt: 'x', _rev: 'r' }),
    ].join('\n');
    await pullSanity({ output: tmpDir, inputContent: empty });
    assert.ok(fs.existsSync(path.join(tmpDir, 'contentful-space.json')));
    assert.ok(!fs.existsSync(path.join(tmpDir, 'data', 'entries.ndjson')), 'should not write entries.ndjson when empty');
    // schemas/ exists but is empty
    assert.equal(fs.readdirSync(path.join(tmpDir, 'schemas')).length, 0);
  });

  it('throws when neither `input` nor `inputContent` is provided', async () => {
    await assert.rejects(
      () => pullSanity({ output: tmpDir }),
      /either `input` .+ or `inputContent` .+ is required/,
    );
  });
});

// ── M4: refs rewritten + linkContentType derived ─────────────────

const M4_FIXTURE = [
  // Authors
  JSON.stringify({
    _id: 'a-1', _type: 'author',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r1',
    name: 'Alice',
  }),
  JSON.stringify({
    _id: 'a-2', _type: 'author',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r2',
    name: 'Bob',
  }),
  // Categories
  JSON.stringify({
    _id: 'c-1', _type: 'category',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r3',
    title: 'Tech',
  }),
  // Tags
  JSON.stringify({
    _id: 't-1', _type: 'tag',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r4',
    label: 'ai',
  }),
  JSON.stringify({
    _id: 't-2', _type: 'tag',
    _createdAt: '2025-01-01T00:00:00Z', _updatedAt: '2025-01-01T00:00:00Z', _rev: 'r5',
    label: 'ml',
  }),
  // Post #1 — single ref + array of refs
  JSON.stringify({
    _id: 'p-1', _type: 'post',
    _createdAt: '2025-03-01T10:00:00Z', _updatedAt: '2025-03-01T12:00:00Z', _rev: 'r6',
    title: 'Hello',
    author: { _type: 'reference', _ref: 'a-1' },
    category: { _type: 'reference', _ref: 'c-1' },
    tags: [
      { _type: 'reference', _ref: 't-1', _key: 'k1' },
      { _type: 'reference', _ref: 't-2', _key: 'k2' },
    ],
  }),
  // Post #2 — second post with different author target
  JSON.stringify({
    _id: 'p-2', _type: 'post',
    _createdAt: '2025-03-02T10:00:00Z', _updatedAt: '2025-03-02T12:00:00Z', _rev: 'r7',
    title: 'World',
    author: { _type: 'reference', _ref: 'a-2' },
    category: { _type: 'reference', _ref: 'c-1' },
    tags: [],
  }),
].join('\n');

describe('pullSanity — M4 refs + linkContentType', () => {
  it('rewrites single Sanity refs to Contentful Entry Link shape in entries.ndjson', async () => {
    await pullSanity({ output: tmpDir, inputContent: M4_FIXTURE });
    const posts = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim().split('\n').map(l => JSON.parse(l))
      .filter(e => e.contentType === 'post');

    const p1 = posts.find(p => p.id === 'p-1')!;
    assert.deepEqual(p1.data.author, { sys: { type: 'Link', linkType: 'Entry', id: 'a-1' } });
    assert.deepEqual(p1.data.category, { sys: { type: 'Link', linkType: 'Entry', id: 'c-1' } });
  });

  it('rewrites arrays of refs to arrays of Entry Links, dropping _key', async () => {
    await pullSanity({ output: tmpDir, inputContent: M4_FIXTURE });
    const p1 = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim().split('\n').map(l => JSON.parse(l)).find(e => e.id === 'p-1')!;
    assert.deepEqual(p1.data.tags, [
      { sys: { type: 'Link', linkType: 'Entry', id: 't-1' } },
      { sys: { type: 'Link', linkType: 'Entry', id: 't-2' } },
    ]);
  });

  it('adds linkContentType validation to single Link Entry fields based on actual targets', async () => {
    const result = await pullSanity({ output: tmpDir, inputContent: M4_FIXTURE });
    const postSchema = result.schemas.find(s => s.id === 'post')!;
    const author = postSchema.fields.find(f => f.id === 'author')!;
    assert.equal(author.type, 'Link');
    assert.equal(author.linkType, 'Entry');
    assert.ok(author.validations, 'author field should have validations');
    assert.deepEqual(author.validations![0].linkContentType, ['author']);

    const category = postSchema.fields.find(f => f.id === 'category')!;
    assert.deepEqual(category.validations![0].linkContentType, ['category']);
  });

  it('adds linkContentType validation to Array<Link Entry>.items based on actual targets', async () => {
    const result = await pullSanity({ output: tmpDir, inputContent: M4_FIXTURE });
    const postSchema = result.schemas.find(s => s.id === 'post')!;
    const tags = postSchema.fields.find(f => f.id === 'tags')!;
    assert.equal(tags.type, 'Array');
    assert.equal(tags.items?.type, 'Link');
    assert.equal(tags.items?.linkType, 'Entry');
    assert.deepEqual(tags.items?.validations?.[0]?.linkContentType, ['tag']);
  });

  it('aggregates distinct target types when one field points at multiple content types', async () => {
    const mixed = [
      JSON.stringify({ _id: 'a-1', _type: 'author', _createdAt: 'x', _updatedAt: 'x', _rev: 'r1', name: 'a' }),
      JSON.stringify({ _id: 'c-1', _type: 'category', _createdAt: 'x', _updatedAt: 'x', _rev: 'r2', title: 'c' }),
      JSON.stringify({
        _id: 'p-1', _type: 'post', _createdAt: 'x', _updatedAt: 'x', _rev: 'r3',
        related: { _type: 'reference', _ref: 'a-1' },
      }),
      JSON.stringify({
        _id: 'p-2', _type: 'post', _createdAt: 'x', _updatedAt: 'x', _rev: 'r4',
        related: { _type: 'reference', _ref: 'c-1' },
      }),
    ].join('\n');
    const result = await pullSanity({ output: tmpDir, inputContent: mixed });
    const related = result.schemas.find(s => s.id === 'post')!.fields.find(f => f.id === 'related')!;
    assert.deepEqual(related.validations![0].linkContentType, ['author', 'category']);
  });

  it('does NOT add linkContentType validation when refs target ids missing from the dataset', async () => {
    const orphan = [
      JSON.stringify({
        _id: 'p-1', _type: 'post', _createdAt: 'x', _updatedAt: 'x', _rev: 'r1',
        author: { _type: 'reference', _ref: 'gone' },
      }),
    ].join('\n');
    const result = await pullSanity({ output: tmpDir, inputContent: orphan });
    const author = result.schemas.find(s => s.id === 'post')!.fields.find(f => f.id === 'author')!;
    // Still typed as Link Entry; just no linkContentType validation.
    assert.equal(author.type, 'Link');
    assert.equal(author.validations, undefined);
  });
});
