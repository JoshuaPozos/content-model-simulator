import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Joi from 'joi';
import { toContentfulImport } from './to-import.js';
import type {
  SimulationReport,
  ContentTypeDefinition,
  Entry,
  Asset,
} from '../types.js';

// ─────────────────────────────────────────────────────────────────────
// Schema validator — verbatim copy of `payloadSchema` from
// contentful-import@10.0.4 (lib/utils/schema.ts, bundled into
// node_modules/contentful-import/dist/index.mjs:1095-1103). If the
// upstream schema changes when bumping contentful-import, refresh this
// block. Kept inline so the test is self-contained and the gate is
// auditable in one place.
// ─────────────────────────────────────────────────────────────────────

const entrySchema = {
  sys: Joi.object(),
  fields: Joi.object(),
};
const contentTypeSchema = {
  sys: Joi.object(),
  fields: Joi.array()
    .required()
    .items(
      Joi.object().keys({
        id: Joi.string().required(),
        name: Joi.string().required(),
        type: Joi.string()
          .required()
          .regex(/^Symbol|Text|Integer|Number|Date|Object|Boolean|Array|Link|Location$/),
        validations: Joi.array(),
        disabled: Joi.boolean(),
        omitted: Joi.boolean(),
        required: Joi.boolean(),
        localized: Joi.boolean(),
        linkType: Joi.string().when('type', {
          is: 'Link',
          then: Joi.string().regex(/^Asset|Entry$/),
          otherwise: Joi.forbidden(),
        }),
      }),
    ),
};
const assetSchema = {
  sys: Joi.object(),
  fields: Joi.object({
    file: Joi.object()
      .pattern(
        /.+/,
        Joi.object({
          url: Joi.string().required(),
          details: Joi.object({
            size: Joi.number(),
            image: Joi.object({ width: Joi.number(), height: Joi.number() }),
          }),
          fileName: Joi.string().required(),
          contentType: Joi.string().required(),
        }),
      )
      .required(),
  }).required(),
};
const localeSchema = {
  name: Joi.string().required(),
  internal_code: Joi.string(),
  code: Joi.string().required(),
  fallbackCode: Joi.string().allow(null),
  default: Joi.boolean(),
  contentManagementApi: Joi.boolean(),
  contentDeliveryApi: Joi.boolean(),
  optional: Joi.boolean(),
  sys: Joi.object(),
};
const payloadSchema = Joi.object({
  entries: Joi.array().items(entrySchema),
  contentTypes: Joi.array().items(contentTypeSchema),
  assets: Joi.array().items(assetSchema),
  locales: Joi.array().items(localeSchema),
  editorInterfaces: Joi.array(),
  tags: Joi.array(),
  webhooks: Joi.array(),
});

