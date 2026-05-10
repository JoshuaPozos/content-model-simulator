/**
 * Content Model Simulator — Sanity → Contentful Reference Mapper (v0.6.0 M4)
 *
 * Walks a normalized Sanity document `data` payload and rewrites
 * `{_type: 'reference', _ref}` shapes (including those nested in
 * arrays and objects) into the Contentful Entry-link shape:
 *
 *     { sys: { type: 'Link', linkType: 'Entry', id: <_ref> } }
 *
 * This is what lets the simulator's link-resolution stage (`resolveLinks`)
 * pick up the references and populate `linkedEntryIds` on each entry,
 * and what makes the model graph draw arrows between content types from
 * real data — not just from schema-level `linkContentType` validations.
 *
 * Asset references — `{_type: 'image', asset: {_ref}}` — are intentionally
 * left untouched here. M6 (assets) handles those alongside the asset
 * extraction pass; touching them now would emit Link Asset nodes whose
 * targets don't yet exist in the simulator's asset registry.
 *
 * Zero-dependency. Pure function (no I/O, no mutation of input).
 *
 * Optionally returns the set of distinct target content types observed
 * per field path, which the inference step uses to derive
 * `linkContentType` validations on the resulting schemas.
 */

import type { Document } from '../types.js';

// ── Public API ───────────────────────────────────────────────────

export interface RefMapResult {
  /** The transformed value with refs rewritten in place (deep copy). */
  value: unknown;
  /** Source-doc IDs referenced anywhere within the value (deduplicated). */
  refIds: string[];
}

/**
 * Transform a single value (object/array/primitive) rewriting Sanity refs.
 * Does not need a target-type map — pure shape transformation.
 */
export function mapRefsToContentful(value: unknown): RefMapResult {
  const refIds = new Set<string>();
  const mapped = walk(value, refIds);
  return { value: mapped, refIds: [...refIds] };
}

/**
 * Apply the ref mapping to every document's `data` payload.
 *
 * Returns a parallel array of `Document`s (input not mutated) plus the
 * per-(contentType, field) set of target content types observed — useful
 * for deriving Contentful `linkContentType` validations on schemas.
 */
export function mapDocumentRefs(documents: Document[]): {
  documents: Document[];
  /** Map of `contentTypeId.fieldId` → Set of distinct target content type ids. */
  linkTargets: Map<string, Set<string>>;
} {
  // First pass — build an id → contentType lookup so we can resolve targets.
  const idToType = new Map<string, string>();
  for (const d of documents) {
    if (d.id) idToType.set(d.id, d.contentType);
  }

  const linkTargets = new Map<string, Set<string>>();
  const out: Document[] = documents.map(d => {
    const sourceData = (d.data || {}) as Record<string, unknown>;
    const newData: Record<string, unknown> = {};
    for (const [fieldId, fieldValue] of Object.entries(sourceData)) {
      const { value: newValue, refIds } = mapRefsToContentful(fieldValue);
      newData[fieldId] = newValue;
      if (refIds.length > 0) {
        const key = `${d.contentType}.${fieldId}`;
        const set = linkTargets.get(key) || new Set<string>();
        for (const refId of refIds) {
          const targetType = idToType.get(refId);
          if (targetType) set.add(targetType);
        }
        if (set.size > 0) linkTargets.set(key, set);
      }
    }
    return { ...d, data: newData };
  });

  return { documents: out, linkTargets };
}

// ── Internals ────────────────────────────────────────────────────

function walk(value: unknown, refIds: Set<string>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map(v => walk(v, refIds));
  }

  const obj = value as Record<string, unknown>;

  // Sanity reference → Contentful Entry Link.
  if (obj._type === 'reference' && typeof obj._ref === 'string') {
    refIds.add(obj._ref);
    return {
      sys: {
        type: 'Link',
        linkType: 'Entry',
        id: obj._ref,
      },
    };
  }

  // Image references are NOT entry references — M6 will reshape the
  // whole `{_type: 'image', asset: {_ref}}` to a Link Asset later. Until
  // then we hand it back untouched so the inner `asset._ref` doesn't get
  // misclassified as an entry link.
  if (obj._type === 'image' && obj.asset && typeof obj.asset === 'object') {
    return obj;
  }

  // Recurse into other objects, preserving keys.
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    result[k] = walk(v, refIds);
  }
  return result;
}
