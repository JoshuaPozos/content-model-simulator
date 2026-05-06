/**
 * Content Model Simulator — Contentful Import Exporter
 *
 * Converts a SimulationReport (plus the original schemas) into a JSON
 * payload that the official `contentful-import` CLI can consume.
 *
 * This is a pure transformation: no network, no filesystem. The CLI
 * subcommand wraps this function to read from a simulation output dir
 * and write the result to disk.
 *
 * Scope (v0.4.0):
 *   - contentTypes, entries, assets, locales
 *   - Editor interfaces are intentionally omitted — Contentful auto-creates
 *     defaults server-side, and including them adds complexity without value
 *     for a simulator round-trip.
 *   - Tags, roles, webhooks are out of scope.
 *
 * Publish state:
 *   - `contentful-import` treats `sys.publishedVersion` as a truthy flag
 *     meaning "publish this entity after import" (numeric value is ignored).
 *   - We default to draft (no `publishedVersion`) because the simulator has
 *     no notion of publish state. Pass `{ publish: true }` to mark every
 *     entry/asset as published on import. Content types are always emitted
 *     as published — they can't be drafts in Contentful.
 *
 * Validation gate:
 *   - Throws if `report.errors.length > 0` unless `{ allowErrors: true }`.
 *     Keeps the bridge between simulation and migration honest: don't ship
 *     a model the simulator already flagged as broken.
 */

import type {
  SimulationReport,
  ContentTypeDefinition,
  Entry,
  Asset,
  SchemaInput,
} from '../types.js';

// ── Public types ─────────────────────────────────────────────────────

export interface ToImportOptions {
  /** Placeholder space ID used in `sys.space`. Default: `__simulation__`. */
  spaceId?: string;
  /** Placeholder environment ID used in `sys.environment`. Default: `master`. */
  environment?: string;
  /** Mark every entry and asset as published on import. Default: false (draft). */
  publish?: boolean;
  /** Skip the `report.errors > 0` gate. Default: false (throws on errors). */
  allowErrors?: boolean;
}

export interface ContentfulImportPayload {
  contentTypes: ImportContentType[];
  entries: ImportEntry[];
  assets: ImportAsset[];
  locales: ImportLocale[];
}

interface SpaceLink {
  sys: { type: 'Link'; linkType: 'Space'; id: string };
}
interface EnvironmentLink {
  sys: { type: 'Link'; linkType: 'Environment'; id: string };
}
interface ContentTypeLink {
  sys: { type: 'Link'; linkType: 'ContentType'; id: string };
}

interface ImportSysBase {
  id: string;
  type: string;
  space: SpaceLink;
  environment: EnvironmentLink;
  createdAt: string;
  updatedAt: string;
  version: number;
  publishedVersion?: number;
  publishedAt?: string;
  firstPublishedAt?: string;
}

export interface ImportContentType {
  sys: ImportSysBase;
  name: string;
  description?: string;
  displayField: string | null;
  fields: ImportContentTypeField[];
}

export interface ImportContentTypeField {
  id: string;
  name: string;
  type: string;
  linkType?: string;
  items?: unknown;
  required: boolean;
  localized: boolean;
  disabled?: boolean;
  omitted?: boolean;
  validations?: unknown[];
  defaultValue?: unknown;
}

export interface ImportEntry {
  sys: ImportSysBase & { contentType: ContentTypeLink };
  fields: Record<string, Record<string, unknown>>;
}

export interface ImportAsset {
  sys: ImportSysBase;
  fields: {
    title: Record<string, string>;
    description?: Record<string, string>;
    file: Record<string, ImportAssetFile>;
  };
}

export interface ImportAssetFile {
  url?: string;
  upload?: string;
  fileName: string;
  contentType: string;
  details?: { size?: number };
}

export interface ImportLocale {
  sys: { id: string; type: 'Locale'; version: number };
  name: string;
  code: string;
  default: boolean;
  fallbackCode: string | null;
  contentManagementApi: boolean;
  contentDeliveryApi: boolean;
  optional: boolean;
}

// ── Main entry point ─────────────────────────────────────────────────

