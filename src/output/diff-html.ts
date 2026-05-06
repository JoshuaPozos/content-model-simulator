/**
 * Content Model Simulator — Visual HTML Diff
 *
 * Renders a SchemaDiffResult or ReportDiffResult as a self-contained
 * HTML page with KPI cards + drilldown sections. Zero external assets.
 *
 * Two modes, auto-detected:
 *   - Schema-only diff (input: SchemaDiffResult)        → CT/field changes only
 *   - Full report diff (input: ReportDiffResult)        → adds entry counts,
 *                                                          issues (added/resolved),
 *                                                          and stats deltas
 *
 * Design rationale: content-model diffs are structured, not line-level. A
 * git-style unified/split view loses the point. Summary cards plus
 * collapsible per-CT detail panels surface the changes that matter (added
 * fields, type changes, validation drift, entry-count shifts) without
 * making the user diff text by hand.
 */

import type { SchemaDiffResult, ContentTypeChange, FieldChange } from '../core/schema-diff.js';
import type { ReportDiffResult } from '../core/report-diff.js';

export interface DiffHTMLOptions {
  /** Page title override (default: "Diff: <oldName> → <newName>" or "Schema Diff"). */
  title?: string;
  /** Extra CSS appended after the built-in stylesheet. */
  templateCSS?: string;
  /** Extra HTML inserted into <head> (e.g. fonts, analytics). */
  templateHead?: string;
}

type AnyDiff = SchemaDiffResult | ReportDiffResult;

