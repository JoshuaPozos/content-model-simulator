/**
 * Content Model Simulator — Schema Inference (v0.6.0 M2 → shared in v0.6.1)
 *
 * Given a set of documents grouped by content type, infer a
 * Contentful-shaped `ContentTypeDefinition` for each: walks each
 * field across all sampled docs, classifies the value shape, and
 * maps it to a Contentful field type (Symbol / Text / Integer /
 * Number / Boolean / Date / Object / RichText / Link / Array<...>).
 *
 * Source-agnostic: detection recognizes both Sanity-shaped values
 * (`{_type: 'reference'}`, `{_type: 'image'}`) and Contentful-shaped
 * sys-Link values (`{sys: {type: 'Link', linkType: 'Entry'/'Asset'}}`),
 * so it works for both `pull-sanity` and `pull-wordpress` after the
 * source-specific mappers have rewritten refs/assets.
 *
 * Zero-dependency. Read-only over the documents.
 *
 * Limitations of this cut (deferred to later milestones):
 * - Multi-locale plugin detection (M7) — `{ en, es, … }` objects are
 *   typed as plain `Object` for now.
 * - Portable Text → RichText (M5) — by the time docs reach here,
 *   the sanity-reader has already collapsed PT to an HTML string, so
 *   these surface as `Text` here. M5 will move PT detection earlier
 *   in the pipeline and emit `RichText` instead.
 * - `linkContentType` validations (later) — refs become `Link/Entry`
 *   without restricting the target type. The simulator works without
 *   it; only field-validation strictness suffers.
 * - `displayField` heuristics — left undefined; the simulator falls
 *   back to its own priority list.
 */

import type { ContentTypeDefinition, ContentTypeField, ContentTypeFieldItems } from '../types.js';

// ── Public API ───────────────────────────────────────────────────

export interface InferenceWarning {
  /** Content type id where the conflict was observed. */
  contentTypeId: string;
  /** Field name where the conflict was observed. */
  fieldId: string;
  /** Short, machine-stable code: `type-conflict`, `array-object`, `unknown-shape`. */
  code: 'type-conflict' | 'array-object' | 'unknown-shape' | 'empty-array';
  /** Human-readable details. */
  message: string;
}

export interface InferenceResult {
  schemas: ContentTypeDefinition[];
  warnings: InferenceWarning[];
}

export interface InferenceOptions {
  /** Threshold (0..1) above which a field present in fewer docs is still considered required. Defaults to 1.0 (must be in every doc). */
  requiredThreshold?: number;
  /** Threshold (0..1) above which a shape is considered "dominant" for the field type. Below it, we warn about type conflict. Defaults to 0.66. */
  dominantThreshold?: number;
  /** Optional map of `contentTypeId.fieldId` → set of target content type ids,
   *  produced by `mapDocumentRefs` from real cross-document refs. When present,
   *  Link Entry fields (and Array<Link Entry> items) get a `linkContentType`
   *  validation derived from the actually-referenced types. */
  linkTargets?: Map<string, Set<string>>;
  /** Optional map of `contentTypeId` → set of field ids that should be flagged
   *  `localized: true` on the inferred schema. Produced by `detectLocales`. */
  localizedFields?: Map<string, Set<string>>;
}

/** Documents grouped by content type (Sanity `_type`). */
export type DocumentSamplesByType = Map<string, Array<Record<string, unknown> | null | undefined>>;

/**
 * Build `ContentTypeDefinition`s by inferring field types from real document samples.
 *
 * Each entry in `samplesByType` is a list of `Document.data` objects (the
 * normalized payloads produced by `sanity-reader`) for one content type.
 */
export function inferSchemas(
  samplesByType: DocumentSamplesByType,
  options: InferenceOptions = {},
): InferenceResult {
  const { requiredThreshold = 1.0, dominantThreshold = 0.66, linkTargets, localizedFields } = options;
  const warnings: InferenceWarning[] = [];

  const schemas: ContentTypeDefinition[] = [...samplesByType.keys()]
    .sort()
    .map(typeId => {
      const samples = (samplesByType.get(typeId) || []).filter(s => s && typeof s === 'object') as Array<Record<string, unknown>>;
      const fields = inferFieldsForType(typeId, samples, { requiredThreshold, dominantThreshold, linkTargets, localizedFields }, warnings);
      return {
        id: typeId,
        name: humanize(typeId),
        description: `Pulled from Sanity (${samples.length} document(s)). Field types inferred automatically — review and adjust as needed.`,
        fields,
      };
    });

  return { schemas, warnings };
}