function assertPayload(payload: unknown): void {
  const result = payloadSchema.validate(payload, {
    allowUnknown: true,
    abortEarly: false,
  });
  if (result.error) {
    throw new Error(
      `contentful-import schema validation failed:\n${JSON.stringify(result.error.details, null, 2)}`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────────────────────────────

function blogPostSchema(): ContentTypeDefinition {
  return {
    id: 'blogPost',
    name: 'Blog Post',
    description: 'A blog entry',
    displayField: 'title',
    fields: [
      { id: 'title', name: 'Title', type: 'Symbol', required: true, localized: true },
      { id: 'body', name: 'Body', type: 'RichText', required: false, localized: true },
      { id: 'author', name: 'Author', type: 'Link', linkType: 'Entry', required: false },
      {
        id: 'tags',
        name: 'Tags',
        type: 'Array',
        items: { type: 'Symbol' },
        validations: [{ size: { min: 0, max: 10 } } as never],
      },
      {
        id: 'heroImage',
        name: 'Hero Image',
        type: 'Link',
        linkType: 'Asset',
      },
    ],
  };
}

function authorSchema(): ContentTypeDefinition {
  return {
    id: 'author',
    name: 'Author',
    fields: [
      { id: 'name', name: 'Name', type: 'Symbol', required: true },
    ],
  };
}

function blogPostEntry(): Entry {
  return {
    id: 'entry-blog-1',
    contentType: 'blogPost',
    locales: ['en-US', 'es-MX'],
    sourceId: 'src-1',
    sourcePath: '/posts/hello',
    sourceType: 'post',
    fields: {
      title: { 'en-US': 'Hello', 'es-MX': 'Hola' },
      body: {
        'en-US': { nodeType: 'document', data: {}, content: [] },
        'es-MX': { nodeType: 'document', data: {}, content: [] },
      },
      author: {
        'en-US': { sys: { type: 'Link', linkType: 'Entry', id: 'entry-author-1' } },
      },
      tags: { 'en-US': ['javascript', 'contentful'] },
      heroImage: {
        'en-US': { sys: { type: 'Link', linkType: 'Asset', id: 'asset-hero' } },
      },
    },
    linkedEntryIds: ['entry-author-1'],
    linkedAssetIds: ['asset-hero'],
  };
}

function authorEntry(): Entry {
  return {
    id: 'entry-author-1',
    contentType: 'author',
    locales: ['en-US'],
    sourceId: null,
    sourcePath: null,
    sourceType: 'author',
    fields: {
      name: { 'en-US': 'Jane Doe' },
    },
    linkedEntryIds: [],
    linkedAssetIds: [],
  };
}

function heroAsset(): Asset {
  return {
    id: 'asset-hero',
    title: 'Hero Image',
    file: {
      url: '//images.example.com/hero.jpg',
      contentType: 'image/jpeg',
      fileName: 'hero.jpg',
    },
  };
}

function makeReport(overrides: Partial<SimulationReport> = {}): SimulationReport {
  return {
    page: 'test',
    timestamp: '2026-05-05T00:00:00.000Z',
    baseLocale: 'en-US',
    locales: ['en-US', 'es-MX'],
    contentTypes: {},
    entries: [blogPostEntry(), authorEntry()],
    assets: [heroAsset()],
    pageEntry: null,
    errors: [],
    warnings: [],
    stats: {
      totalEntries: 2,
      totalComponents: 0,
      totalAssets: 1,
      totalCTs: 2,
      totalLocales: 2,
      totalErrors: 0,
      totalWarnings: 0,
    },
    ...overrides,
  };
}

function makeSchemas(): Record<string, ContentTypeDefinition> {
  return { blogPost: blogPostSchema(), author: authorSchema() };
}

// ─────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────

describe('toContentfulImport — payload validates against contentful-import schema', () => {
  it('produces a payload that passes assertPayload', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    assert.doesNotThrow(() => assertPayload(payload));
  });

  it('produces valid payload with publish=true', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas(), { publish: true });
    assert.doesNotThrow(() => assertPayload(payload));
  });

  it('passes schema with custom space and environment', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas(), {
      spaceId: 'abc123',
      environment: 'staging',
    });
    assert.doesNotThrow(() => assertPayload(payload));
  });
});

describe('toContentfulImport — validation gate', () => {
  it('throws when report has errors', () => {
    const report = makeReport({
      errors: [{ type: 'REQUIRED_FIELD_MISSING', message: 'title is required' }],
    });
    assert.throws(
      () => toContentfulImport(report, makeSchemas()),
      /Refusing to export.*1 error/,
    );
  });

  it('exports anyway when allowErrors=true', () => {
    const report = makeReport({
      errors: [{ type: 'X', message: 'y' }],
    });
    assert.doesNotThrow(() =>
      toContentfulImport(report, makeSchemas(), { allowErrors: true }),
    );
  });

  it('does not throw on warnings', () => {
    const report = makeReport({
      warnings: [{ type: 'NULL_FIELD' }],
    });
    assert.doesNotThrow(() => toContentfulImport(report, makeSchemas()));
  });
});

describe('toContentfulImport — content types', () => {
  it('emits one content type per schema', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    assert.equal(payload.contentTypes.length, 2);
    const ids = payload.contentTypes.map((ct) => ct.sys.id).sort();
    assert.deepEqual(ids, ['author', 'blogPost']);
  });

  it('preserves displayField, name, description', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const blog = payload.contentTypes.find((ct) => ct.sys.id === 'blogPost')!;
    assert.equal(blog.name, 'Blog Post');
    assert.equal(blog.description, 'A blog entry');
    assert.equal(blog.displayField, 'title');
  });

  it('always emits content types as published (CTs cannot be drafts)', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas(), { publish: false });
    for (const ct of payload.contentTypes) {
      assert.ok(ct.sys.publishedVersion, 'CT should have publishedVersion');
    }
  });

  it('preserves field validations and items', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const blog = payload.contentTypes.find((ct) => ct.sys.id === 'blogPost')!;
    const tagsField = blog.fields.find((f) => f.id === 'tags')!;
    assert.equal(tagsField.type, 'Array');
    assert.deepEqual(tagsField.items, { type: 'Symbol' });
    assert.ok(Array.isArray(tagsField.validations) && tagsField.validations.length > 0);
  });

  it('emits linkType only when type=Link (per Contentful schema)', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const blog = payload.contentTypes.find((ct) => ct.sys.id === 'blogPost')!;
    const titleField = blog.fields.find((f) => f.id === 'title')!;
    assert.equal(titleField.linkType, undefined);
    const authorField = blog.fields.find((f) => f.id === 'author')!;
    assert.equal(authorField.linkType, 'Entry');
  });
});

