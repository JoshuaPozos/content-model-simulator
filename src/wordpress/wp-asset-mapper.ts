/**
 * Content Model Simulator — WordPress Asset Mapper (v0.6.1, commit 4)
 *
 * Converts WordPress `attachment` documents (post_type=attachment) into
 * the Contentful-shaped asset metadata that pull-contentful writes to
 * `assets/assets.json`, and rewrites featured-image references on posts
 * (`_thumbnail_id`) into the canonical Contentful Link/Asset sys shape.
 *
 *   `<wp:post_type>attachment</wp:post_type>`  →  assets/assets.json entry
 *   post.data.meta._thumbnail_id = "55"        →  post.data.featuredImage
 *                                                 = { sys: Link Asset wp_55 }
 *
 * Asset ids match the attachment's prefixed id from `pull-wordpress`
 * (`wp_<postId>`), so the Link sys.id and the asset.json id stay in
 * sync.
 *
 * Inline images embedded in post bodies (`<img src="...">` and Gutenberg
 * `wp:image` blocks) are intentionally NOT rewritten here — commit 5
 * (Gutenberg / Classic HTML → RichText) is where the body is reshaped
 * into a `RichText` document, and that's the right place to emit
 * `embedded-asset-block` nodes pointing at known attachments.
 *
 * Zero-dependency. Pure function (no I/O, no input mutation).
 */

import type { Document } from '../types.js';

// ── Public API ───────────────────────────────────────────────────

export interface WordpressAssetMeta {
  id: string;
  title: string;
  fileName: string;
  contentType: string;
  url: string;
  size: number;
}

export interface WordpressAssetMapResult {
  /** Documents with featured images rewritten and (optionally) attachments dropped. */
  documents: Document[];
  /** Asset metadata for `assets/assets.json`. */
  assets: WordpressAssetMeta[];
  /** Map of `contentTypeId.fieldId` → set of fields that link to an asset id
   *  present in the attachment registry. Used by `inferSchemas` to know that
   *  the field is a `Link Asset` (not just an unrelated `Symbol`). */
  assetLinkFields: Map<string, Set<string>>;
}

/**
 * Extract attachment documents into the assets-metadata shape and rewrite
 * featured-image references on the remaining documents. The attachment
 * documents themselves are removed from the document set — they live in
 * `assets/` from here on, not in `entries.ndjson`.
 */
export function mapWordpressAssets(documents: Document[]): WordpressAssetMapResult {
  // 1. Pull attachments out and convert to asset metadata.
  const attachments = documents.filter(d => d.contentType === 'attachment');
  const otherDocs = documents.filter(d => d.contentType !== 'attachment');

  const assets: WordpressAssetMeta[] = attachments.map(att => {
    const data = (att.data || {}) as Record<string, unknown>;
    const id = att.id || 'wp_attachment_unknown';
    const url = typeof data.url === 'string' ? data.url : '';
    const fileName = typeof url === 'string' && url ? basename(url) : `${id}.bin`;
    const contentType = typeof data.mimeType === 'string' && data.mimeType
      ? data.mimeType
      : guessMimeType(url);
    const title = typeof data.title === 'string' && data.title
      ? data.title
      : fileName;
    return {
      id,
      title,
      fileName,
      contentType,
      url,
      size: 0, // WXR doesn't carry size; downstream tooling can re-fetch via HEAD if needed.
    };
  });

  // 2. Build a lookup so featured-image refs (and any other meta that points
  //    at an attachment by post_id) can resolve to the canonical asset id.
  const attachmentByPostId = new Map<string, string>();
  for (const att of attachments) {
    // `pull-wordpress.deriveId` prefixes post ids with `wp_`. Surface the
    // raw post_id alongside the prefixed id so meta lookups (which carry
    // raw integers) line up.
    if (att.id) {
      attachmentByPostId.set(att.id, att.id);
      const raw = att.id.replace(/^wp_/, '');
      attachmentByPostId.set(raw, att.id);
    }
  }

  // 3. Rewrite featured images.
  const assetLinkFields = new Map<string, Set<string>>();
  const rewrittenDocs: Document[] = otherDocs.map(d => {
    const data = (d.data || {}) as Record<string, unknown>;
    const meta = (data.meta || {}) as Record<string, unknown>;
    const thumbnailId = typeof meta._thumbnail_id === 'string' ? meta._thumbnail_id : null;
    if (!thumbnailId) return d;

    const assetId = attachmentByPostId.get(thumbnailId) || attachmentByPostId.get(`wp_${thumbnailId}`);
    if (!assetId) return d; // dangling — leave the meta string in place rather than emit a bogus link

    // Strip _thumbnail_id from meta so the schema doesn't get a stray Symbol
    // field that duplicates the link.
    const cleanedMeta = Object.fromEntries(Object.entries(meta).filter(([k]) => k !== '_thumbnail_id'));

    const next: Record<string, unknown> = {
      ...data,
      featuredImage: { sys: { type: 'Link', linkType: 'Asset', id: assetId } },
    };
    if (Object.keys(cleanedMeta).length > 0) {
      next.meta = cleanedMeta;
    } else {
      delete next.meta;
    }

    const set = assetLinkFields.get(d.contentType) || new Set<string>();
    set.add('featuredImage');
    assetLinkFields.set(d.contentType, set);

    return { ...d, data: next };
  });

  return { documents: rewrittenDocs, assets, assetLinkFields };
}

// ── Helpers ──────────────────────────────────────────────────────

function basename(url: string): string {
  if (!url) return '';
  const last = url.split(/[?#]/)[0].split('/').pop() || '';
  return last || 'asset';
}

function guessMimeType(url: string): string {
  const lower = url.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}
