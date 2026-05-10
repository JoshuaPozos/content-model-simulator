/**
 * Content Model Simulator — WordPress Pull Adapter (v0.6.1)
 *
 * Reads a WordPress WXR XML export and writes the same on-disk shape
 * that `cms-sim pull` produces for Contentful spaces, so the rest of
 * the pipeline (`simulate`, `to-import`, `diff`) consumes the result
 * unchanged.
 *
 * Zero-dependency. Reuses `parseWXR` from `wxr-reader.ts` for the XML
 * parsing and the shared `inferSchemas` / `detectLocales` /
 * `expandDocumentsByLocale` from `src/shared/` for the source-agnostic
 * passes.
 *
 * Status (commit 2 / 8): skeleton + output contract. References between
 * docs (`categories[]`, `tags[]`, `author`) are still emitted as raw
 * slug/login strings — ref → Link Entry rewriting lands in commit 3.
 * Attachments are filtered by default — proper asset linking lands in
 * commit 4. Gutenberg / classic HTML → RichText is commit 5.
 */

import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { parseWXR } from './wxr-reader.js';
import type { WXRSite } from './wxr-reader.js';
import { mapWordpressRefs } from './wp-ref-mapper.js';
import { mapWordpressAssets } from './wp-asset-mapper.js';
import type { WordpressAssetMeta } from './wp-asset-mapper.js';
import { mapWordpressBodies } from './wp-body-mapper.js';
import { inferSchemas } from '../shared/schema-inference.js';
import type { InferenceWarning } from '../shared/schema-inference.js';
import { detectLocales, expandDocumentsByLocale } from '../shared/locale-expander.js';
import type { ContentTypeDefinition, Document } from '../types.js';

// ── Public API ───────────────────────────────────────────────────

export interface PullWordpressOptions {
  /** Path to the WordPress WXR XML export. Required unless `inputContent` is provided. */
  input?: string;
  /** Output directory. Created recursively if missing. */
  output: string;
  /** Default locale tag used when the WXR doesn't carry a `<language>` and no
   *  locale plugin is detected. Defaults to the WXR's own `<language>` value, or
   *  `'en'` as final fallback. */
  defaultLocale?: string;
  /** Override the locale detected by `parseWXR`. */
  forceLocale?: string;
  /** WordPress post_types to include in addition to the defaults. */
  extraIncludeTypes?: string[];
  /** WordPress post_types to skip explicitly (merged with the default skip list). */
  skipTypes?: string[];
  /** Emit `attachment` documents as entries instead of filtering them. Commit 4
   *  will reshape attachments into the `assets/assets.json` index — until then,
   *  the default behavior is `false` (filter). */
  includeAttachments?: boolean;
  /** Label written to `contentful-space.json` describing the source. */
  source?: string;
  /** Print progress and inference warnings to stdout. */
  verbose?: boolean;
  /** Pass raw WXR XML content directly (used in tests). Takes precedence over `input`. */
  inputContent?: string;
}

export interface PullWordpressResult {
  schemas: ContentTypeDefinition[];
  documents: Document[];
  /** Asset metadata written to `<output>/assets/assets.json`. */
  assets: WordpressAssetMeta[];
  /** Site metadata as parsed from the WXR `<channel>` block. */
  site: WXRSite;
  /** Inference warnings (type conflicts, array-collapse fallbacks, etc.). */
  warnings: InferenceWarning[];
  output: string;
}

/** WordPress content types we never want as entries — Contentful has no
 *  equivalent. `attachment` is in here by default because commit 4 will
 *  handle assets separately (the user opts in via `--include-attachments`). */
const DEFAULT_SKIP_TYPES = new Set([
  'attachment',
  'nav_menu_item',
  'wp_navigation',
  'wp_template',
  'wp_template_part',
  'wp_global_styles',
  'wp_block',
  'oembed_cache',
  'customize_changeset',
  'custom_css',
  'revision',
]);

