/**
 * Content Model Simulator — Sanity Asset Mapper (v0.6.0 M6)
 *
 * Walks every document's `data` payload and rewrites Sanity image
 * references — `{_type: 'image', asset: {_ref}}` (including those nested
 * in arrays/objects) — into the Contentful `Link/Asset` sys shape that
 * pull-contentful itself emits:
 *
 *     { sys: { type: 'Link', linkType: 'Asset', id: <_ref> } }
 *
 * Doing this here (rather than handing the simulator a URL and letting
 * its WordPress-flavored `extractAssets` discover it) is what eliminates
 * `ASSET_FIELD_NOT_LINKED` warnings from the validator — the field's
 * value carries `sys.linkType === 'Asset'`, matches the schema, and the
 * simulator's link-collection pass picks up `linkedAssetIds` for the
 * model graph.
 *
 * Asset metadata (id / title / url / mime / size) is emitted separately
 * by `toAssetMetadata` into `<output>/assets/assets.json`, mirroring the
 * pull-contentful shape so downstream tooling (cms-sim to-import, custom
 * scripts) can resolve the URLs without re-reading the original NDJSON.
 *
 * Orphan references (asset id not in the registry) are still rewritten —
 * the resulting Link is dangling, but that's a faithful representation
 * of what the dataset says, and the simulator's link-resolution stage
 * surfaces dangling links with its own warning.
 *
 * Zero-dependency. Pure function (no I/O, no input mutation).
 */

import type { Document } from '../types.js';
import type { SanityImageAsset } from './sanity-reader.js';

// ── Public API ───────────────────────────────────────────────────

export interface AssetMapResult {
  value: unknown;
  /** Sanity asset `_ref` ids referenced anywhere in the value. */
  assetIds: string[];
}

/** Build a lookup from `SanityImageAsset[]` to id → URL. */
export function buildAssetUrlMap(assets: SanityImageAsset[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of assets) {
    if (a.id && a.url) map.set(a.id, a.url);
  }
  return map;
}

export function mapImageRefsToLinks(value: unknown): AssetMapResult {
  const assetIds = new Set<string>();
  const mapped = walk(value, assetIds);
  return { value: mapped, assetIds: [...assetIds] };
}

export function mapDocumentAssets(
  documents: Document[],
  assets: SanityImageAsset[],
): {
  documents: Document[];
  /** Map of `contentTypeId.fieldId` → set of asset ids actually referenced. */
  assetLinks: Map<string, Set<string>>;
} {
  const assetUrlById = buildAssetUrlMap(assets);
  const assetLinks = new Map<string, Set<string>>();
  const out: Document[] = documents.map(d => {
    const src = (d.data || {}) as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    for (const [fieldId, value] of Object.entries(src)) {
      const { value: mapped, assetIds } = mapImageRefsToLinks(value);
      next[fieldId] = mapped;
      if (assetIds.length > 0) {
        const knownIds = assetIds.filter(id => assetUrlById.has(id));
        if (knownIds.length > 0) {
          const key = `${d.contentType}.${fieldId}`;
          const set = assetLinks.get(key) || new Set<string>();
          for (const id of knownIds) set.add(id);
          assetLinks.set(key, set);
        }
      }
    }
    return { ...d, data: next };
  });
  return { documents: out, assetLinks };
}

// ── Asset metadata writer (mirrors pull-contentful) ──────────────

export interface PullSanityAssetMeta {
  id: string;
  title: string;
  fileName: string;
  contentType: string;
  url: string;
  size: number;
}

/** Convert the SanityImageAsset[] from sanity-reader into the same shape
 *  that pull-contentful writes to `assets/assets.json`. */
export function toAssetMetadata(assets: SanityImageAsset[]): PullSanityAssetMeta[] {
  return assets.map(a => ({
    id: a.id,
    title: a.originalFilename || a.id,
    fileName: a.originalFilename || `${a.id}.${guessExtension(a.mimeType)}`,
    contentType: a.mimeType || 'application/octet-stream',
    url: a.url,
    size: a.size || 0,
  }));
}

// ── Internals ────────────────────────────────────────────────────

function walk(value: unknown, assetIds: Set<string>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map(v => walk(v, assetIds));
  }

  const obj = value as Record<string, unknown>;

  // Sanity image reference → Contentful Link/Asset sys shape. The asset
  // id is preserved verbatim from `_ref` so it matches `assets.json`.
  if (obj._type === 'image' && obj.asset && typeof obj.asset === 'object') {
    const assetRef = obj.asset as Record<string, unknown>;
    const refId = typeof assetRef._ref === 'string' ? assetRef._ref : undefined;
    if (refId) {
      assetIds.add(refId);
      return { sys: { type: 'Link', linkType: 'Asset', id: refId } };
    }
    return obj;
  }

  // Recurse into other objects, preserving keys (and leaving entry refs /
  // RichText documents untouched — they're already shaped correctly).
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    result[k] = walk(v, assetIds);
  }
  return result;
}

function guessExtension(mime: string | undefined): string {
  if (!mime) return 'bin';
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/svg+xml') return 'svg';
  const slash = mime.indexOf('/');
  return slash > -1 ? mime.slice(slash + 1) : 'bin';
}
