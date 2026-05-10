/**
 * Content Model Simulator — Locale Detector + Expander (v0.6.0 M7 → shared in v0.6.1)
 *
 * Detects locale-shaped values in normalized source documents
 * (`{en: '…', es: '…'}` — a plain object whose keys all match a locale
 * code pattern) and rewrites the corpus so each `Document` carries
 * exactly one locale tag, mirroring what `cms-sim simulate` expects.
 *
 * Source-agnostic: only inspects the *value* shape, never the
 * surrounding document's content type or origin. Works equally well
 * for Sanity NDJSON exports and WordPress WXR-derived documents (when
 * a plugin like Polylang stores translations on the same field).
 *
 * Without this pass the schema-inference step classifies localized
 * fields as plain `Object` and the simulator can't merge entries across
 * locale variants. With it, each Sanity doc fans out to N docs (one per
 * locale found), each field whose value was `{en, es}` collapses to that
 * locale's value, and the inferred schema marks the field `localized:
 * true`.
 *
 * Locale detection rules:
 * - Object's keys all match `^[a-z]{2,3}(-[A-Z]{2})?$` (e.g., `en`,
 *   `en-US`, `pt-BR`).
 * - No `_type`, `sys`, or `nodeType` keys (avoids treating Sanity
 *   special types, Link shapes, or RichText documents as locales).
 * - At least one key.
 *
 * Localization is detected per (contentType, field) so the same field
 * name across two CTs can be localized in one and not the other.
 *
 * Pure functions, zero-dependency, no input mutation.
 */

import type { Document } from '../types.js';

// ── Public API ───────────────────────────────────────────────────

export interface LocaleDetectionResult {
  /** Distinct locale codes observed across all locale-shaped values. */
  locales: string[];
  /** Map of `contentTypeId` → set of field ids that are localized. */
  localizedFields: Map<string, Set<string>>;
}

export function detectLocales(documents: Document[]): LocaleDetectionResult {
  const locales = new Set<string>();
  const localizedFields = new Map<string, Set<string>>();

  for (const d of documents) {
    const data = (d.data || {}) as Record<string, unknown>;
    for (const [fieldId, value] of Object.entries(data)) {
      const keys = localeShapeKeys(value);
      if (!keys) continue;
      keys.forEach(k => locales.add(k));
      const ctSet = localizedFields.get(d.contentType) || new Set<string>();
      ctSet.add(fieldId);
      localizedFields.set(d.contentType, ctSet);
    }
  }

  return { locales: [...locales].sort(), localizedFields };
}

export interface ExpandOptions {
  /** The base locale (used as fallback when a doc is missing a value for some locale). */
  baseLocale: string;
}

export function expandDocumentsByLocale(
  documents: Document[],
  locales: string[],
  localizedFields: Map<string, Set<string>>,
  options: ExpandOptions,
): Document[] {
  const { baseLocale } = options;
  if (locales.length === 0) {
    // No multi-locale detected — just tag every doc with the base locale.
    return documents.map(d => ({ ...d, locale: d.locale || baseLocale }));
  }

  const out: Document[] = [];
  for (const d of documents) {
    const ctLocalized = localizedFields.get(d.contentType) || new Set<string>();
    const data = (d.data || {}) as Record<string, unknown>;

    // Decide per-doc whether to fan out across all locales:
    //  - Sanity-style: this doc has at least one field with a `{en, es}`
    //    shape → fan out, picking each locale's value
    //  - WordPress+Polylang-style: this doc has no locale-shaped values but
    //    carries a per-doc locale tag → emit a single variant tagged with
    //    its own locale (don't duplicate content across locales)
    const hasLocaleShapedValue = [...ctLocalized].some(fieldId => {
      const v = data[fieldId];
      return v !== undefined && localeShapeKeys(v);
    });

    if (!hasLocaleShapedValue) {
      out.push({ ...d, locale: d.locale || baseLocale });
      continue;
    }

    for (const locale of locales) {
      const next: Record<string, unknown> = {};
      for (const [fieldId, value] of Object.entries(data)) {
        if (ctLocalized.has(fieldId) && localeShapeKeys(value)) {
          const obj = value as Record<string, unknown>;
          // Prefer the exact locale, fall back to baseLocale, then any value.
          if (locale in obj) next[fieldId] = obj[locale];
          else if (baseLocale in obj) next[fieldId] = obj[baseLocale];
          // Otherwise: leave the field out for this locale (Contentful treats
          // it as null/empty, which is the closest equivalent).
        } else {
          next[fieldId] = value;
        }
      }
      // Only emit the locale variant when at least one localized field has a
      // value, OR the doc has at least one non-localized field. (An entirely
      // empty doc is meaningless.)
      if (Object.keys(next).length > 0) {
        out.push({ ...d, locale, data: next });
      }
    }
  }
  return out;
}

// ── Internals ────────────────────────────────────────────────────

/** Locale code: ISO 639-1/2 lowercase + optional ISO 3166 uppercase. */
const LOCALE_CODE_RE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

/**
 * Returns the array of locale-key strings if `value` is a locale-shaped
 * object, otherwise `null`. Caller uses the truthy check.
 */
function localeShapeKeys(value: unknown): string[] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  // Skip Sanity special types, Contentful Link shapes, RichText documents.
  if ('_type' in obj || 'sys' in obj || 'nodeType' in obj) return null;
  const keys = Object.keys(obj);
  if (keys.length === 0) return null;
  if (!keys.every(k => LOCALE_CODE_RE.test(k))) return null;
  return keys;
}