// ── Field inference ──────────────────────────────────────────────

function inferFieldsForType(
  contentTypeId: string,
  samples: Array<Record<string, unknown>>,
  thresholds: { requiredThreshold: number; dominantThreshold: number; linkTargets?: Map<string, Set<string>>; localizedFields?: Map<string, Set<string>> },
  warnings: InferenceWarning[],
): ContentTypeField[] {
  if (samples.length === 0) return [];

  // Discover all field keys seen across samples, preserving first-seen order.
  const fieldOrder: string[] = [];
  const seenFields = new Set<string>();
  for (const sample of samples) {
    for (const key of Object.keys(sample)) {
      if (!seenFields.has(key)) {
        seenFields.add(key);
        fieldOrder.push(key);
      }
    }
  }

  return fieldOrder.map(fieldId => {
    const values = samples.map(s => s[fieldId]).filter(v => v !== undefined && v !== null);
    const presence = samples.filter(s => s[fieldId] !== undefined && s[fieldId] !== null).length / samples.length;

    const { type, linkType, items, conflict } = inferType(values, fieldId);

    if (conflict) {
      warnings.push({
        contentTypeId,
        fieldId,
        code: 'type-conflict',
        message: conflict,
      });
    }

    const field: ContentTypeField = {
      id: fieldId,
      name: humanize(fieldId),
      type,
    };
    if (linkType) field.linkType = linkType;
    if (items) field.items = items;
    if (presence >= thresholds.requiredThreshold && values.length > 0) field.required = true;
    if (thresholds.localizedFields?.get(contentTypeId)?.has(fieldId)) field.localized = true;

    // Derive `linkContentType` validation from observed refs in the corpus.
    // Only meaningful for Entry links — Asset links are M6 territory.
    const targets = thresholds.linkTargets?.get(`${contentTypeId}.${fieldId}`);
    if (targets && targets.size > 0) {
      const targetList = [...targets].sort();
      if (field.type === 'Link' && field.linkType === 'Entry') {
        field.validations = [{ linkContentType: targetList }];
      } else if (field.type === 'Array' && field.items?.type === 'Link' && field.items.linkType === 'Entry') {
        // Build a new items object so we don't mutate the one returned by mapShape.
        field.items = { ...field.items, validations: [{ linkContentType: targetList }] };
      }
    }

    return field;
  });
}

// ── Value shape detection ────────────────────────────────────────

/** Internal value classification. Maps 1:n to Contentful field types. */
type ValueShape =
  | 'symbol' // string ≤ 256 chars
  | 'text'   // string > 256 chars
  | 'datetime' // ISO 8601 string
  | 'integer'
  | 'number'
  | 'boolean'
  | 'reference' // { _type: 'reference', _ref }
  | 'image'     // { _type: 'image', asset }
  | 'richtext'  // { nodeType: 'document', content: [...] }
  | 'object'    // any other plain object
  | 'array-ref'
  | 'array-asset'
  | 'array-symbol'
  | 'array-text'
  | 'array-object'
  | 'array-empty';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function detectShape(v: unknown): ValueShape | 'unknown' {
  if (typeof v === 'string') {
    if (ISO_DATE_RE.test(v)) return 'datetime';
    return v.length > 256 ? 'text' : 'symbol';
  }
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (Array.isArray(v)) {
    if (v.length === 0) return 'array-empty';
    const inner = v.map(detectShape).filter(s => s !== 'unknown');
    if (inner.length === 0) return 'array-object';
    if (inner.every(s => s === 'reference')) return 'array-ref';
    if (inner.every(s => s === 'image')) return 'array-asset';
    if (inner.every(s => s === 'symbol')) return 'array-symbol';
    if (inner.every(s => s === 'text' || s === 'symbol')) return 'array-text';
    return 'array-object';
  }
  if (v && typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    // Sanity refs / images (pre-mapping)
    if (obj._type === 'reference' && typeof obj._ref === 'string') return 'reference';
    if (obj._type === 'image' && obj.asset && typeof obj.asset === 'object') return 'image';
    // Contentful Link sys shape (post-mapping by sanity-ref-mapper / sanity-asset-mapper)
    const sys = obj.sys as Record<string, unknown> | undefined;
    if (sys && sys.type === 'Link' && sys.linkType === 'Entry') return 'reference';
    if (sys && sys.type === 'Link' && sys.linkType === 'Asset') return 'image';
    // Contentful RichText document
    if (obj.nodeType === 'document' && Array.isArray(obj.content)) return 'richtext';
    return 'object';
  }
  return 'unknown';
}

