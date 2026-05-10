# Changelog

All notable changes to `content-model-simulator` are documented here.

## [Unreleased]

### Added
- **`cms-sim pull-wordpress`** — new CLI subcommand and public `pullWordpress()` API that convert a WordPress WXR XML export (from wp-admin → Tools → Export → All content) into the same on-disk shape as `cms-sim pull` for Contentful spaces: `contentful-space.json` + `schemas/<type>.js` + `data/entries.ndjson`. Reuses `parseWXR` for parsing and the shared `inferSchemas` / `detectLocales` / `expandDocumentsByLocale` from `src/shared/`. Flags: `--input` (required), `--output` (default `./wordpress-export`), `--default-locale`, `--force-locale`, `--include-attachments`, `--skip-types=<csv>`, `--source`, `--verbose`. Stable id prefixes per content type: `wp_<postId>` for posts/pages, `wp_author_<login>`, `wp_category_<slug>`, `wp_tag_<slug>` — so cross-document refs have predictable targets. Default skip set drops `nav_menu_item` / `wp_navigation` / `wp_template` / `wp_template_part` / `wp_global_styles` / `wp_block` / `oembed_cache` / `customize_changeset` / `custom_css` / `revision` / `attachment` (the last opts back in via `--include-attachments` and will be reshaped into `assets/assets.json` in a follow-up commit). **Status:** skeleton + ref rewriting shipped; asset linking, Gutenberg/Classic HTML → RichText, and Polylang locale detection land in follow-up commits.
- **10 unit tests** for `pullWordpress` covering: three pieces written, `contentful-space.json` shape with WP site metadata + `sourceFormat: 'wordpress-wxr'`, `--force-locale` precedence, one schema per surviving content type sorted, Contentful schema shape with `id` / `name` / `fields[]`, prefixed-id assignment across post / page / author / category / tag, default skip set (attachments + nav_menu_item filtered), `--include-attachments` opt-in, in-memory return shape, missing-input error.
- **`mapWordpressRefs(documents)`** — pure transform in `src/wordpress/wp-ref-mapper.ts`. Rewrites every WordPress cross-document reference into a Contentful Entry-link sys shape: `post.author` (login) → `Link Entry pointing at wp_author_<login>`; `post.categories[]` (slugs) → `Array<Link Entry>` pointing at `wp_category_<slug>`; `post.tags[]` (slugs) → `Array<Link Entry>` pointing at `wp_tag_<slug>`; `category.parent` (slug) → self-referential `Link Entry`. Returns the rewritten documents plus a `linkTargets` map (`contentTypeId.fieldId` → set of resolved target content types) which the shared `inferSchemas` consumes to attach real `linkContentType` validations to Link fields and `Array<Link Entry>.items`. Orphan refs (target id missing from the corpus, e.g., a post tagged with a slug whose `<wp:term>` block was filtered) stay rewritten as dangling links — they just don't pollute the validation list. `pullWordpress` runs the mapper between id assignment and schema inference. **+14 unit tests** (3 in `pull-wordpress.test.ts` end-to-end + 11 in `wp-ref-mapper.test.ts`).

### Changed (breaking, pre-1.0.0)
- **`parseWXR` / `readWXR` now emit category and tag slugs in `data.categories` / `data.tags`, not display names.** Previously `extractInlineTerms` returned the CDATA value (e.g., `'Technology'`, `'JavaScript'`); now it returns the `nicename` attribute (e.g., `'tech'`, `'javascript'`). The slug is WordPress's canonical taxonomy identifier — it's what cross-references in `pull-wordpress` resolve against, and what any reasonable downstream tool would want. The display name is still available on the matching `<wp:category>` / `<wp:term>` document (which is parsed separately and ends up as `category.data.name` / `tag.data.name`). One inline test in `wxr-reader.test.ts` updated to assert slugs.

### Changed
- **`inferSchemas` and locale detection promoted to `src/shared/`** (originally named `sanity-schema-inference` / `sanity-locale-expander` in v0.6.0 because Sanity was the only caller). Both modules are source-agnostic — `inferSchemas` recognizes both Sanity-shaped (`{_type: 'reference'}`, `{_type: 'image'}`) and Contentful-shaped (`{sys: Link Entry/Asset}`) values, and the locale detector inspects only field-value shape. Moved to `src/shared/schema-inference.{ts,test.ts}` and `src/shared/locale-expander.{ts,test.ts}`. Public API export `inferSanitySchemas` is replaced by the unprefixed `inferSchemas` (breaking, but pre-1.0.0 minor — see SemVer caveat in README). Imports in `pull-sanity.ts` updated. No runtime/behavior change; 601 tests still pass.

