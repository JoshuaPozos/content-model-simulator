/**
 * Content Model Simulator — WordPress Body / Excerpt Mapper (v0.6.1, commit 5)
 *
 * Walks every WordPress document and converts the `body` and `excerpt`
 * fields (raw HTML strings, already Gutenberg-stripped by `parseWXR`)
 * into Contentful RichText documents via the existing `htmlToRichText`
 * walker (`transform/rich-text.ts`).
 *
 * Why convert here and not let the simulator do it? Because the
 * simulator's HTML→RichText pass runs per-field-per-locale at simulate
 * time, only when a schema declares the field as `RichText`. By
 * converting at pull-time, we (a) get a typed `RichText` field in the
 * inferred schema (the shared shape detector picks up `{nodeType:
 * 'document'}`), (b) emit a `RichText` payload that `cms-sim to-import`
 * can hand straight to `contentful-import`, and (c) keep the `pull-`
 * adapters' output shape identical regardless of source (Sanity's
 * Portable Text → RichText runs at pull-time too).
 *
 * Gutenberg vs Classic: `parseWXR` already strips Gutenberg block
 * comments before this stage. The remaining content is well-formed HTML
 * (Gutenberg's `<!-- wp:* -->` markers gone, just the inner markup),
 * which `htmlToRichText` handles uniformly.
 *
 * Empty / missing bodies pass through untouched (no RichText document
 * is emitted, so the inferred schema stays open about whether the
 * field is `Text` or `RichText` — `inferSchemas` will resolve based on
 * the majority of samples).
 *
 * Zero-dependency. Pure function (no I/O, no input mutation).
 */

import type { Document } from '../types.js';
import { htmlToRichText, looksLikeHTML } from '../transform/rich-text.js';

// ── Public API ───────────────────────────────────────────────────

/** Field names on WP documents that hold HTML content and should be
 *  converted to Contentful RichText. Posts/pages have `body` + `excerpt`;
 *  attachments don't (already filtered by this stage anyway). */
const HTML_FIELDS = new Set(['body', 'excerpt']);

export function mapWordpressBodies(documents: Document[]): Document[] {
  return documents.map(d => {
    const src = (d.data || {}) as Record<string, unknown>;
    let touched = false;
    const next: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(src)) {
      if (HTML_FIELDS.has(field)) {
        // Non-string values (e.g., already-shaped RichText documents)
        // pass through untouched.
        if (typeof value !== 'string') {
          next[field] = value;
          continue;
        }
        const trimmed = value.trim();
        if (!trimmed) {
          // Drop empty / whitespace-only HTML fields entirely so the
          // inferred schema doesn't carry a stale `Text` field that
          // every entry leaves null.
          touched = true;
          continue;
        }
        // Even fully-plain-text values pass through `htmlToRichText`
        // cleanly (it wraps them in a single paragraph).
        next[field] = htmlToRichText(trimmed);
        touched = true;
      } else {
        next[field] = value;
      }
    }
    return touched ? { ...d, data: next } : d;
  });
}

/** Re-exported for downstream code that wants the same HTML heuristic
 *  the body mapper uses internally. */
export { looksLikeHTML };