function inferType(
  values: unknown[],
  fieldId: string,
): { type: ContentTypeField['type']; linkType?: ContentTypeField['linkType']; items?: ContentTypeFieldItems; conflict?: string } {
  if (values.length === 0) {
    // No non-null values observed; fall back to Symbol (cheapest type).
    return { type: 'Symbol' };
  }

  const shapes = values.map(detectShape);
  const counts = new Map<ValueShape | 'unknown', number>();
  for (const s of shapes) counts.set(s, (counts.get(s) || 0) + 1);

  // Pick the most common shape, breaking ties by an order that prefers
  // richer types (Text over Symbol, Number over Integer) — this avoids
  // demoting a field when one value happens to be short or integer.
  const ranked = [...counts.entries()].sort(([a, ca], [b, cb]) => {
    if (ca !== cb) return cb - ca;
    return shapeBias(a) - shapeBias(b);
  });

  const [dominantShape] = ranked[0];
  const dominantCount = ranked[0][1];
  const dominanceRatio = dominantCount / shapes.length;

  const conflict = ranked.length > 1
    ? `Field "${fieldId}" has mixed value shapes (${ranked.map(([s, c]) => `${s}:${c}`).join(', ')}). Inferred as ${dominantShape} based on majority (${Math.round(dominanceRatio * 100)}%).`
    : undefined;

  return mapShape(dominantShape as ValueShape | 'unknown', conflict);
}

/** Tie-break ranking — lower is preferred when frequencies tie. */
function shapeBias(s: ValueShape | 'unknown'): number {
  const order: Array<ValueShape | 'unknown'> = [
    'datetime', 'number', 'integer', 'boolean', 'text', 'symbol',
    'reference', 'image', 'richtext',
    'array-ref', 'array-asset', 'array-text', 'array-symbol', 'array-object', 'array-empty',
    'object', 'unknown',
  ];
  const idx = order.indexOf(s);
  return idx < 0 ? 999 : idx;
}

function mapShape(
  shape: ValueShape | 'unknown',
  conflict?: string,
): { type: ContentTypeField['type']; linkType?: ContentTypeField['linkType']; items?: ContentTypeFieldItems; conflict?: string } {
  switch (shape) {
    case 'symbol': return { type: 'Symbol', conflict };
    case 'text': return { type: 'Text', conflict };
    case 'datetime': return { type: 'Date', conflict };
    case 'integer': return { type: 'Integer', conflict };
    case 'number': return { type: 'Number', conflict };
    case 'boolean': return { type: 'Boolean', conflict };
    case 'reference': return { type: 'Link', linkType: 'Entry', conflict };
    case 'image': return { type: 'Link', linkType: 'Asset', conflict };
    case 'richtext': return { type: 'RichText', conflict };
    case 'object': return { type: 'Object', conflict };
    case 'array-ref': return { type: 'Array', items: { type: 'Link', linkType: 'Entry' }, conflict };
    case 'array-asset': return { type: 'Array', items: { type: 'Link', linkType: 'Asset' }, conflict };
    case 'array-symbol': return { type: 'Array', items: { type: 'Symbol' }, conflict };
    case 'array-text':  return { type: 'Array', items: { type: 'Symbol' }, conflict };
    case 'array-empty': return { type: 'Array', items: { type: 'Symbol' }, conflict };
    case 'array-object': {
      // Contentful arrays can only hold Symbol or Link items. Fall back
      // to plain `Object` (the whole array becomes one Object value),
      // and surface a warning so the user knows to split or restructure.
      const note = (conflict ? conflict + ' ' : '') + 'Contentful arrays only support Symbol/Link items — collapsed to Object.';
      return { type: 'Object', conflict: note };
    }
    case 'unknown':
    default:
      return { type: 'Object', conflict: (conflict ? conflict + ' ' : '') + 'Unknown value shape — fell back to Object.' };
  }
}

// ── Helpers ──────────────────────────────────────────────────────

/** Convert `camelCase` / `snake_case` id → `"Title Case"` display name. */
function humanize(id: string): string {
  return id
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