/** Stable id prefixes per WP content type. Predictable so the ref mapper
 *  (commit 3) can target them without needing a lookup at write time. */
function deriveId(doc: Document): string | undefined {
  const data = (doc.data || {}) as Record<string, unknown>;
  switch (doc.contentType) {
    case 'author': {
      const login = typeof data.login === 'string' ? data.login : doc.id;
      return login ? `wp_author_${sanitize(login)}` : undefined;
    }
    case 'category': {
      const slug = typeof data.slug === 'string' ? data.slug : doc.id;
      return slug ? `wp_category_${sanitize(slug)}` : undefined;
    }
    case 'tag': {
      const slug = typeof data.slug === 'string' ? data.slug : doc.id;
      return slug ? `wp_tag_${sanitize(slug)}` : undefined;
    }
    default:
      return doc.id ? `wp_${sanitize(doc.id)}` : undefined;
  }
}

function sanitize(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
}

export async function pullWordpress(options: PullWordpressOptions): Promise<PullWordpressResult> {
  const {
    input,
    output,
    defaultLocale,
    forceLocale,
    extraIncludeTypes = [],
    skipTypes = [],
    includeAttachments = false,
    source,
    verbose = false,
    inputContent,
  } = options;

  if (inputContent === undefined && !input) {
    throw new Error('pullWordpress: either `input` (file path) or `inputContent` (WXR XML string) is required.');
  }

  // 1. Parse WXR XML.
  const xml = inputContent !== undefined
    ? inputContent
    : await readFileText(input as string);

  // parseWXR expects a file path; parseWXRString handles raw content.
  // We import parseWXR (file path) but re-route through string when needed.
  const { parseWXRString } = await import('./wxr-reader.js');
  const result = inputContent !== undefined
    ? parseWXRString(xml, forceLocale ? { locale: forceLocale } : {})
    : parseWXR(input as string, forceLocale ? { locale: forceLocale } : {});

  const { site, documents } = result;
  if (verbose) {
    process.stdout.write(`  Read ${documents.length} document(s) from WXR (site: "${site.title}", language: ${site.language})\n`);
  }

  // 2. Determine the effective base locale.
  const wxrLocale = site.language ? site.language.split('-')[0] : null;
  const effectiveBaseLocale = forceLocale || defaultLocale || wxrLocale || 'en';

  // 3. Assign stable, prefixed ids on every doc BEFORE asset extraction so
  //    `wp_<postId>` aligns between an attachment's `assets.json` entry and
  //    any post's featuredImage Link Asset sys.
  const idAssignedRaw: Document[] = documents.map(d => {
    const id = deriveId(d) || d.id;
    return { ...d, id };
  });

  // 4. Extract attachments → assets.json and rewrite featured-image refs
  //    (`meta._thumbnail_id` → `featuredImage: Link Asset sys`). The
  //    attachment documents are pulled OUT of the doc stream here — they
  //    live in assets/ from now on, not in entries.ndjson, unless the user
  //    passes `--include-attachments` (step 5b re-adds them).
  const { documents: postAssetDocs, assets } = mapWordpressAssets(idAssignedRaw);

  // 5. Filter unwanted content types. `attachment` is in the default skip
  //    set; since asset extraction already dropped them, this is mostly a
  //    safety net + the place the user-supplied `--skip-types` is applied.
  const skipSet = new Set<string>([
    ...DEFAULT_SKIP_TYPES,
    ...skipTypes,
  ]);
  if (includeAttachments) skipSet.delete('attachment');
  let filteredDocs = postAssetDocs.filter(
    d => !skipSet.has(d.contentType) || extraIncludeTypes.includes(d.contentType),
  );

  // 5b. Re-add attachment documents as entries when the user opted in via
  //     `--include-attachments`. The assets metadata is still emitted.
  if (includeAttachments) {
    const attachmentDocs = idAssignedRaw.filter(d => d.contentType === 'attachment');
    filteredDocs = [...filteredDocs, ...attachmentDocs];
  }

  // 6. Rewrite cross-document entry references (post.author / categories[] /
  //    tags[] / category.parent) into Contentful Entry-link sys shapes, and
  //    harvest the per-(content type, field) set of target content types
  //    for the inference `linkContentType` derivation.
  const { documents: refMappedDocs, linkTargets } = mapWordpressRefs(filteredDocs);

  // 6b. Convert HTML body/excerpt fields to Contentful RichText documents.
  //     `parseWXR` has already stripped Gutenberg block comments, so this
  //     is uniform HTML → RichText regardless of editor.
  const bodyMappedDocs = mapWordpressBodies(refMappedDocs);

  // 7. Tag every doc with a locale. When Polylang is in play, `parseWXR`
  //    has already set `doc.locale` to the per-item language slug (via the
  //    `language` taxonomy on the item); otherwise we fall back to the
  //    effective base locale (channel `<language>` or user override).
  //    `--force-locale` is an explicit override: it wins over Polylang.
  const localizedDocs: Document[] = bodyMappedDocs.map(d => ({
    ...d,
    locale: forceLocale || d.locale || effectiveBaseLocale,
  }));

  // 8. Multi-locale detection has two sources for WP:
  //    (a) the shared value-shape detector — only fires when fields are
  //        `{en, es}`-shaped, which standard WP doesn't produce
  //    (b) per-document locale tags (set above from the Polylang
  //        `language` taxonomy) — collect those distinct slugs
  const { locales: detectedLocales, localizedFields } = detectLocales(localizedDocs);
  const docLocales = new Set<string>();
  for (const d of localizedDocs) {
    if (d.locale) docLocales.add(d.locale);
  }
  const allLocales = new Set<string>([...detectedLocales, ...docLocales]);
  const effectiveLocales = allLocales.size > 0
    ? [...allLocales].sort()
    : [effectiveBaseLocale];
  const expandedDocs = expandDocumentsByLocale(
    localizedDocs,
    effectiveLocales,
    localizedFields,
    { baseLocale: effectiveBaseLocale },
  );

  // 7. Group by content type and infer schemas.
  const typeGroups = new Map<string, Document[]>();
  for (const d of expandedDocs) {
    if (!typeGroups.has(d.contentType)) typeGroups.set(d.contentType, []);
    (typeGroups.get(d.contentType) as Document[]).push(d);
  }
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

  // 8. Write to disk.
  mkdirSync(output, { recursive: true });

  const sourceLabel = source || input || '<inline>';
  const localeConfig = {
    baseLocale: effectiveBaseLocale,
    locales: effectiveLocales,
    pulledAt: new Date().toISOString(),
    source: sourceLabel,
    sourceFormat: 'wordpress-wxr',
    site: {
      title: site.title,
      url: site.url,
      language: site.language,
    },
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
    const content = `/**\n * ${schema.name}\n * Pulled from WordPress (${sourceLabel})\n */\nexport default ${JSON.stringify(schema, null, 2)};\n`;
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
    writeFileSync(
      join(assetsDir, 'assets.json'),
      JSON.stringify(assets, null, 2) + '\n',
      'utf-8',
    );
  }

  if (verbose) {
    process.stdout.write(
      `  Wrote ${schemas.length} schema(s) + ${expandedDocs.length} entry/entries (${effectiveLocales.length} locale${effectiveLocales.length === 1 ? '' : 's'}) + ${assets.length} asset(s) to ${output}\n`,
    );
  }

  return { schemas, documents: expandedDocs, assets, site, warnings, output: resolve(output) };
}

// ── Helpers ──────────────────────────────────────────────────────

async function readFileText(filePath: string): Promise<string> {
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) {
    throw new Error(`pullWordpress: WXR file not found: ${resolved}`);
  }
  const fs = await import('node:fs/promises');
  return fs.readFile(resolved, 'utf-8');
}
