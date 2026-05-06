import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateModelGraphHTML } from './model-graph.js';
import type { SimulationReport } from '../types.js';

function makeReport(overrides: Partial<SimulationReport> = {}): SimulationReport {
  return {
    page: 'test',
    timestamp: '2026-05-06T00:00:00Z',
    baseLocale: 'en-US',
    locales: ['en-US'],
    contentTypes: {},
    entries: [],
    assets: [],
    pageEntry: null,
    errors: [],
    warnings: [],
    stats: {
      totalEntries: 0, totalComponents: 0, totalAssets: 0,
      totalCTs: 0, totalLocales: 1, totalErrors: 0, totalWarnings: 0,
    },
    ...overrides,
  };
}

describe('generateModelGraphHTML — schema-derived relationships', () => {
  it('renders a CT with zero entries as a node in the graph', () => {
    const report = makeReport({
      contentTypes: {
        promotion: {
          id: 'promotion', name: 'Promotion', defined: true, entryCount: 0,
          fields: [{ id: 'title', name: 'Title', type: 'Symbol', linkType: null, required: true, localized: false }],
        },
      },
    });

    const html = generateModelGraphHTML(report);
    // The CT id should appear in the embedded data
    assert.ok(html.includes('"promotion"'));
    assert.ok(html.includes('Promotion'));
  });

  it('derives a Promotion → Vehicle edge from linkContentType validation when there are zero entries', () => {
    // Reproduces the bug spotted in example-sanity-migration:
    //   Promotion has 0 entries but its `vehicle` field is Link:Entry
    //   with linkContentType: ['vehicle']. The model graph should still
    //   show the edge because the user designed that relationship.
    const report = makeReport({
      contentTypes: {
        promotion: {
          id: 'promotion', name: 'Promotion', defined: true, entryCount: 0,
          fields: [
            {
              id: 'vehicle',
              name: 'Vehicle',
              type: 'Link',
              linkType: 'Entry',
              required: false,
              localized: false,
              validations: [{ linkContentType: ['vehicle'] }],
            },
          ],
        },
        vehicle: {
          id: 'vehicle', name: 'Vehicle', defined: true, entryCount: 1,
          fields: [{ id: 'model', name: 'Model', type: 'Symbol', linkType: null, required: true, localized: false }],
        },
      },
    });

    const html = generateModelGraphHTML(report);

    // The relationship array must contain the schema-derived edge
    const rels = html.match(/"ctRelationships":\[(.*?)\]/);
    assert.ok(rels, 'ctRelationships field should be present in embedded data');
    const relsJson = JSON.parse('[' + rels[1] + ']') as Array<{ from: string; to: string; count: number }>;
    const promoEdge = relsJson.find(r => r.from === 'promotion' && r.to === 'vehicle');
    assert.ok(promoEdge, 'edge promotion → vehicle should exist');
    assert.equal(promoEdge.count, 0, 'edge should have count: 0 since no entries');
  });

  it('also derives edges from Array<Link:Entry> items.validations.linkContentType', () => {
    const report = makeReport({
      contentTypes: {
        catalog: {
          id: 'catalog', name: 'Catalog', defined: true, entryCount: 0,
          fields: [
            {
              id: 'products',
              name: 'Products',
              type: 'Array',
              linkType: null,
              required: false,
              localized: false,
              items: {
                type: 'Link',
                linkType: 'Entry',
                validations: [{ linkContentType: ['product'] }],
              },
            },
          ],
        },
        product: {
          id: 'product', name: 'Product', defined: true, entryCount: 0,
          fields: [{ id: 'name', name: 'Name', type: 'Symbol', linkType: null, required: true, localized: false }],
        },
      },
    });

    const html = generateModelGraphHTML(report);
    const rels = html.match(/"ctRelationships":\[(.*?)\]/);
    assert.ok(rels);
    const relsJson = JSON.parse('[' + rels[1] + ']') as Array<{ from: string; to: string; count: number }>;
    assert.ok(
      relsJson.find(r => r.from === 'catalog' && r.to === 'product'),
      'edge catalog → product should exist (Array<Link> with linkContentType)',
    );
  });

  it('does NOT add schema-derived edges for fields without linkContentType', () => {
    // Plain Link:Entry without linkContentType validation — the field can
    // link to any CT, so we cannot derive a target. Should produce no edge.
    const report = makeReport({
      contentTypes: {
        thing: {
          id: 'thing', name: 'Thing', defined: true, entryCount: 0,
          fields: [
            { id: 'related', name: 'Related', type: 'Link', linkType: 'Entry', required: false, localized: false },
          ],
        },
      },
    });

    const html = generateModelGraphHTML(report);
    const rels = html.match(/"ctRelationships":\[(.*?)\]/);
    assert.ok(rels);
    const relsJson = JSON.parse('[' + rels[1] + ']') as Array<{ from: string; to: string }>;
    assert.equal(relsJson.length, 0, 'no edges should be derived without linkContentType');
  });
});