## [0.6.0] — 2026-05-10

### Added
- **`cms-sim pull-sanity`** — new CLI subcommand that converts a Sanity dataset NDJSON export (produced by `sanity dataset export`) into the same on-disk shape that `cms-sim pull` produces for Contentful spaces: `contentful-space.json` + `schemas/<type>.js` (one per Sanity `_type`) + `data/entries.ndjson`. The output drops into `cms-sim simulate`, `cms-sim to-import`, and `cms-sim diff` unchanged. Flags: `--input` (required), `--output` (default `./sanity-export`), `--default-locale` (default `en-US`), `--include-drafts`, `--include-assets`, `--source`, `--verbose`. Zero new runtime dependencies. Output contract validated end-to-end; field-type inference (Symbol/Text/Integer/Number/Boolean/Date/Object/RichText/Link/Array) shipped. Pipeline warnings against a real Sanity dataset (link-vehicles export, 21 documents) drop from 97 (`FIELD_NOT_IN_DEFINITION` at baseline) to 0.
- **`pullSanity(options)`** — programmatic API behind the CLI, exported from `src/sanity/pull-sanity.ts`. Returns `{ schemas, documents, assets, warnings, output }`. Reuses `parseSanity` / `parseSanityString` from the existing `sanity-reader` module.
- **`inferSchemas(samplesByType, options)`** — pure schema-inference API in `src/sanity/sanity-schema-inference.ts`. Walks document samples per content type, classifies each field's value shape, and emits a `ContentTypeDefinition` plus a `warnings[]` array describing type conflicts and array-collapse fallbacks. Mappings: short strings → `Symbol`, strings >256 chars → `Text`, ISO 8601 → `Date`, integers → `Integer`, floats → `Number`, booleans → `Boolean`, `{_type: reference, _ref}` → `Link Entry`, `{_type: image, asset}` → `Link Asset`, arrays of refs/images/symbols → `Array<Link Entry>` / `Array<Link Asset>` / `Array<Symbol>`. Mixed-shape arrays collapse to `Object` with a warning. Required flag is set when the field is present and non-null in 100% of samples (configurable via `requiredThreshold`).
- **11 unit tests** for `pullSanity` covering the M1 output contract (three pieces written, `contentful-space.json` shape, custom default locale, one schema per type, Contentful schema shape with inferred fields, camelCase humanization in schema names, entries.ndjson per-line shape, draft/system filtering opt-in via flags, in-memory return shape, empty-input no-write behavior, missing-input error).
- **18 unit tests** for `inferSchemas` covering primitive shape detection (Symbol/Text by string length, Integer/Number split, Boolean, Date for ISO strings), Sanity-specific shapes (`reference`, `image`, arrays of each), disagreement resolution (majority shape wins with warning, mixed arrays collapse to Object), the `required` flag (100% presence → required; missing or null in any sample → not required), and multi-type orchestration (one schema per type, sorted by id, humanized).
- **`mapDocumentRefs(docs)`** — pure transform in `src/sanity/sanity-ref-mapper.ts` that rewrites every `{_type: 'reference', _ref}` shape (including nested in arrays/objects, with or without `_key`/`_weak` modifiers) to the Contentful Entry-link shape `{sys: {type: 'Link', linkType: 'Entry', id}}`. Returns the transformed documents plus a `linkTargets` map (`contentTypeId.fieldId` → Set of target content types) harvested from the actual cross-document refs. Image references (`{_type: 'image', asset: {_ref}}`) are left untouched here — M6 handles asset links. `pullSanity` runs `mapDocumentRefs` before writing `entries.ndjson` so the simulator's link-resolution stage populates `linkedEntryIds` and the model graph draws relationship arrows from data, not just schema validations.
- **`linkContentType` validation inference** in `inferSchemas` — when `linkTargets` is passed, single Link Entry fields get `validations: [{ linkContentType: [...sorted targets] }]` and Array<Link Entry> fields get the same on `items.validations`. Orphan refs (target id missing from dataset) don't pollute the validation list.
- **15 unit tests** for `mapRefsToContentful` / `mapDocumentRefs` and **6 unit tests** for the linkContentType inference in `pullSanity` covering single + array refs, aggregation across multiple target types, orphan-ref handling, and end-to-end ref rewriting in `entries.ndjson`.
- **`portableTextToRichText(blocks)`** — converts an array of Sanity Portable Text blocks into a Contentful RichText document (the structured `nodeType` tree, not HTML). Maps block styles (`normal`/`h1..h6`/`blockquote`), groups consecutive `listItem` blocks into `unordered-list` / `ordered-list` with nested `list-item` + `paragraph`, converts span marks (`strong`→`bold`, `em`→`italic`, `underline`, `code`), and wraps spans in `hyperlink` nodes when their mark refs a `link` markDef with `href`. Unknown block styles, marks, annotations, and nested list levels (>1) emit explicit warnings while preserving the underlying text. Custom (non-`block`) PT items are skipped with a warning. Exported from the public API along with `isPortableText`.
- **`portableText: 'html' | 'richtext' | 'raw'`** option on `SanityReadOptions` (default `'html'` for back-compat). `'richtext'` invokes `portableTextToRichText`; `'raw'` leaves PT blocks untouched. `pullSanity` opts into `'richtext'` so its `entries.ndjson` carries Contentful-shaped RichText documents, which (a) lets `to-import` emit valid RichText payloads for top-level PT fields, and (b) makes `inferSchemas` classify those fields as `RichText` instead of `Object`. The default-`html` path keeps `cms-sim simulate --input=*.ndjson` (Sanity NDJSON detected via `isSanityNDJSON`) and existing transforms producing HTML strings as they did before.
- **`RichText` shape detection** in `inferSchemas` — objects with `nodeType === 'document'` and an array `content` are classified as `RichText` fields. Verified end-to-end against the link-vehicles Sanity export: `post.body[en]` now lands as a real RichText document with 15 structured content nodes instead of an HTML blob.
- **18 unit tests** for `portableTextToRichText` covering paragraph / heading / blockquote mapping, decorator marks, hyperlink annotations, list grouping (bullet+number), nested-list flattening warning, unknown-mark/annotation/block-style fallbacks, and non-block skip behavior. **`isPortableText`** has its own 2-test block.
- **Sanity asset linking** in `pullSanity` (`src/sanity/sanity-asset-mapper.ts`). Image references (`{_type: 'image', asset: {_ref}}`, including those nested in arrays/objects) are rewritten to the canonical Contentful Link/Asset sys shape `{sys: {type: 'Link', linkType: 'Asset', id: <_ref>}}` — matching the shape that `pull` (Contentful) emits for asset-field entries. The asset id is preserved verbatim from `_ref`, so it joins the asset metadata written to `<output>/assets/assets.json` (mirroring pull-contentful's `assets/assets.json` shape: `{id, title, fileName, contentType, url, size}`). End-to-end against the link-vehicles dataset: `ASSET_FIELD_NOT_LINKED` warnings dropped from 13 → 0, `linkedAssetIds` is now populated on every post entry (the model graph picks up entry↔asset relationships), and `mainImage` resolves to a Link/Asset sys instead of a raw `{_type: 'image'}` object. Orphan references (asset id missing from the dataset) are still rewritten — the resulting link is dangling and the simulator's link-resolution stage surfaces it.
- **11 unit tests** for `buildAssetUrlMap` / `mapImageRefsToLinks` / `mapDocumentAssets` / `toAssetMetadata` covering single + array refs, deep nesting, orphan refs (still rewritten — dangling, expected), pass-through of primitives and Link Entry sys shapes, no input mutation, and `assets.json` shape (including the extension-derived filename fallback when `originalFilename` is empty).
- **Multi-locale detection + expansion** in `pullSanity` (`src/sanity/sanity-locale-expander.ts`). `detectLocales` scans every document's `data` for objects whose keys all match the locale-code pattern `^[a-z]{2,3}(-[A-Z]{2})?$` (e.g., `en`, `es`, `en-US`, `pt-BR`) and which have no `_type` / `sys` / `nodeType` keys — so Sanity refs, Link sys, and RichText documents are correctly skipped. `expandDocumentsByLocale` then fans each document out to N documents (one per locale), substituting the locale-specific value for every detected localized field and falling back to the base locale when missing. `inferSchemas` consumes the resulting `localizedFields` map to mark those fields `localized: true` on the inferred schema, and `pullSanity` writes the detected locales (with the user's `--default-locale` preserved as base when present) into `contentful-space.json`. The detection logic is per (content type, field) so the same field name can be localized in one CT and not in another.
- **Inference recognizes Contentful Link sys shapes post-mapping.** The shape detector in `inferSchemas` now classifies `{sys: {type: 'Link', linkType: 'Entry'}}` as `Link Entry` and `{sys: {type: 'Link', linkType: 'Asset'}}` as `Link Asset`, in addition to the original Sanity `{_type: 'reference'}` and `{_type: 'image'}` shapes. This lets `pullSanity` map refs / assets BEFORE inference (so locale expansion sees Contentful-shaped values) without losing the ability to detect Link fields. Required to keep the `linkContentType` validation derivation working after M7's pipeline reorder.
- **End-to-end on the link-vehicles export:** `contentful-space.json` now reports `baseLocale: 'en', locales: ['en', 'es']`. Each Sanity doc fans out to 2 entry-locale documents (21 → 42). `post.body` is typed `RichText, localized: true` (was `Object`), `post.title` is `Symbol, localized: true` (was `Object`), `post.subtitle` is `Symbol, localized: true`. The simulator merges the 42 documents into 21 entries with 2 locales each, and the pipeline reports `0 warnings, 0 errors` against this dataset — full close-out from the M2 baseline of 97 warnings.
- **15 unit tests** for `detectLocales` / `expandDocumentsByLocale` covering positive cases (en/es, regional codes, singleton, aggregation across docs), negative cases (refs, Link sys, RichText, arbitrary keys, empty objects), per-CT-per-field scoping, base-locale fallback when a locale value is missing, the no-locale no-op pass-through, and absence of input mutation.

