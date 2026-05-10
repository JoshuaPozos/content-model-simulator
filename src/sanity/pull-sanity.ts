/**
 * Content Model Simulator — Sanity Pull Adapter
 *
 * Reads a Sanity dataset NDJSON export and writes the same output
 * shape as `pull` (Contentful) — `contentful-space.json`, `schemas/<id>.js`,
 * and `data/entries.ndjson` — so the rest of the pipeline (`simulate`,
 * `to-import`, `diff`) consumes the result unchanged.
 *
 * Zero-dependency. Reuses `parseSanity` / `parseSanityString` from
 * `sanity-reader.ts`.
 *
 * Status: M1 (skeleton + output contract). Schemas are emitted with
 * `fields: []` and a TODO description. Field-type inference lands in M2.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseSanity, parseSanityString } from './sanity-reader.js';
import type { SanityImageAsset } from './sanity-reader.js';
import { inferSchemas } from '../shared/schema-inference.js';
import type { InferenceWarning } from '../shared/schema-inference.js';
import { mapDocumentRefs } from './sanity-ref-mapper.js';
import { mapDocumentAssets, toAssetMetadata } from './sanity-asset-mapper.js';
import { detectLocales, expandDocumentsByLocale } from '../shared/locale-expander.js';
import type { ContentTypeDefinition, Document } from '../types.js';

// ── Public API ───────────────────────────────────────────────────

export interface PullSanityOptions {
  /** Path to the Sanity NDJSON export file. Required unless `inputContent` is provided. */
  input?: string;
  /** Output directory. Created recursively if missing. */
  output: string;
  /** Default locale to assign to entries (Contentful is locale-first). Defaults to `'en-US'`. */
  defaultLocale?: string;
  /** Include draft documents (`_id` prefixed with `drafts.`). Defaults to `false`. */
  includeDrafts?: boolean;
  /** Include `sanity.imageAsset` docs as regular entries (in addition to the separate assets array). Defaults to `false`. */
  includeAssets?: boolean;
  /** Optional label written to `contentful-space.json` describing the source. Defaults to the `input` path. */
  source?: string;
  /** Print progress lines to stdout. Defaults to `false`. */
  verbose?: boolean;
  /** Pass NDJSON content directly instead of reading from disk (used in tests). Takes precedence over `input`. */
  inputContent?: string;
}

export interface PullSanityResult {
  schemas: ContentTypeDefinition[];
  documents: Document[];
  assets: SanityImageAsset[];
  warnings: InferenceWarning[];
  output: string;
}

