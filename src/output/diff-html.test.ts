import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateDiffHTML } from './diff-html.js';
import type { SchemaDiffResult } from '../core/schema-diff.js';
import type { ReportDiffResult } from '../core/report-diff.js';

// ── Fixtures ──────────────────────────────────────────────────────

function schemaDiffFixture(): SchemaDiffResult {
  return {
    changes: [
      {
        contentTypeId: 'blogPost',
        kind: 'changed',
        fieldChanges: [
          { fieldId: 'heroImage', kind: 'added' },
          { fieldId: 'author', kind: 'changed', details: 'type: Symbol → Link' },
          { fieldId: 'tags', kind: 'reordered', details: 'position: 4 → 2' },
        ],
      },
      {
        contentTypeId: 'eventCategory',
        kind: 'added',
        fieldChanges: [
          { fieldId: 'name', kind: 'added' },
          { fieldId: 'slug', kind: 'added' },
        ],
      },
      {
        contentTypeId: 'oldThing',
        kind: 'removed',
        fieldChanges: [],
      },
    ],
    summary: { added: 1, removed: 1, changed: 1, unchanged: 5 },
  };
}

function reportDiffFixture(): ReportDiffResult {
  return {
    oldName: 'blog-v1',
    newName: 'blog-v2',
    oldTimestamp: '2026-05-01T00:00:00Z',
    newTimestamp: '2026-05-06T00:00:00Z',
    schemaDiff: schemaDiffFixture(),
    entryDiff: {
      byContentType: [
        { contentTypeId: 'blogPost', oldCount: 12, newCount: 18, delta: 6 },
        { contentTypeId: 'author', oldCount: 4, newCount: 6, delta: 2 },
        { contentTypeId: 'oldThing', oldCount: 3, newCount: 0, delta: -3 },
      ],
      totalOld: 19,
      totalNew: 24,
    },
    errorDiff: {
      added: [{ type: 'REQUIRED_FIELD_MISSING', contentType: 'blogPost', field: 'heroImage' }],
      resolved: [{ type: 'DUPLICATE_FIELD', contentType: 'author', field: 'email' }],
    },
    warningDiff: {
      added: [{ type: 'NULL_FIELD', entryId: 'a-1', field: 'bio' }],
      resolved: [],
    },
    statsDiff: [
      { key: 'totalEntries', old: 19, new: 24, delta: 5 },
      { key: 'totalErrors', old: 1, new: 1, delta: 0 },
      { key: 'totalWarnings', old: 2, new: 3, delta: 1 },
    ],
  };
}

// ── Tests ─────────────────────────────────────────────────────────

describe('generateDiffHTML — schema-only mode', () => {
  it('returns valid HTML with doctype and required tags', () => {
    const html = generateDiffHTML(schemaDiffFixture());
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(html.includes('<title>Schema Diff</title>'));
    assert.ok(html.includes('</html>'));
  });

  it('includes KPI cards with summary counts', () => {
    const html = generateDiffHTML(schemaDiffFixture());
    assert.ok(html.includes('Content types added'));
    assert.ok(html.includes('Content types removed'));
    assert.ok(html.includes('Content types changed'));
    assert.ok(html.includes('+1')); // added count
    assert.ok(html.includes('−1')); // removed count
  });

  it('renders each content type change with kind badge', () => {
    const html = generateDiffHTML(schemaDiffFixture());
    assert.ok(html.includes('blogPost'));
    assert.ok(html.includes('eventCategory'));
    assert.ok(html.includes('oldThing'));
    assert.ok(html.includes('kind-added'));
    assert.ok(html.includes('kind-removed'));
    assert.ok(html.includes('kind-changed'));
  });

  it('renders field changes with the right symbols', () => {
    const html = generateDiffHTML(schemaDiffFixture());
    assert.ok(html.includes('heroImage'));
    assert.ok(html.includes('author'));
    assert.ok(html.includes('type: Symbol → Link'));
    assert.ok(html.includes('position: 4 → 2'));
    assert.ok(html.includes('field-reordered'));
  });

  it('does NOT include report-only sections when given schema-only diff', () => {
    const html = generateDiffHTML(schemaDiffFixture());
    assert.ok(!html.includes('Entry counts'));
    assert.ok(!html.includes('Validation issues'));
    assert.ok(!html.includes('<h2>Stats'));
  });
});

describe('generateDiffHTML — full report mode', () => {
  it('uses report names in the title and topbar', () => {
    const html = generateDiffHTML(reportDiffFixture());
    assert.ok(html.includes('<title>Diff: blog-v1 → blog-v2</title>'));
    assert.ok(html.includes('blog-v1'));
    assert.ok(html.includes('blog-v2'));
  });

  it('includes entry-count table with bars', () => {
    const html = generateDiffHTML(reportDiffFixture());
    assert.ok(html.includes('Entry counts'));
    assert.ok(html.includes('blogPost'));
    assert.ok(html.includes('+6'));
    assert.ok(html.includes('-3'));
    assert.ok(html.includes('class="bar bar-old"'));
    assert.ok(html.includes('class="bar bar-new"'));
  });

  it('includes added and resolved validation issues', () => {
    const html = generateDiffHTML(reportDiffFixture());
    assert.ok(html.includes('Validation issues'));
    assert.ok(html.includes('REQUIRED_FIELD_MISSING'));
    assert.ok(html.includes('DUPLICATE_FIELD'));
    assert.ok(html.includes('NULL_FIELD'));
    assert.ok(html.includes('blogPost.heroImage'));
  });

  it('includes stats section with non-zero deltas', () => {
    const html = generateDiffHTML(reportDiffFixture());
    assert.ok(html.includes('<h2>Stats'));
    assert.ok(html.includes('totalEntries'));
    assert.ok(html.includes('totalWarnings'));
    // totalErrors has delta=0 so it should be filtered out
    assert.ok(!html.includes('<td>totalErrors</td>'));
  });

  it('shows entry delta KPI', () => {
    const html = generateDiffHTML(reportDiffFixture());
    assert.ok(html.includes('Entries Δ'));
    assert.ok(html.includes('+5')); // 24 - 19
  });
});

describe('generateDiffHTML — empty / edge cases', () => {
  it('handles empty schema diff with friendly message', () => {
    const empty: SchemaDiffResult = {
      changes: [],
      summary: { added: 0, removed: 0, changed: 0, unchanged: 5 },
    };
    const html = generateDiffHTML(empty);
    assert.ok(html.includes('No schema changes'));
    assert.ok(html.includes('5 content types unchanged'));
  });

  it('escapes HTML entities in IDs and messages', () => {
    const malicious: SchemaDiffResult = {
      changes: [
        {
          contentTypeId: '<script>alert(1)</script>',
          kind: 'added',
          fieldChanges: [{ fieldId: 'x"onerror="', kind: 'added' }],
        },
      ],
      summary: { added: 1, removed: 0, changed: 0, unchanged: 0 },
    };
    const html = generateDiffHTML(malicious);
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(!html.match(/x"onerror="/));
    assert.ok(html.includes('&quot;'));
  });

  it('honors templateCSS and templateHead options', () => {
    const html = generateDiffHTML(schemaDiffFixture(), {
      templateCSS: '.custom-marker { color: red; }',
      templateHead: '<meta name="custom" content="x">',
    });
    assert.ok(html.includes('.custom-marker { color: red; }'));
    assert.ok(html.includes('<meta name="custom" content="x">'));
  });

  it('honors title option', () => {
    const html = generateDiffHTML(schemaDiffFixture(), { title: 'My Custom Title' });
    assert.ok(html.includes('<title>My Custom Title</title>'));
  });
});