describe('toContentfulImport — entries', () => {
  it('wraps entry id in sys + adds contentType link', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const entry = payload.entries.find((e) => e.sys.id === 'entry-blog-1')!;
    assert.equal(entry.sys.type, 'Entry');
    assert.deepEqual(entry.sys.contentType, {
      sys: { type: 'Link', linkType: 'ContentType', id: 'blogPost' },
    });
  });

  it('preserves locale-wrapped fields as-is', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const entry = payload.entries.find((e) => e.sys.id === 'entry-blog-1')!;
    assert.deepEqual(entry.fields.title, { 'en-US': 'Hello', 'es-MX': 'Hola' });
  });

  it('passes through Link references unchanged (already in {sys:{...}} shape)', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const entry = payload.entries.find((e) => e.sys.id === 'entry-blog-1')!;
    assert.deepEqual(entry.fields.author!['en-US'], {
      sys: { type: 'Link', linkType: 'Entry', id: 'entry-author-1' },
    });
    assert.deepEqual(entry.fields.heroImage!['en-US'], {
      sys: { type: 'Link', linkType: 'Asset', id: 'asset-hero' },
    });
  });

  it('omits publishedVersion by default (entries are draft)', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    for (const entry of payload.entries) {
      assert.equal(entry.sys.publishedVersion, undefined);
      assert.equal(entry.sys.publishedAt, undefined);
    }
  });

  it('sets publishedVersion when publish=true', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas(), { publish: true });
    for (const entry of payload.entries) {
      assert.ok(entry.sys.publishedVersion, `entry ${entry.sys.id} missing publishedVersion`);
      assert.ok(entry.sys.publishedAt);
    }
  });
});

describe('toContentfulImport — assets', () => {
  it('wraps title and file in baseLocale map', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const asset = payload.assets[0]!;
    assert.deepEqual(asset.fields.title, { 'en-US': 'Hero Image' });
    assert.equal(asset.fields.file['en-US']?.url, '//images.example.com/hero.jpg');
    assert.equal(asset.fields.file['en-US']?.fileName, 'hero.jpg');
    assert.equal(asset.fields.file['en-US']?.contentType, 'image/jpeg');
  });

  it('falls back to asset.url when asset.file is missing', () => {
    const report = makeReport({
      assets: [{ id: 'asset-bare', title: 'Bare', url: 'https://x.com/a/b/pic.png?v=1' }],
    });
    const payload = toContentfulImport(report, makeSchemas());
    const file = payload.assets[0]!.fields.file['en-US']!;
    assert.equal(file.url, 'https://x.com/a/b/pic.png?v=1');
    assert.equal(file.fileName, 'pic.png');
    assert.equal(file.contentType, 'application/octet-stream');
  });
});

describe('toContentfulImport — locales', () => {
  it('emits one locale per report.locales, marks default correctly', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    assert.equal(payload.locales.length, 2);
    const en = payload.locales.find((l) => l.code === 'en-US')!;
    const es = payload.locales.find((l) => l.code === 'es-MX')!;
    assert.equal(en.default, true);
    assert.equal(es.default, false);
  });
});

describe('toContentfulImport — sys metadata', () => {
  it('uses default placeholder space/environment', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas());
    const entry = payload.entries[0]!;
    assert.equal(entry.sys.space.sys.id, '__simulation__');
    assert.equal(entry.sys.environment.sys.id, 'master');
  });

  it('honors custom spaceId and environment', () => {
    const payload = toContentfulImport(makeReport(), makeSchemas(), {
      spaceId: 'real-space',
      environment: 'staging',
    });
    const entry = payload.entries[0]!;
    assert.equal(entry.sys.space.sys.id, 'real-space');
    assert.equal(entry.sys.environment.sys.id, 'staging');
  });
});
