/**
 * Tests for src/wordpress/pull-wordpress.js — v0.6.1 skeleton (commit 2).
 *
 * Output-contract assertions only: the three expected pieces are written,
 * `contentful-space.json` carries the right shape, schemas are emitted
 * per surviving WordPress content type, ids are prefixed predictably,
 * and the WP-specific skip set drops nav menus / templates / attachments
 * by default. Reference rewriting, asset linking, RichText conversion,
 * and Polylang locales are commits 3 / 4 / 5 / 6 — they're not asserted
 * here.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';

import { pullWordpress } from './pull-wordpress.js';

// ── Fixture ──────────────────────────────────────────────────────

const MINIMAL_WXR = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <title>Test Site</title>
    <link>https://example.com</link>
    <description>A test blog</description>
    <language>en</language>
    <wp:wxr_version>1.2</wp:wxr_version>
    <wp:author>
      <wp:author_login>jdoe</wp:author_login>
      <wp:author_email>jdoe@example.com</wp:author_email>
      <wp:author_display_name><![CDATA[Jane Doe]]></wp:author_display_name>
    </wp:author>
    <wp:category>
      <wp:term_id>5</wp:term_id>
      <wp:category_nicename>tech</wp:category_nicename>
      <wp:category_parent/>
      <wp:cat_name><![CDATA[Technology]]></wp:cat_name>
    </wp:category>
    <wp:term>
      <wp:term_id>10</wp:term_id>
      <wp:term_taxonomy>post_tag</wp:term_taxonomy>
      <wp:term_slug>javascript</wp:term_slug>
      <wp:term_name><![CDATA[JavaScript]]></wp:term_name>
    </wp:term>
    <wp:term>
      <wp:term_id>11</wp:term_id>
      <wp:term_taxonomy>nav_menu</wp:term_taxonomy>
      <wp:term_slug>primary</wp:term_slug>
      <wp:term_name><![CDATA[Primary]]></wp:term_name>
    </wp:term>
    <item>
      <title>Hello World</title>
      <dc:creator>jdoe</dc:creator>
      <wp:post_id>42</wp:post_id>
      <wp:post_date_gmt>2024-01-01 12:00:00</wp:post_date_gmt>
      <wp:post_name>hello-world</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <content:encoded><![CDATA[<p>Welcome.</p>]]></content:encoded>
      <excerpt:encoded><![CDATA[A short excerpt.]]></excerpt:encoded>
      <category domain="category" nicename="tech"><![CDATA[Technology]]></category>
      <category domain="post_tag" nicename="javascript"><![CDATA[JavaScript]]></category>
    </item>
    <item>
      <title>About</title>
      <wp:post_id>10</wp:post_id>
      <wp:post_date_gmt>2024-01-05 08:00:00</wp:post_date_gmt>
      <wp:post_name>about</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>page</wp:post_type>
      <content:encoded><![CDATA[<p>About this site.</p>]]></content:encoded>
      <excerpt:encoded><![CDATA[]]></excerpt:encoded>
      <dc:creator>jdoe</dc:creator>
    </item>
    <item>
      <title>hero-image</title>
      <wp:post_id>55</wp:post_id>
      <wp:post_name>hero-image</wp:post_name>
      <wp:status>inherit</wp:status>
      <wp:post_type>attachment</wp:post_type>
      <wp:attachment_url>https://example.com/wp-content/uploads/hero.jpg</wp:attachment_url>
    </item>
    <item>
      <title>Primary Menu Item</title>
      <wp:post_id>200</wp:post_id>
      <wp:post_name>menu-item</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>nav_menu_item</wp:post_type>
    </item>
  </channel>
</rss>`;

// ── Test scaffolding ─────────────────────────────────────────────

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-wp-test-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function readSchemaFile(filePath: string): unknown {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const match = raw.match(/export default ([\s\S]+);\s*$/);
  if (!match) throw new Error(`Schema file missing 'export default' shape: ${filePath}`);
  return JSON.parse(match[1]);
}

// ── M1-equivalent: output contract ───────────────────────────────

describe('pullWordpress — output contract', () => {
  it('writes the three expected pieces under the output directory', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    assert.ok(fs.existsSync(path.join(tmpDir, 'contentful-space.json')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'schemas')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'data', 'entries.ndjson')));
  });

  it('writes contentful-space.json with WP site metadata + sourceFormat', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR, source: 'test.xml' });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'contentful-space.json'), 'utf-8'));
    assert.equal(cfg.baseLocale, 'en');
    assert.deepEqual(cfg.locales, ['en']);
    assert.equal(cfg.source, 'test.xml');
    assert.equal(cfg.sourceFormat, 'wordpress-wxr');
    assert.equal(cfg.site.title, 'Test Site');
    assert.equal(cfg.site.url, 'https://example.com');
    assert.equal(cfg.site.language, 'en');
    assert.ok(!isNaN(Date.parse(cfg.pulledAt)));
  });

  it('honors --force-locale and --default-locale precedence', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR, forceLocale: 'es-MX' });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'contentful-space.json'), 'utf-8'));
    assert.equal(cfg.baseLocale, 'es-MX');
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    for (const line of lines) assert.equal(JSON.parse(line).locale, 'es-MX');
  });

  it('emits one .js schema per surviving content type, sorted', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    const schemaFiles = fs.readdirSync(path.join(tmpDir, 'schemas')).sort();
    // After defaults: author + category + tag + post + page survive.
    // Filtered: attachment, nav_menu_item.
    assert.deepEqual(schemaFiles, ['author.js', 'category.js', 'page.js', 'post.js', 'tag.js']);
  });

  it('emits schemas with the Contentful shape (id, name, fields[])', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    const postSchema = readSchemaFile(path.join(tmpDir, 'schemas', 'post.js')) as any;
    assert.equal(postSchema.id, 'post');
    assert.equal(postSchema.name, 'Post');
    assert.ok(Array.isArray(postSchema.fields));
    const ids = postSchema.fields.map((f: any) => f.id).sort();
    // skeleton commit: refs are still slug arrays, body is HTML string,
    // publishDate is ISO. Field set should at least include title/slug/body.
    assert.ok(ids.includes('title'));
    assert.ok(ids.includes('slug'));
    assert.ok(ids.includes('body'));
  });

  it('writes data/entries.ndjson with prefixed ids per type', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    const byId = Object.fromEntries(
      lines.map(l => {
        const e = JSON.parse(l);
        return [e.id, e.contentType];
      }),
    );
    // Posts/pages → wp_<postId>
    assert.equal(byId.wp_42, 'post');
    assert.equal(byId.wp_10, 'page');
    // Author → wp_author_<login>
    assert.equal(byId.wp_author_jdoe, 'author');
    // Category → wp_category_<slug>
    assert.equal(byId.wp_category_tech, 'category');
    // Tag → wp_tag_<slug>
    assert.equal(byId.wp_tag_javascript, 'tag');
  });

  it('filters attachments and nav_menu_item / wp_navigation by default', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    const types = lines.map(l => JSON.parse(l).contentType);
    assert.ok(!types.includes('attachment'), 'attachment should be filtered by default');
    assert.ok(!types.includes('nav_menu_item'), 'nav_menu_item should be filtered by default');
  });

  it('emits attachments as entries when includeAttachments is true', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR, includeAttachments: true });
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    const types = lines.map(l => JSON.parse(l).contentType);
    assert.ok(types.includes('attachment'));
  });

  it('returns site, schemas, documents, and warnings in memory', async () => {
    const result = await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    assert.equal(result.site.title, 'Test Site');
    assert.ok(result.schemas.length >= 4); // author + category + tag + post + page
    assert.ok(result.documents.length > 0);
    assert.ok(Array.isArray(result.warnings));
  });

  it('throws when neither `input` nor `inputContent` is provided', async () => {
    await assert.rejects(
      () => pullWordpress({ output: tmpDir }),
      /either `input` .+ or `inputContent` .+ is required/,
    );
  });
});

// ── commit 4: assets fixture ─────────────────────────────────────

const WXR_WITH_FEATURED_IMAGE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <title>Test</title>
    <link>https://example.com</link>
    <language>en</language>
    <item>
      <title>Hero Image</title>
      <wp:post_id>55</wp:post_id>
      <wp:post_name>hero</wp:post_name>
      <wp:status>inherit</wp:status>
      <wp:post_type>attachment</wp:post_type>
      <wp:attachment_url>https://example.com/wp-content/uploads/hero.jpg</wp:attachment_url>
    </item>
    <item>
      <title>Featured Post</title>
      <wp:post_id>42</wp:post_id>
      <wp:post_date_gmt>2024-01-01 12:00:00</wp:post_date_gmt>
      <wp:post_name>featured</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <content:encoded><![CDATA[<p>Content</p>]]></content:encoded>
      <excerpt:encoded><![CDATA[]]></excerpt:encoded>
      <wp:postmeta>
        <wp:meta_key>_thumbnail_id</wp:meta_key>
        <wp:meta_value><![CDATA[55]]></wp:meta_value>
      </wp:postmeta>
    </item>
  </channel>
</rss>`;

// ── commit 3: ref rewriting + linkContentType inference ──────────

describe('pullWordpress — refs (commit 3)', () => {
  it('rewrites post.author to a Link Entry pointing at wp_author_<login>', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    const post = lines.map(l => JSON.parse(l)).find(e => e.id === 'wp_42');
    assert.deepEqual(post.data.author, {
      sys: { type: 'Link', linkType: 'Entry', id: 'wp_author_jdoe' },
    });
  });

  it('rewrites post.categories / post.tags to arrays of Link Entry sys', async () => {
    await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    const post = fs
      .readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
      .find(e => e.id === 'wp_42');
    assert.deepEqual(post.data.categories, [
      { sys: { type: 'Link', linkType: 'Entry', id: 'wp_category_tech' } },
    ]);
    assert.deepEqual(post.data.tags, [
      { sys: { type: 'Link', linkType: 'Entry', id: 'wp_tag_javascript' } },
    ]);
  });

  it('adds linkContentType validations to post schema fields based on real refs', async () => {
    const result = await pullWordpress({ output: tmpDir, inputContent: MINIMAL_WXR });
    const postSchema = result.schemas.find(s => s.id === 'post')!;

    const author = postSchema.fields.find(f => f.id === 'author')!;
    assert.equal(author.type, 'Link');
    assert.equal(author.linkType, 'Entry');
    assert.deepEqual(author.validations?.[0]?.linkContentType, ['author']);

    const categories = postSchema.fields.find(f => f.id === 'categories')!;
    assert.equal(categories.type, 'Array');
    assert.equal(categories.items?.linkType, 'Entry');
    assert.deepEqual(categories.items?.validations?.[0]?.linkContentType, ['category']);

    const tags = postSchema.fields.find(f => f.id === 'tags')!;
    assert.deepEqual(tags.items?.validations?.[0]?.linkContentType, ['tag']);
  });
});

// ── commit 4: attachments → assets + featured_image → Link Asset ─

describe('pullWordpress — assets (commit 4)', () => {
  it('writes assets/assets.json with one entry per attachment', async () => {
    await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_FEATURED_IMAGE });
    const assetsPath = path.join(tmpDir, 'assets', 'assets.json');
    assert.ok(fs.existsSync(assetsPath));
    const assets = JSON.parse(fs.readFileSync(assetsPath, 'utf-8'));
    assert.equal(assets.length, 1);
    assert.deepEqual(assets[0], {
      id: 'wp_55',
      title: 'Hero Image',
      fileName: 'hero.jpg',
      contentType: 'image/jpeg',
      url: 'https://example.com/wp-content/uploads/hero.jpg',
      size: 0,
    });
  });

  it('drops attachments from entries.ndjson by default', async () => {
    await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_FEATURED_IMAGE });
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    assert.ok(!lines.some(l => JSON.parse(l).contentType === 'attachment'));
  });

  it('rewrites meta._thumbnail_id into a Link Asset sys on featuredImage', async () => {
    await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_FEATURED_IMAGE });
    const post = fs
      .readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
      .find(e => e.id === 'wp_42');
    assert.deepEqual(post.data.featuredImage, {
      sys: { type: 'Link', linkType: 'Asset', id: 'wp_55' },
    });
  });

  it('infers featuredImage as Link Asset in the post schema (via the shared shape detector)', async () => {
    const result = await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_FEATURED_IMAGE });
    const postSchema = result.schemas.find(s => s.id === 'post')!;
    const featured = postSchema.fields.find(f => f.id === 'featuredImage')!;
    assert.equal(featured.type, 'Link');
    assert.equal(featured.linkType, 'Asset');
  });

  it('still emits assets when --include-attachments is true (and re-adds entries)', async () => {
    const result = await pullWordpress({
      output: tmpDir,
      inputContent: WXR_WITH_FEATURED_IMAGE,
      includeAttachments: true,
    });
    // assets.json still written
    assert.ok(fs.existsSync(path.join(tmpDir, 'assets', 'assets.json')));
    // attachments back in entries.ndjson
    const lines = fs.readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8').trim().split('\n');
    assert.ok(lines.some(l => JSON.parse(l).contentType === 'attachment'));
    assert.equal(result.assets.length, 1);
  });

  it('returns the assets array in memory', async () => {
    const result = await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_FEATURED_IMAGE });
    assert.equal(result.assets.length, 1);
    assert.equal(result.assets[0].id, 'wp_55');
  });
});

// ── commit 6: Polylang multi-locale detection ────────────────────

const WXR_WITH_POLYLANG = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <title>Bilingual Site</title>
    <link>https://example.com</link>
    <language>en</language>
    <item>
      <title>Hello</title>
      <wp:post_id>100</wp:post_id>
      <wp:post_date_gmt>2024-01-01 12:00:00</wp:post_date_gmt>
      <wp:post_name>hello</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <content:encoded><![CDATA[<p>Hi</p>]]></content:encoded>
      <excerpt:encoded><![CDATA[]]></excerpt:encoded>
      <category domain="language" nicename="en"><![CDATA[English]]></category>
    </item>
    <item>
      <title>Bonjour</title>
      <wp:post_id>101</wp:post_id>
      <wp:post_date_gmt>2024-01-02 12:00:00</wp:post_date_gmt>
      <wp:post_name>bonjour</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <content:encoded><![CDATA[<p>Salut</p>]]></content:encoded>
      <excerpt:encoded><![CDATA[]]></excerpt:encoded>
      <category domain="language" nicename="fr"><![CDATA[Français]]></category>
    </item>
    <item>
      <title>Hola</title>
      <wp:post_id>102</wp:post_id>
      <wp:post_date_gmt>2024-01-03 12:00:00</wp:post_date_gmt>
      <wp:post_name>hola</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <content:encoded><![CDATA[<p>Hola</p>]]></content:encoded>
      <excerpt:encoded><![CDATA[]]></excerpt:encoded>
      <category domain="language" nicename="es"><![CDATA[Español]]></category>
    </item>
  </channel>
</rss>`;

describe('pullWordpress — Polylang multi-locale (commit 6)', () => {
  it('tags each post with its per-item language slug from the Polylang `language` taxonomy', async () => {
    await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_POLYLANG });
    const lines = fs
      .readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l));
    const byId = Object.fromEntries(lines.map(e => [e.id, e.locale]));
    assert.equal(byId.wp_100, 'en');
    assert.equal(byId.wp_101, 'fr');
    assert.equal(byId.wp_102, 'es');
  });

  it('reports all distinct locales in contentful-space.json', async () => {
    await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_POLYLANG });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'contentful-space.json'), 'utf-8'));
    assert.deepEqual(cfg.locales, ['en', 'es', 'fr']);
  });

  it('honors --force-locale even when Polylang tags are present (escape hatch)', async () => {
    await pullWordpress({ output: tmpDir, inputContent: WXR_WITH_POLYLANG, forceLocale: 'en-US' });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'contentful-space.json'), 'utf-8'));
    assert.equal(cfg.baseLocale, 'en-US');
    // forceLocale wins at the channel parse step — every doc gets 'en-US'.
    const lines = fs
      .readFileSync(path.join(tmpDir, 'data', 'entries.ndjson'), 'utf-8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l));
    for (const e of lines) assert.equal(e.locale, 'en-US');
  });
});