## [0.5.0] — 2026-05-06

### Fixed
- **Simulator now includes declared schemas with zero entries in the report**, matching Contentful semantics (an empty content type still exists in a real space). Previously, when running `simulate` against real source data, content types defined in `--schemas=<dir>` but with no matching documents in the input were silently filtered from `report.contentTypes`, the `content-types/` output directory, and the model graph. Surfaced when using `cms-sim diff` between two simulation outputs after adding a new content type to the model — the new CT would not appear in v2's output even though it was added to the schemas. Fix: every content type returned by `getAllSchemas()` is now registered in the report with `entryCount: 0`, regardless of source data. Plus 2 unit tests guarding the behavior.
- **Model graph now renders content types with zero entries.** The graph SVG was filtering nodes by `entryCount > 0`, so even after the simulator fix above, the graph hid the new CT. Filter changed to render every defined content type, so a freshly added empty CT shows up as a node (in the graph and in the right-side Types tab consistently).
- **Model graph relationships are now derived from schema validations, not just from entries.** Previously, the relationship arrows between content types were inferred only by walking `report.entries` and inspecting actual link instances — so a content type with zero entries had no arrows even when its `Link:Entry` fields declared a `linkContentType: [target]` validation. Fix: after the entry-walk, also scan every defined content type's fields and items, and add an edge to `ctRelationships` for each `linkContentType` target (with `count: 0`). Existing entry-based edges keep their accurate counts; schema-derived edges only fill the gaps. Surfaces structural relationships even when source data hasn't populated them yet.
- **Report schema fields now include `validations` and `items`.** `report.contentTypes[ct].fields[N]` previously dropped these in the report, so consumers couldn't reach `linkContentType` validations from the report alone. Both are now propagated end-to-end from `ContentTypeDefinition` into the report (and on-disk `content-types/*.json`).
- **Content browser now uses the content type's declared `displayField` for entry names.** Previously `getDisplayName()` hard-coded the priority `internalName > title > name > lblTitle > id`, ignoring whichever field the model designer chose as the display field. Surfaced when pulling a real Contentful space whose entries had `internalName` populated with auto-generated IDs (`pillarpage-5x3cm7...`) and the human-readable text in `title` — the browser was showing the IDs instead of the titles. Fix: read `displayField` from the CT in the report and prefer it when the field is populated for the current locale; fall back to the prior heuristics otherwise.
- **Content browser dropdown filters now reset on every load.** Safari and Chrome restore form-element values across reloads of the same URL, so a user who selected "Pillar Page" once would see "Pillar Page" auto-selected on subsequent reloads — and an empty list if that CT had no entries in the new dataset. Added `autocomplete="off"` plus an explicit reset (`select.value = ''`) on init so the initial state is always "Content type: Any" and "Locale: All".

