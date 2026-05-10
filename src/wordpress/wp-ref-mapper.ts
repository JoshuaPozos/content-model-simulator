/**
 * Content Model Simulator — WordPress Reference Mapper (v0.6.1, commit 3)
 *
 * Walks every WordPress document and rewrites cross-document references
 * into the Contentful Entry-link sys shape that `cms-sim simulate` and
 * `cms-sim to-import` consume.
 *
 * Rules:
 * - `post.categories: string[]` (slugs from WXR `<category domain="category">`)
 *      → `categories: Array<Link Entry>` pointing at `wp_category_<slug>`
 * - `post.tags: string[]` (slugs from WXR `<category domain="post_tag">`)
 *      → `tags: Array<Link Entry>` pointing at `wp_tag_<slug>`
 * - `post.author: string` (login from WXR `<dc:creator>`)
 *      → `author: Link Entry` pointing at `wp_author_<login>`
 * - `category.parent: string` (slug; only populated when WP categories have
 *      a parent term) → `parent: Link Entry` pointing at `wp_category_<slug>`
 *
 * Cross-document target types are harvested into a `linkTargets` map keyed
 * by `contentTypeId.fieldId`, mirroring the Sanity ref mapper's contract.
 * `inferSchemas` consumes that map to attach `linkContentType` validations.
 *
 * Orphan refs (target id not present in the dataset — e.g., a post tagged
 * with a slug whose `<wp:term>` block was excluded by `skipTypes`) are
 * still rewritten as dangling links, but they don't contribute to the
 * `linkTargets` aggregation, so the validation stays accurate.
 *
 * Zero-dependency. Pure function (no I/O, no input mutation).
 */

import type { Document } from '../types.js';

// ── Public API ───────────────────────────────────────────────────

export interface WordpressRefMapResult {
  documents: Document[];
  /** Map of `contentTypeId.fieldId` → set of distinct target content type ids,
   *  derived from refs that actually resolve to a document in the corpus. */
  linkTargets: Map<string, Set<string>>;
}

export function mapWordpressRefs(documents: Document[]): WordpressRefMapResult {
  // Build a set of existing ids so we can distinguish resolvable refs from
  // orphans. The ids come from `pull-wordpress.deriveId` (prefixed:
  // `wp_<postId>`, `wp_author_<login>`, `wp_category_<slug>`, `wp_tag_<slug>`).
  const idIndex = new Set<string>();
  for (const d of documents) {
    if (d.id) idIndex.add(d.id);
  }

  const linkTargets = new Map<string, Set<string>>();

  function recordTarget(ctId: string, fieldId: string, targetCt: string) {
    const key = `${ctId}.${fieldId}`;
    const set = linkTargets.get(key) || new Set<string>();
    set.add(targetCt);
    linkTargets.set(key, set);
  }

  function buildLink(targetId: string) {
    return { sys: { type: 'Link', linkType: 'Entry', id: targetId } };
  }

  const out: Document[] = documents.map(d => {
    const src = (d.data || {}) as Record<string, unknown>;
    const next: Record<string, unknown> = {};

    for (const [field, value] of Object.entries(src)) {
      // post.categories: string[] of category slugs → Array<Link Entry>
      if (field === 'categories' && Array.isArray(value)) {
        next[field] = value
          .filter((v): v is string => typeof v === 'string' && v.length > 0)
          .map(slug => {
            const targetId = `wp_category_${sanitize(slug)}`;
            if (idIndex.has(targetId)) recordTarget(d.contentType, 'categories', 'category');
            return buildLink(targetId);
          });
        continue;
      }

      // post.tags: string[] of tag slugs → Array<Link Entry>
      if (field === 'tags' && Array.isArray(value)) {
        next[field] = value
          .filter((v): v is string => typeof v === 'string' && v.length > 0)
          .map(slug => {
            const targetId = `wp_tag_${sanitize(slug)}`;
            if (idIndex.has(targetId)) recordTarget(d.contentType, 'tags', 'tag');
            return buildLink(targetId);
          });
        continue;
      }

      // post.author: string login → Link Entry
      if (field === 'author' && typeof value === 'string' && value.length > 0) {
        const targetId = `wp_author_${sanitize(value)}`;
        if (idIndex.has(targetId)) recordTarget(d.contentType, 'author', 'author');
        next[field] = buildLink(targetId);
        continue;
      }

      // category.parent: string slug → Link Entry (self-referential)
      if (
        d.contentType === 'category'
        && field === 'parent'
        && typeof value === 'string'
        && value.length > 0
      ) {
        const targetId = `wp_category_${sanitize(value)}`;
        if (idIndex.has(targetId)) recordTarget(d.contentType, 'parent', 'category');
        next[field] = buildLink(targetId);
        continue;
      }

      // Default: passthrough.
      next[field] = value;
    }

    return { ...d, data: next };
  });

  return { documents: out, linkTargets };
}

// ── Helpers ──────────────────────────────────────────────────────

/** Match the sanitizer used by `pull-wordpress.deriveId` so refs land
 *  on the same id the producer assigned. */
function sanitize(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
}