export async function pullSanity(options: PullSanityOptions): Promise<PullSanityResult> {
  const {
    input,
    output,
    defaultLocale = 'en-US',
    includeDrafts = false,
    includeAssets = false,
    verbose = false,
    source,
    inputContent,
  } = options;

  if (inputContent === undefined && !input) {
    throw new Error('pullSanity: either `input` (file path) or `inputContent` (NDJSON string) is required.');
  }

  // 1. Parse NDJSON — request RichText for Portable Text so the output is
  //    Contentful-shaped (rather than the legacy HTML string).
  const result = inputContent !== undefined
    ? parseSanityString(inputContent, { includeDrafts, includeAssets, portableText: 'richtext' })
    : parseSanity(input as string, { includeDrafts, includeAssets, portableText: 'richtext' });

  const { documents, assets } = result;
  const sourceLabel = source || input || '<inline>';
  if (verbose) {
    process.stdout.write(`  Read ${documents.length} document(s), ${assets.length} asset(s) from ${sourceLabel}\n`);
  }

  // 2. Map Sanity `_ref` refs to Contentful Entry-link shape and harvest
  //    the per-field set of target content types (used below for the
  //    `linkContentType` validation on the inferred Link fields).
  const { documents: refMappedDocs, linkTargets } = mapDocumentRefs(documents);

  // 3. Map Sanity image references (`{_type: 'image', asset: {_ref}}`) to
  //    the Contentful Link/Asset sys shape. The asset metadata is written
  //    to `<output>/assets/assets.json` for downstream tooling.
  const { documents: assetMappedDocs } = mapDocumentAssets(refMappedDocs, assets);

  // 4. Detect i18n shape `{en: …, es: …}` in field values, then fan each
  //    document out to one per locale (each field gets the locale-specific
  //    value, falling back to the base locale when missing).
  const { locales: detectedLocales, localizedFields } = detectLocales(assetMappedDocs);
  const effectiveLocales = detectedLocales.length > 0 ? detectedLocales : [defaultLocale];
  const effectiveBaseLocale = detectedLocales.includes(defaultLocale)
    ? defaultLocale
    : (effectiveLocales[0] || defaultLocale);
  const expandedDocs = expandDocumentsByLocale(
    assetMappedDocs,
    effectiveLocales,
    localizedFields,
    { baseLocale: effectiveBaseLocale },
  );

  // 5. Group expanded docs by content type for schema inference.
  const typeGroups = new Map<string, Document[]>();
  for (const d of expandedDocs) {
    const t = d.contentType;
    if (!typeGroups.has(t)) typeGroups.set(t, []);
    (typeGroups.get(t) as Document[]).push(d);
  }

  // 6. Infer schemas from the post-expansion `data` payloads (values are
  //    now scalar within each locale, so Symbol/Text/Date/etc. classify
  //    correctly). `linkTargets` + `localizedFields` add `linkContentType`
  //    validations and `localized: true` flags respectively.
  const samplesByType = new Map(
    [...typeGroups.entries()].map(([typeId, docs]) => [
      typeId,
      docs.map(d => (d.data || {}) as Record<string, unknown>),
    ]),
  );
  const { schemas, warnings } = inferSchemas(samplesByType, { linkTargets, localizedFields });

  if (verbose && warnings.length > 0) {
    process.stdout.write(`  ${warnings.length} inference warning(s):\n`);
    for (const w of warnings) {
      process.stdout.write(`    • [${w.contentTypeId}.${w.fieldId}] ${w.message}\n`);
    }
  }

  // 5. Write to disk.
  mkdirSync(output, { recursive: true });

  const localeConfig = {
    baseLocale: effectiveBaseLocale,
    locales: effectiveLocales,
    pulledAt: new Date().toISOString(),
    source: sourceLabel,
    sourceFormat: 'sanity-ndjson',
  };
  writeFileSync(
    join(output, 'contentful-space.json'),
    JSON.stringify(localeConfig, null, 2) + '\n',
    'utf-8',
  );

  const schemasDir = join(output, 'schemas');
  mkdirSync(schemasDir, { recursive: true });
  for (const schema of schemas) {
    const filePath = join(schemasDir, `${schema.id}.js`);
    const content = `/**\n * ${schema.name}\n * Pulled from Sanity (${sourceLabel})\n */\nexport default ${JSON.stringify(schema, null, 2)};\n`;
    writeFileSync(filePath, content, 'utf-8');
  }

  if (expandedDocs.length > 0) {
    const dataDir = join(output, 'data');
    mkdirSync(dataDir, { recursive: true });
    const ndjson = expandedDocs.map(d => JSON.stringify(d)).join('\n') + '\n';
    writeFileSync(join(dataDir, 'entries.ndjson'), ndjson, 'utf-8');
  }

  if (assets.length > 0) {
    const assetsDir = join(output, 'assets');
    mkdirSync(assetsDir, { recursive: true });
    const meta = toAssetMetadata(assets);
    writeFileSync(
      join(assetsDir, 'assets.json'),
      JSON.stringify(meta, null, 2) + '\n',
      'utf-8',
    );
  }

  if (verbose) {
    process.stdout.write(
      `  Wrote ${schemas.length} schema(s) + ${expandedDocs.length} entry/entries (${effectiveLocales.length} locale${effectiveLocales.length === 1 ? '' : 's'}) + ${assets.length} asset(s) to ${output}\n`,
    );
  }

  return { schemas, documents: expandedDocs, assets, warnings, output };
}
