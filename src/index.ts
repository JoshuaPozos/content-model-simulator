/**
 * content-model-simulator — Public API
 *
 * Everything users need when requiring the package programmatically.
 */

// ── Types ────────────────────────────────────────────────────────
export type {
  ContentfulFieldType,
  LinkType,
  ContentTypeFieldItems,
  Validation,
  ContentTypeField,
  ContentTypeDefinition,
  Document,
  ContentLink,
  EntryFields,
  Entry,
  Asset,
  ReportContentType,
  PageEntry,
  SimulationReport,
  ReportIssue,
  ReportStats,
  TransformFunction,
  TransformOptions,
  TransformedEntry,
  SimulateConfig,
  SimulateOptions,
  FieldGroupConfig,
  SchemaLike,
  SchemaInput,
  TransformerLike,
  PullOptions,
  PullResult,
  MockDataOptions,
  MockDataResult,
  AppConfig,
  ReadOptions,
  WriteOptions,
  WriteResult,
  ExtractAssetsOptions,
  ExtractAssetsResult,
  ExtractNestedOptions,
  ExtractNestedResult,
  TerminalColors,
} from './types.js';

export type {
  ChangeKind,
  FieldChange,
  ContentTypeChange,
  SchemaDiffResult,
} from './core/schema-diff.js';

export type {
  EntryCountChange,
  IssueDiff,
  StatDelta,
  ReportDiffResult,
} from './core/report-diff.js';

// ── Core ─────────────────────────────────────────────────────────
export { simulate } from './core/simulator.js';
export { readDocuments, readDocumentsSync, readDocumentsStream, filterByContentType, filterByLocale, filterByPath, getDocumentStats } from './core/reader.js';
export { SchemaRegistry } from './core/schema-registry.js';
export { validateEntry, validateAll } from './core/validator.js';
export { generateMockData } from './core/mock-generator.js';
export { diffSchemas, formatDiff } from './core/schema-diff.js';
export { diffReports, formatReportDiff } from './core/report-diff.js';

// ── Transform ────────────────────────────────────────────────────
export { transformGeneric, TransformerRegistry } from './transform/transformer.js';
export { generateEntryId, simpleHash, extractSelectKey, isImageObject, extractImageUrl, createLink, isLink } from './transform/helpers.js';
export { htmlToRichText, looksLikeHTML, isRichTextDocument } from './transform/rich-text.js';
export type { RichTextDocument, RichTextNode } from './transform/rich-text.js';

// ── Extract ──────────────────────────────────────────────────────
export { extractAssets, linkAssets } from './extract/assets.js';
export { extractNestedObjects } from './extract/nested-objects.js';

// ── Output ───────────────────────────────────────────────────────
export { generateContentBrowserHTML } from './output/content-browser.js';
export type { BrowserHTMLOptions } from './output/content-browser.js';
export { generateModelGraphHTML } from './output/model-graph.js';
export type { GraphHTMLOptions } from './output/model-graph.js';
export { writeReport } from './output/json-writer.js';
export { generateDiffHTML } from './output/diff-html.js';
export type { DiffHTMLOptions } from './output/diff-html.js';

// ── Contentful ───────────────────────────────────────────────────
export { pull } from './contentful/pull.js';
export { fromMigration, fromMigrations, writeMigrationSchemas, discoverMigrationFiles, MigrationMock } from './contentful/migration-adapter.js';
export type { FromMigrationsOptions, FromMigrationsResult } from './contentful/migration-adapter.js';
export { toContentfulImport } from './contentful/to-import.js';
export type {
  ToImportOptions,
  ContentfulImportPayload,
  ImportContentType,
  ImportContentTypeField,
  ImportEntry,
  ImportAsset,
  ImportAssetFile,
  ImportLocale,
} from './contentful/to-import.js';

// ── WordPress ────────────────────────────────────────────────────
export { readWXR, parseWXR, parseWXRString, stripGutenbergComments } from './wordpress/wxr-reader.js';
export type { WXRReadOptions, WXRSite, WXRResult } from './wordpress/wxr-reader.js';
export { analyzeWXR, generateScaffold, scaffoldFromWXR } from './wordpress/wxr-scaffold.js';
export type { ScaffoldAnalysis, AnalyzedContentType, AnalyzedField, ScaffoldOptions, ScaffoldOutput } from './wordpress/wxr-scaffold.js';
export { pullWordpress } from './wordpress/pull-wordpress.js';
export type { PullWordpressOptions, PullWordpressResult } from './wordpress/pull-wordpress.js';
export { mapWordpressRefs } from './wordpress/wp-ref-mapper.js';
export type { WordpressRefMapResult } from './wordpress/wp-ref-mapper.js';
export { mapWordpressAssets } from './wordpress/wp-asset-mapper.js';
export type { WordpressAssetMeta, WordpressAssetMapResult } from './wordpress/wp-asset-mapper.js';
export { mapWordpressBodies } from './wordpress/wp-body-mapper.js';

// ── Shared (source-agnostic pull plumbing) ──────────────────────
export { inferSchemas } from './shared/schema-inference.js';
export type { InferenceWarning, InferenceResult, InferenceOptions, DocumentSamplesByType } from './shared/schema-inference.js';
export { detectLocales, expandDocumentsByLocale } from './shared/locale-expander.js';
export type { LocaleDetectionResult, ExpandOptions as LocaleExpandOptions } from './shared/locale-expander.js';

// ── Sanity ───────────────────────────────────────────────────────
export { readSanity, parseSanity, parseSanityString, portableTextToHTML, isSanityNDJSON } from './sanity/sanity-reader.js';
export type { SanityReadOptions, SanityImageAsset, SanityResult } from './sanity/sanity-reader.js';
export { portableTextToRichText, isPortableText } from './sanity/portable-text-to-richtext.js';
export type { RichTextWarning, RichTextResult } from './sanity/portable-text-to-richtext.js';
export { pullSanity } from './sanity/pull-sanity.js';
export type { PullSanityOptions, PullSanityResult } from './sanity/pull-sanity.js';
export { mapRefsToContentful, mapDocumentRefs } from './sanity/sanity-ref-mapper.js';
export type { RefMapResult } from './sanity/sanity-ref-mapper.js';
export { buildAssetUrlMap, mapImageRefsToLinks, mapDocumentAssets, toAssetMetadata } from './sanity/sanity-asset-mapper.js';
export type { AssetMapResult, PullSanityAssetMeta } from './sanity/sanity-asset-mapper.js';