### Added (UX polish)
- **Loading spinner in the content browser.** With thousands of entries the synchronous initial render previously left the list area blank for hundreds of milliseconds. The HTML now ships with a centered spinner (`Loading N entries…`) that's replaced once the first render completes; the render itself is deferred via `requestAnimationFrame` × 2 so the browser actually paints the spinner before the render-blocking work begins.
- **Entry counts in the content type dropdown.** Each option now reads `Resource Item (1152)`, `Pillar Page (21)`, `KPI Stat Group (235)`, etc. Surfaces at-a-glance which CTs have content in this simulation, and prevents the "I selected X and got 0 entries" confusion when the pulled sample doesn't include certain CTs.

### Added
- **`cms-sim diff --html=<file>`** — visual HTML output for the existing diff subcommand. Renders schema and report diffs as a self-contained HTML page (zero external assets) using a "summary cards + drilldown" layout: KPI cards for added/removed/changed content types, entry-count delta and error/warning gain or loss; collapsible per-content-type panels with field-level changes (added, removed, changed, reordered) and color-coded badges; entry-count table with side-by-side bars; added/resolved validation issues lists; stats deltas. Auto-detects schema-only vs full-report mode based on input directories.
- **`--open`** flag on `cms-sim diff` — auto-opens the generated HTML in the browser (defaults `--html=./diff.html` if no path given).
- **`generateDiffHTML(result, options)`** — programmatic API exported from the package entry alongside the `DiffHTMLOptions` type. Accepts either a `SchemaDiffResult` or `ReportDiffResult` and returns a self-contained HTML string. Supports `templateCSS` and `templateHead` overrides for theming.
- **14 unit tests** for `generateDiffHTML` covering schema-only and full-report modes, KPI rendering, field change symbols, HTML escape safety (XSS), template overrides, and empty-diff messaging.
- **4 e2e tests** for `cms-sim diff --html` covering help, schema-only output, report-mode output (with entry counts section visible), and output parent directory auto-creation.