export function generateDiffHTML(result: AnyDiff, options: DiffHTMLOptions = {}): string {
  const isReportDiff = 'schemaDiff' in result;
  const schemaDiff = isReportDiff ? result.schemaDiff : result;
  const reportDiff = isReportDiff ? result : null;

  const oldLabel = reportDiff?.oldName ?? 'old';
  const newLabel = reportDiff?.newName ?? 'new';
  const title = options.title ?? (reportDiff ? `Diff: ${oldLabel} → ${newLabel}` : 'Schema Diff');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<style>${BASE_CSS}${options.templateCSS ?? ''}</style>
${options.templateHead ?? ''}
</head>
<body>
<div class="topbar">
  <span class="logo">Content Model Simulator</span>
  <span class="sep">·</span>
  <span class="page-name">${reportDiff
    ? `${esc(oldLabel)} <span class="arrow">→</span> ${esc(newLabel)}`
    : 'Schema Diff'}</span>
</div>

<div class="container">
  ${renderKPIs(schemaDiff, reportDiff)}
  ${renderSchemaChanges(schemaDiff)}
  ${reportDiff ? renderEntryCounts(reportDiff) : ''}
  ${reportDiff ? renderIssues(reportDiff) : ''}
  ${reportDiff ? renderStats(reportDiff) : ''}
</div>
</body>
</html>
`;
}

// ── KPI row ──────────────────────────────────────────────────────

function renderKPIs(schemaDiff: SchemaDiffResult, reportDiff: ReportDiffResult | null): string {
  const cards: Array<{ label: string; value: string; tone: 'added' | 'removed' | 'changed' | 'neutral' }> = [
    { label: 'Content types added', value: `+${schemaDiff.summary.added}`, tone: 'added' },
    { label: 'Content types removed', value: `−${schemaDiff.summary.removed}`, tone: 'removed' },
    { label: 'Content types changed', value: `${schemaDiff.summary.changed}`, tone: 'changed' },
  ];

  if (reportDiff) {
    const entryDelta = reportDiff.entryDiff.totalNew - reportDiff.entryDiff.totalOld;
    cards.push({
      label: 'Entries Δ',
      value: signed(entryDelta),
      tone: entryDelta === 0 ? 'neutral' : entryDelta > 0 ? 'added' : 'removed',
    });

    const errorsAdded = reportDiff.errorDiff.added.length;
    const errorsResolved = reportDiff.errorDiff.resolved.length;
    if (errorsAdded > 0 || errorsResolved > 0) {
      cards.push({
        label: 'Errors',
        value: `+${errorsAdded} / −${errorsResolved}`,
        tone: errorsAdded > errorsResolved ? 'removed' : errorsResolved > 0 ? 'added' : 'neutral',
      });
    }

    const warningsAdded = reportDiff.warningDiff.added.length;
    const warningsResolved = reportDiff.warningDiff.resolved.length;
    if (warningsAdded > 0 || warningsResolved > 0) {
      cards.push({
        label: 'Warnings',
        value: `+${warningsAdded} / −${warningsResolved}`,
        tone: warningsAdded > warningsResolved ? 'changed' : warningsResolved > 0 ? 'added' : 'neutral',
      });
    }
  }

  return `
<div class="kpi-row">
  ${cards.map(c => `
    <div class="kpi kpi-${c.tone}">
      <div class="kpi-num">${esc(c.value)}</div>
      <div class="kpi-label">${esc(c.label)}</div>
    </div>
  `).join('')}
</div>`;
}

// ── Schema changes ───────────────────────────────────────────────

function renderSchemaChanges(schemaDiff: SchemaDiffResult): string {
  const { changes, summary } = schemaDiff;
  if (changes.length === 0) {
    return `
<section>
  <h2>Schema changes</h2>
  <div class="empty">No schema changes. ${summary.unchanged} content type${summary.unchanged === 1 ? '' : 's'} unchanged.</div>
</section>`;
  }

  return `
<section>
  <h2>Schema changes <span class="count">(${changes.length})</span></h2>
  ${changes.map(renderCTChange).join('')}
</section>`;
}

function renderCTChange(ct: ContentTypeChange): string {
  const fieldHtml = ct.fieldChanges.length > 0
    ? `<ul class="field-list">${ct.fieldChanges.map(renderFieldChange).join('')}</ul>`
    : '<div class="empty-fields">No field changes.</div>';

  return `
<div class="ct-card ct-${ct.kind}">
  <div class="ct-head">
    <span class="kind-badge kind-${ct.kind}">${kindLabel(ct.kind)}</span>
    <span class="ct-id">${esc(ct.contentTypeId)}</span>
  </div>
  ${fieldHtml}
</div>`;
}

function renderFieldChange(f: FieldChange): string {
  const sym = { added: '+', removed: '−', changed: '~', reordered: '↕' }[f.kind];
  return `<li class="field field-${f.kind}">
  <span class="field-sym">${sym}</span>
  <span class="field-id">${esc(f.fieldId)}</span>
  ${f.details ? `<span class="field-details">${esc(f.details)}</span>` : ''}
</li>`;
}

// ── Entry counts ─────────────────────────────────────────────────

function renderEntryCounts(reportDiff: ReportDiffResult): string {
  const rows = reportDiff.entryDiff.byContentType;
  if (rows.length === 0) return '';

  const maxAbs = Math.max(...rows.map(r => Math.max(r.oldCount, r.newCount)), 1);

  return `
<section>
  <h2>Entry counts <span class="count">(${rows.length} content type${rows.length === 1 ? '' : 's'})</span></h2>
  <table class="counts">
    <thead><tr><th>Content type</th><th>Old</th><th>New</th><th>Δ</th><th></th></tr></thead>
    <tbody>
      ${rows.map(r => `
        <tr>
          <td class="ct-name">${esc(r.contentTypeId)}</td>
          <td class="num">${r.oldCount}</td>
          <td class="num">${r.newCount}</td>
          <td class="num delta-${r.delta > 0 ? 'pos' : r.delta < 0 ? 'neg' : 'zero'}">${signed(r.delta)}</td>
          <td class="bar-cell">
            <div class="bar-track">
              <div class="bar bar-old" style="width: ${(r.oldCount / maxAbs * 100).toFixed(1)}%"></div>
              <div class="bar bar-new" style="width: ${(r.newCount / maxAbs * 100).toFixed(1)}%"></div>
            </div>
          </td>
        </tr>
      `).join('')}
    </tbody>
    <tfoot>
      <tr>
        <td>Total</td>
        <td class="num">${reportDiff.entryDiff.totalOld}</td>
        <td class="num">${reportDiff.entryDiff.totalNew}</td>
        <td class="num delta-${reportDiff.entryDiff.totalNew - reportDiff.entryDiff.totalOld > 0 ? 'pos' : reportDiff.entryDiff.totalNew - reportDiff.entryDiff.totalOld < 0 ? 'neg' : 'zero'}">${signed(reportDiff.entryDiff.totalNew - reportDiff.entryDiff.totalOld)}</td>
        <td></td>
      </tr>
    </tfoot>
  </table>
</section>`;
}

// ── Issues ───────────────────────────────────────────────────────

function renderIssues(reportDiff: ReportDiffResult): string {
  const sections: string[] = [];

  for (const [kind, diff] of [['Errors', reportDiff.errorDiff], ['Warnings', reportDiff.warningDiff]] as const) {
    if (diff.added.length === 0 && diff.resolved.length === 0) continue;

    sections.push(`
<div class="issues-block">
  <h3>${kind} <span class="count">+${diff.added.length} / −${diff.resolved.length}</span></h3>
  ${diff.added.length > 0 ? `
    <h4 class="issues-h4 added">Added (${diff.added.length})</h4>
    <ul class="issue-list added">${diff.added.map(renderIssue).join('')}</ul>
  ` : ''}
  ${diff.resolved.length > 0 ? `
    <h4 class="issues-h4 resolved">Resolved (${diff.resolved.length})</h4>
    <ul class="issue-list resolved">${diff.resolved.map(renderIssue).join('')}</ul>
  ` : ''}
</div>`);
  }

  if (sections.length === 0) return '';

  return `
<section>
  <h2>Validation issues</h2>
  ${sections.join('')}
</section>`;
}

function renderIssue(issue: { type: string; contentType?: string; field?: string; entryId?: string; message?: string }): string {
  const loc = [issue.contentType, issue.field, issue.entryId].filter(Boolean).join('.');
  return `<li>
  <span class="issue-type">${esc(issue.type)}</span>
  ${loc ? `<span class="issue-loc">${esc(loc)}</span>` : ''}
  ${issue.message ? `<span class="issue-msg">${esc(issue.message)}</span>` : ''}
</li>`;
}

// ── Stats ────────────────────────────────────────────────────────

function renderStats(reportDiff: ReportDiffResult): string {
  const stats = reportDiff.statsDiff.filter(s => s.delta !== 0);
  if (stats.length === 0) return '';

  return `
<section>
  <h2>Stats <span class="count">(${stats.length} changed)</span></h2>
  <table class="stats">
    <thead><tr><th>Metric</th><th>Old</th><th>New</th><th>Δ</th></tr></thead>
    <tbody>
      ${stats.map(s => `
        <tr>
          <td>${esc(s.key)}</td>
          <td class="num">${s.old}</td>
          <td class="num">${s.new}</td>
          <td class="num delta-${s.delta > 0 ? 'pos' : s.delta < 0 ? 'neg' : 'zero'}">${signed(s.delta)}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>
</section>`;
}

// ── Helpers ──────────────────────────────────────────────────────

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function signed(n: number): string {
  if (n === 0) return '0';
  return n > 0 ? `+${n}` : `${n}`;
}

function kindLabel(k: 'added' | 'removed' | 'changed' | 'reordered'): string {
  return { added: '+ added', removed: '− removed', changed: '~ changed', reordered: '↕ reordered' }[k];
}

// ═══════════════════════════════════════════════════════════════════
// Embedded CSS — matches the content-browser / model-graph aesthetic.
// ═══════════════════════════════════════════════════════════════════
const BASE_CSS = `
:root {
  --blue: #0059C8; --blue-light: #E8F0FE;
  --green: #36B37E; --green-bg: #E3FCEF; --green-text: #006644;
  --orange: #FF991F; --orange-bg: #FFFAE6; --orange-text: #8B5A00;
  --red: #DE350B; --red-bg: #FFEBE6; --red-text: #BF2600;
  --gray-50: #FAFBFC; --gray-100: #F4F5F7; --gray-200: #EBECF0;
  --gray-300: #DFE1E6; --gray-400: #C1C7D0; --gray-500: #6B778C;
  --gray-600: #505F79; --gray-700: #344563; --gray-800: #172B4D;
  --white: #FFFFFF; --radius: 6px; --shadow-sm: 0 1px 3px rgba(0,0,0,0.08);
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: var(--gray-50); color: var(--gray-800); min-height: 100vh; font-size: 14px; line-height: 1.5; }
.topbar { display: flex; align-items: center; padding: 0 24px; height: 56px; background: var(--white); border-bottom: 1px solid var(--gray-200); position: sticky; top: 0; z-index: 100; gap: 8px; }
.topbar .logo { font-weight: 700; font-size: 0.95rem; color: var(--blue); }
.topbar .sep { color: var(--gray-300); }
.topbar .page-name { font-size: 0.85rem; color: var(--gray-600); }
.topbar .arrow { color: var(--gray-400); padding: 0 4px; }
.container { max-width: 1100px; margin: 0 auto; padding: 32px 24px; }

/* KPI cards */
.kpi-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 32px; }
.kpi { background: var(--white); border: 1px solid var(--gray-200); border-radius: var(--radius); padding: 16px 18px; box-shadow: var(--shadow-sm); border-left: 3px solid var(--gray-300); }
.kpi-num { font-size: 1.6rem; font-weight: 600; color: var(--gray-800); font-variant-numeric: tabular-nums; }
.kpi-label { font-size: 0.72rem; color: var(--gray-500); text-transform: uppercase; letter-spacing: 0.5px; margin-top: 4px; }
.kpi-added { border-left-color: var(--green); }
.kpi-added .kpi-num { color: var(--green-text); }
.kpi-removed { border-left-color: var(--red); }
.kpi-removed .kpi-num { color: var(--red-text); }
.kpi-changed { border-left-color: var(--orange); }
.kpi-changed .kpi-num { color: var(--orange-text); }
.kpi-neutral { border-left-color: var(--gray-300); }

/* Sections */
section { margin-bottom: 32px; }
h2 { font-size: 1.05rem; color: var(--gray-700); margin-bottom: 12px; font-weight: 600; }
h2 .count { color: var(--gray-500); font-weight: 400; font-size: 0.9rem; margin-left: 6px; }
h3 { font-size: 0.95rem; color: var(--gray-700); margin: 16px 0 8px; font-weight: 600; }
h3 .count { color: var(--gray-500); font-weight: 400; font-size: 0.85rem; margin-left: 6px; }
.empty, .empty-fields { color: var(--gray-500); padding: 12px 16px; background: var(--white); border: 1px dashed var(--gray-300); border-radius: var(--radius); }

/* CT cards */
.ct-card { background: var(--white); border: 1px solid var(--gray-200); border-left: 3px solid var(--gray-300); border-radius: var(--radius); margin-bottom: 10px; overflow: hidden; box-shadow: var(--shadow-sm); }
.ct-card.ct-added { border-left-color: var(--green); }
.ct-card.ct-removed { border-left-color: var(--red); }
.ct-card.ct-changed { border-left-color: var(--orange); }
.ct-card.ct-reordered { border-left-color: var(--blue); }
.ct-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px; background: var(--gray-50); border-bottom: 1px solid var(--gray-100); }
.ct-id { font-weight: 600; font-family: 'SF Mono', Menlo, monospace; color: var(--gray-800); }
.kind-badge { font-size: 0.7rem; padding: 2px 8px; border-radius: 3px; text-transform: uppercase; letter-spacing: 0.4px; font-weight: 600; }
.kind-added { background: var(--green-bg); color: var(--green-text); }
.kind-removed { background: var(--red-bg); color: var(--red-text); }
.kind-changed { background: var(--orange-bg); color: var(--orange-text); }
.kind-reordered { background: var(--blue-light); color: var(--blue); }

/* Field list */
.field-list { list-style: none; padding: 8px 16px 12px; }
.field { display: flex; align-items: baseline; gap: 8px; padding: 4px 0; font-family: 'SF Mono', Menlo, monospace; font-size: 0.85rem; }
.field-sym { display: inline-block; width: 14px; text-align: center; font-weight: 700; }
.field-added .field-sym { color: var(--green-text); }
.field-removed .field-sym { color: var(--red-text); }
.field-changed .field-sym { color: var(--orange-text); }
.field-reordered .field-sym { color: var(--blue); }
.field-id { color: var(--gray-800); }
.field-details { color: var(--gray-500); font-size: 0.78rem; }

/* Tables */
table { width: 100%; border-collapse: collapse; background: var(--white); border-radius: var(--radius); overflow: hidden; box-shadow: var(--shadow-sm); }
table th, table td { padding: 10px 14px; text-align: left; border-bottom: 1px solid var(--gray-100); font-size: 0.85rem; }
table th { background: var(--gray-50); color: var(--gray-500); font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600; }
table tfoot td { font-weight: 600; background: var(--gray-50); border-top: 2px solid var(--gray-200); }
.num { font-variant-numeric: tabular-nums; text-align: right; font-family: 'SF Mono', Menlo, monospace; }
.delta-pos { color: var(--green-text); }
.delta-neg { color: var(--red-text); }
.delta-zero { color: var(--gray-400); }
.ct-name { font-family: 'SF Mono', Menlo, monospace; }

/* Bars */
.bar-cell { width: 200px; padding: 0 12px; }
.bar-track { position: relative; height: 18px; background: var(--gray-100); border-radius: 3px; overflow: hidden; }
.bar { position: absolute; top: 0; height: 9px; }
.bar-old { background: var(--gray-400); top: 0; }
.bar-new { background: var(--blue); top: 9px; }

/* Issues */
.issues-block { margin-bottom: 18px; }
.issues-h4 { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.5px; color: var(--gray-500); margin: 12px 0 6px; font-weight: 600; }
.issues-h4.added { color: var(--red-text); }
.issues-h4.resolved { color: var(--green-text); }
.issue-list { list-style: none; background: var(--white); border: 1px solid var(--gray-200); border-radius: var(--radius); overflow: hidden; }
.issue-list.added { border-left: 3px solid var(--red); }
.issue-list.resolved { border-left: 3px solid var(--green); }
.issue-list li { display: flex; align-items: baseline; gap: 10px; padding: 8px 14px; border-bottom: 1px solid var(--gray-100); font-size: 0.85rem; }
.issue-list li:last-child { border-bottom: none; }
.issue-type { font-family: 'SF Mono', Menlo, monospace; font-size: 0.78rem; padding: 2px 6px; background: var(--gray-100); border-radius: 3px; color: var(--gray-700); white-space: nowrap; }
.issue-loc { font-family: 'SF Mono', Menlo, monospace; color: var(--gray-600); font-size: 0.8rem; }
.issue-msg { color: var(--gray-700); flex: 1; }
`;