export function toContentfulImport(
  report: SimulationReport,
  schemas: SchemaInput,
  options: ToImportOptions = {},
): ContentfulImportPayload {
  if (!options.allowErrors && report.errors.length > 0) {
    throw new Error(
      `Refusing to export: simulation has ${report.errors.length} error(s). ` +
        `Fix them, or pass { allowErrors: true } to override.`,
    );
  }

  const ctx: BuildCtx = {
    spaceId: options.spaceId ?? '__simulation__',
    environment: options.environment ?? 'master',
    publish: options.publish ?? false,
    now: new Date().toISOString(),
  };

  const schemaMap = resolveSchemas(schemas);

  return {
    contentTypes: Object.values(schemaMap).map((ct) => buildContentType(ct, ctx)),
    entries: report.entries.map((entry) => buildEntry(entry, ctx)),
    assets: report.assets.map((asset) => buildAsset(asset, report.baseLocale, ctx)),
    locales: report.locales.map((code, i) =>
      buildLocale(code, code === report.baseLocale, i),
    ),
  };
}

// ── Internals ────────────────────────────────────────────────────────

interface BuildCtx {
  spaceId: string;
  environment: string;
  publish: boolean;
  now: string;
}

function resolveSchemas(input: SchemaInput): Record<string, ContentTypeDefinition> {
  const maybeRegistry = input as { getAll?: () => Record<string, ContentTypeDefinition> };
  if (typeof maybeRegistry.getAll === 'function') {
    return maybeRegistry.getAll();
  }
  return input as Record<string, ContentTypeDefinition>;
}

function makeSys(
  id: string,
  type: string,
  ctx: BuildCtx,
  publish: boolean,
): ImportSysBase {
  const sys: ImportSysBase = {
    id,
    type,
    space: { sys: { type: 'Link', linkType: 'Space', id: ctx.spaceId } },
    environment: { sys: { type: 'Link', linkType: 'Environment', id: ctx.environment } },
    createdAt: ctx.now,
    updatedAt: ctx.now,
    version: 1,
  };
  if (publish) {
    sys.publishedVersion = 1;
    sys.publishedAt = ctx.now;
    sys.firstPublishedAt = ctx.now;
  }
  return sys;
}

function buildContentType(ct: ContentTypeDefinition, ctx: BuildCtx): ImportContentType {
  return {
    sys: makeSys(ct.id, 'ContentType', ctx, true),
    name: ct.name,
    ...(ct.description ? { description: ct.description } : {}),
    displayField: ct.displayField ?? null,
    fields: ct.fields.map((f) => {
      const out: ImportContentTypeField = {
        id: f.id,
        name: f.name,
        type: f.type,
        required: f.required ?? false,
        localized: f.localized ?? false,
      };
      if (f.linkType) out.linkType = f.linkType;
      if (f.items) out.items = f.items;
      if (f.disabled) out.disabled = true;
      if (f.omitted) out.omitted = true;
      if (f.validations && f.validations.length > 0) out.validations = f.validations;
      if (f.defaultValue !== undefined) out.defaultValue = f.defaultValue;
      return out;
    }),
  };
}

function buildEntry(entry: Entry, ctx: BuildCtx): ImportEntry {
  return {
    sys: {
      ...makeSys(entry.id, 'Entry', ctx, ctx.publish),
      contentType: {
        sys: { type: 'Link', linkType: 'ContentType', id: entry.contentType },
      },
    },
    fields: entry.fields,
  };
}

function buildAsset(asset: Asset, baseLocale: string, ctx: BuildCtx): ImportAsset {
  const file = resolveAssetFile(asset);
  return {
    sys: makeSys(asset.id, 'Asset', ctx, ctx.publish),
    fields: {
      title: { [baseLocale]: asset.title },
      file: { [baseLocale]: file },
    },
  };
}

function resolveAssetFile(asset: Asset): ImportAssetFile {
  if (asset.file) {
    return {
      url: asset.file.url,
      contentType: asset.file.contentType,
      fileName: asset.file.fileName,
    };
  }
  const url = asset.url ?? '';
  return {
    url,
    fileName: basenameFromUrl(url) || asset.id,
    contentType: 'application/octet-stream',
  };
}

function basenameFromUrl(url: string): string {
  if (!url) return '';
  const noQuery = url.split('?')[0]!;
  const segments = noQuery.split('/');
  return segments[segments.length - 1] ?? '';
}

function buildLocale(code: string, isDefault: boolean, index: number): ImportLocale {
  return {
    sys: { id: `locale-${index}-${code}`, type: 'Locale', version: 1 },
    name: code,
    code,
    default: isDefault,
    fallbackCode: null,
    contentManagementApi: true,
    contentDeliveryApi: true,
    optional: false,
  };
}