## [0.4.0] — 2026-05-05

### Added
- **`cms-sim to-import`** — new CLI subcommand that converts a simulation output directory into a JSON file ready for the official `contentful-import` CLI. Reads `manifest.json`, `entries/`, `assets.json`, and `validation-report.json` from `--input`, loads full schema definitions from `--schemas` (for validations / defaultValues / descriptions), and writes a single bundle to `--output`. Flags: `--space-id`, `--environment`, `--publish` (mark all entries/assets as published; default is draft), `--allow-errors` (override the simulation-errors gate). The simulator never connects to Contentful; the user runs `contentful-import` themselves when ready.
- **`toContentfulImport(report, schemas, options)`** — pure transformation API behind the CLI, exported from the package entry alongside types `ToImportOptions`, `ContentfulImportPayload`, `ImportContentType`, `ImportContentTypeField`, `ImportEntry`, `ImportAsset`, `ImportAssetFile`, `ImportLocale`. Emits `contentTypes`, `entries`, `assets`, and `locales`. Editor interfaces are intentionally omitted (Contentful auto-creates defaults server-side). Validation gate throws when `report.errors.length > 0` unless `{ allowErrors: true }`. Publish state defaults to draft; `{ publish: true }` marks every entry and asset as published on import. Custom `spaceId` / `environment` fill `sys.space` / `sys.environment`.
- **21 unit tests** for `toContentfulImport` — payload validates against a verbatim copy of `contentful-import`'s own Joi `payloadSchema` (v10.0.4), plus targeted assertions on the validation gate, publish flag, link shape pass-through, asset file resolution, locale shape, and sys metadata defaults.
- **8 e2e tests** for `cms-sim to-import` — help, missing args, missing input dir, missing manifest.json, happy path (simulate → to-import → bundle JSON has expected shape), `--publish` flag end-to-end, `--space-id`/`--environment` override, output parent directory auto-creation.
- **`examples/contentful-import/`** — end-to-end example with three annotated schemas (`category`, `author`, `blogPost`) that exercise required fields, single + array Link references, RichText, `unique`/`regexp`/`in`/`linkContentType`/`size` validations, and multi-locale fields. README walks through simulate → export → run `contentful-import`.
- **README workflow #5** — "Bridge simulation → real migration (`to-import`)" added under Real workflows, explaining default-draft / `--publish` / validation gate semantics and pointing at the example.

### Changed
- **README narrative rewrite (positioning)** — sharpened the above-the-fold to attack the "just push it to the space and see" habit directly, added 3 impact bullets ("Validate models before migration", "Audit existing spaces without touching production", "Preview `contentful-migration` files locally"), replaced "Why this exists" with a "Why this matters" section that names the four costs the tool avoids (bad field design caught too late, broken migrations in production, hidden validation gaps, editorial chaos), renamed "Four workflows" → "Real workflows" with human-readable workflow names, and added a "Used in real projects" section with pointers to the WordPress/Sanity examples and the production-space audit numbers. Docs-only — no code changes.

### Infrastructure
- Added `contentful-import@10.0.4` and `joi@18` as **devDependencies** for tests only — used to validate generated import payloads against the upstream Joi schema. No impact on the published package: `dependencies` is still empty.

## [0.3.0] — 2026-04-17

### Added
- **`cms-sim from-migrations`**: new subcommand that converts `contentful-migration` scripts (`.js`/`.mjs`/`.cjs`/`.ts`) into cms-sim schema files — no Contentful connection needed. Executes migration functions with a mock `Migration` object that captures `createContentType`, `editContentType`, `deleteContentType`, `createField`, `editField`, `deleteField`, and `changeFieldId` calls. Supports both prop-style and fluent-chaining APIs. Multiple migration files accumulate state in order — so file #2 can `editContentType` what file #1 created.
  - CLI: `--migrations=<dir>` (auto-sorted by filename) or positional args, `--output=<dir>` (default: `./schemas`), `--verbose`
  - TypeScript migration files require running under `tsx`: `npx tsx $(which cms-sim) from-migrations ...`
- **Programmatic API**: `fromMigrations({ files })`, `fromMigration(filePath)`, `writeMigrationSchemas(schemas, outputDir)`, `discoverMigrationFiles(dir)`, `MigrationMock` class — all exported from `content-model-simulator`
- **Types**: `FromMigrationsOptions`, `FromMigrationsResult` exported
- **Example project**: `example-from-migrations/` — 3 migration files (prop-style, fluent, edit/rename/delete) with end-to-end `extract → simulate` workflow
- **40 unit tests** for migration-adapter (MigrationMock, field operations, fromMigrations, writeMigrationSchemas, discoverMigrationFiles) + **6 e2e tests** for the `from-migrations` CLI subcommand

### Security
- `writeMigrationSchemas` now sanitizes content type IDs in filenames (`replace(/[^a-zA-Z0-9_-]/g, '_')`) — prevents path traversal
- `discoverMigrationFiles` uses `realpathSync` + containment check — prevents symlink escape from migrations directory

## [0.2.2] — 2026-04-14

### Fixed
- **`--config` now applies `schemas`, `input`, `transforms`, `plugins`, `name`, and `output`** for the `simulate` and `validate` subcommands. Previously, configuration was loaded *after* the `--schemas` requirement check, so these fields from the config file were silently ignored. The config file is now loaded early and merged before argument validation.

## [0.2.1] — 2026-04-14

### Added
- **`--management-token` for `cms-sim pull`**: fetches content type schemas via the Contentful Management API (CMA) so that **all field validations** are included — `in` (allowed values), `regexp`, `size`, `range`, `unique`, and `linkContentType`. Without this flag, `pull` uses the Content Delivery API (CDA), which may omit editor-only validations. Accepts `CONTENTFUL_MANAGEMENT_TOKEN` env var and `managementToken` in config files.

### Fixed
- **Missing field validations on pull** — `cms-sim pull` previously used only the CDA, which strips some validation rules from content type responses. Schemas pulled without `--management-token` now display a tip suggesting its use.

## [0.2.0] — 2026-04-14

### Added
- **Field-level validation enforcement**: `validateEntry()` and `validateAll()` now check `in` (allowed values), `regexp` (pattern match), `size` (string/array length), `range` (numeric min/max), `dateRange` (date bounds), and `unique` (cross-entry duplicate detection). Issues are reported as `VALIDATION_IN`, `VALIDATION_REGEXP`, `VALIDATION_SIZE`, `VALIDATION_RANGE`, `VALIDATION_DATE_RANGE`, and `VALIDATION_UNIQUE` warnings.
- **`--config` for `cms-sim pull`**: the pull subcommand now accepts `--config=<file>` to load `spaceId`, `accessToken`, `environment`, `output`, and other pull options from a JSON config file.

## [0.1.1] — 2026-04-13

### Fixed
- **`cms-sim init .`**: allow scaffolding in the current directory instead of erroring with "Directory already exists". Only blocks if `schemas/` already exists inside the target. Output adapts: shows `.` as name and omits the `cd` step.
- **Init generates `.mjs` schemas**: `cms-sim init` now writes `blogPost.mjs` and `author.mjs` instead of `.js`. Node.js treats `.mjs` as ESM regardless of `package.json`, eliminating the `MODULE_TYPELESS_PACKAGE_JSON` warning users hit when their project has no `"type": "module"`.
- **Init help text**: added `cms-sim init .` example to `--help` output.

## [0.1.0] — 2026-04-12

### Added
- **Core simulation engine**: 10-step pipeline (load → detect → validate → extract → transform → link → nest → convert → validate → report)
- **`simulate()` API**: config object and positional overload `simulate(documents, schemas, options?)`
- **`cms-sim` CLI**: simulate and pull subcommands with interactive HTML output
- **`cms-sim pull`**: download content model + entries from Contentful (read-only CDA)
  - `--content-type=<id>` filter for pulling only specific content types
  - `--max-entries`, `--include-entries`, `--environment` options
  - `--preview` flag for Content Preview API (drafts instead of published)
  - Pagination progress indicator (`Fetching entries… 300/5200`)
- **`cms-sim diff`**: compare two schema directories — shows added/removed/changed CTs and fields
- **Watch mode** (`--watch`, `-w`): re-run simulation automatically on schema or input file changes (debounced, Ctrl+C to stop)
- **Locale inheritance**: non-localized fields (`localized: false`) are automatically copied from base-locale entry to other-locale entries
- **Schema Registry**: load from directory, plain objects, or arrays
- **Streaming NDJSON reader**: `readDocumentsStream()` async generator for files >100MB without loading into memory
- **Transformer Registry**: custom transforms per content type with skip/rename support
- **Content Browser HTML**: interactive entry viewer with linked entry resolution, RichText rendering, search
- **Content Model Graph HTML**: SVG visualization with horizontal hierarchical layout, linked entry resolution
- **Mock data generation**: `generateMockData()` for from-scratch content model design
- **Entry validation**: field-level checks against content type definitions
- **`writeReport()`**: write simulation report to JSON
- **TypeScript**: full migration to `.ts` with strict mode, declarations, and source maps
- **Test suite**: 362 tests (unit + e2e), zero `as any` casts
- **Duplicate field detection**: `DUPLICATE_FIELD` warning for schemas with repeated field IDs
- **Deterministic entry IDs**: IDs are now based on `path+locale` (most stable across runs), with fallback to `id+locale`
- **`MISSING_CONTENT_TYPE` warning**: for documents without a `contentType` property
- **Security**: documented that `--schemas`/`--transforms` dirs execute JS via dynamic `import()`
- **`cms-sim validate`**: standalone validation subcommand for CI/CD — runs the simulation pipeline and outputs errors/warnings only (no HTML). Supports `--json` for machine-readable output and exits with code 1 on validation errors.
- **`cms-sim init`**: scaffold a new content model project with example schemas (`blogPost`, `author`), a README with quick-start guide, and all supported field types documented.
- **Watch mode fixed output dir**: `--watch` now uses a stable output directory (`output/<name>/`) instead of timestamped dirs, so the browser URL stays valid and F5 refreshes work.
- **Pull preview 401 warning**: when `--preview` is used and the API returns 401, the error message now suggests using a Content Preview API (CPA) token instead of a CDA token.
- **`MISSING_BASE_LOCALE_ENTRY` warning**: emitted during locale inheritance when an entry exists only in a non-base locale but has no corresponding base-locale entry.
- **`FIELD_REORDERED` change kind in schema diff**: `diffSchemas()` now detects field reordering (position changes) in addition to added/removed/changed fields. Shown with `↕` icon in formatted output.
- **Watch auto-reload**: when `--watch` is active, injected HTML includes a polling script that auto-refreshes the browser when the simulation re-runs (monitors `manifest.json` timestamp every 1.5s).
- **`cms-sim pull --include-assets`**: download asset files (images, documents, etc.) alongside entries. Writes `assets/assets.json` index and individual files with URL-based deduplication.
- **Report-level diff** (`cms-sim diff`): auto-detects simulation output directories (via `manifest.json`) and compares schemas, entry counts, errors/warnings, and stats between two simulation runs. Falls back to schema-only diff for plain schema directories.
- **Entry deduplication**: automatically removes duplicate entries with same `id+locale` composite key. Emits `DUPLICATE_ENTRY_REMOVED` warning with count. Runs as post-processing step before locale inheritance.
- **Plugin system** (`--plugins=<dir>`): auto-discovers `schemas/` and `transforms/` subdirectories, and loads root-level `.js` files with `setup({ schemas, transformers })` function. Works in both `simulate` and `validate` subcommands.
- **Custom HTML templates** (`--template-css`, `--template-head`): inject custom CSS and `<head>` content into content browser and model graph HTML output. Enables branding, custom fonts, and styling overrides.
- **`SECURITY.md`**: consolidated security documentation covering threat model, resolved vulnerabilities, accepted risks, and supply chain.
- **Rich Text support** (`htmlToRichText`): zero-dependency HTML → Contentful Rich Text JSON converter. Auto-converts HTML strings in RichText fields during simulation. Supports headings, lists, marks, links, images, tables, blockquotes. Exported as public API with `looksLikeHTML()` and `isRichTextDocument()` helpers.
- **WordPress WXR reader** (`readWXR`): zero-dependency parser for WordPress eXtended RSS (WXR 1.2) export files. Auto-detected from `.xml` extension or `<?xml`/`<rss` content. Extracts posts, pages, attachments, authors, categories, and tags as `Document[]`. Strips Gutenberg block comments (`<!-- wp:* -->`) from HTML content. Exports `readWXR()`, `parseWXR()`, `parseWXRString()`, `stripGutenbergComments()` plus types `WXRReadOptions`, `WXRSite`, `WXRResult`.
- **WordPress example** (`examples/wordpress/`): end-to-end migration example using real Gutenberg test data XML with schemas (blogPost, author, category, tag), transforms, and programmatic runner.
- **`cms-sim scaffold`**: auto-generate Contentful schemas and transforms from a WordPress XML export. Analyzes post types, fields, taxonomies, and relationships to produce editable `.js` schema files and a `TransformerRegistry`.
- **Multi-locale entry model**: entries now contain all locales in a single object (`Entry.locales: string[]`) matching the real Contentful model, instead of duplicating entries per locale. Merge pipeline groups intermediate entries by content type + source ID.
- **Content Browser per-locale field display**: localized fields show one card per locale with a locale indicator badge (e.g., "English (United States)"), matching the Contentful dashboard experience.
- **Base locale auto-correction**: when `--base-locale=en` is set but data uses `en-US`, the simulator auto-detects and corrects to the matching locale code.

### Fixed
- **CLI format auto-detection**: default `--format` changed from `'ndjson'` to `'auto'`, enabling proper detection of XML, JSON array, and JSON directory inputs without explicit `--format` flag.
- **Dynamic `import()` path containment** (CWE-94): `realpathSync()` check ensures schema, transform, and plugin files resolve within the specified directory (prevents symlink escape)
- **JSON.parse file size warning** (CWE-400): emits warning for JSON array files >100 MB recommending NDJSON streaming format
- Skip `internalName` in validator (false positive warnings)
- Pull duplicate `limit` param, early exit on `maxEntries`, double-slash in CLI next steps
- Auto-detect locales from data when `--locales` not specified
- Missing `src/output/` files and Content Model Graph 404 link
- Resolve relationships in model graph using source IDs
- Remove hardcoded "Draft" status from content browser
- `renderLinkedEntry` escape corruption (`\\'` → `\\\\'`)- `baseLocale` auto-correction scope bug: `const` → `let` to propagate corrected locale to downstream pipeline
- Model Graph relationship detection: fallback to first available locale key when `baseLocale` doesn't match field wrapper keys
- Entry IDs now locale-independent in both simulator and `TransformerRegistry` (enables proper multi-locale merge)
- XSS: escape all user data values in Model Graph SVG render and detail panel innerHTML
- XSS: escape `value` attributes in Content Browser `<option>` elements- README examples: `schemas.all()` → `schemas`, missing asset destructuring, misleading `writeReport()` usage
- `--max-entries` and `--content-type` warn when used without `--include-entries`

### Infrastructure
- Zero runtime dependencies, Node.js >= 22, ESM (`"type": "module"`)
- TypeScript 6.0.2, `@types/node` 25.6.0
- 3 example projects (from-scratch, with-data, wordpress)
