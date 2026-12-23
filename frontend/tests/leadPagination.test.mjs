import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatLeadCountLabel,
  mergePaginatedLeads,
  computeHasMore,
  getPaginationState,
} from '../src/lib/leadPagination.mjs';

test('All Leads count displays actual total (150) regardless of loaded page size (20, 40, 60, 150)', () => {
  const totalCount = 150;
  let loaded = [];

  // Initial loading state does not flash 0
  assert.equal(formatLeadCountLabel({ totalCount: 0, loading: true, loadedCount: 0, upgraded: false }), '—');

  // Page 1: 20 loaded, total 150
  const page1 = Array.from({ length: 20 }, (_, i) => ({ id: `lead-${i + 1}` }));
  loaded = mergePaginatedLeads(loaded, page1, false);
  assert.equal(loaded.length, 20);
  assert.equal(computeHasMore(0, page1.length, totalCount), true);
  assert.equal(formatLeadCountLabel({ totalCount, loading: false, loadedCount: loaded.length, upgraded: false }), '150');

  // Page 2 (Load More): 40 loaded, total still 150
  const page2 = Array.from({ length: 20 }, (_, i) => ({ id: `lead-${i + 21}` }));
  loaded = mergePaginatedLeads(loaded, page2, true);
  assert.equal(loaded.length, 40);
  assert.equal(computeHasMore(20, page2.length, totalCount), true);
  assert.equal(formatLeadCountLabel({ totalCount, loading: false, loadedCount: loaded.length, upgraded: false }), '150');

  // Page 3 (Load More): 60 loaded, total still 150
  const page3 = Array.from({ length: 20 }, (_, i) => ({ id: `lead-${i + 41}` }));
  loaded = mergePaginatedLeads(loaded, page3, true);
  assert.equal(loaded.length, 60);
  assert.equal(computeHasMore(40, page3.length, totalCount), true);
  assert.equal(formatLeadCountLabel({ totalCount, loading: false, loadedCount: loaded.length, upgraded: false }), '150');

  // All 150 loaded
  const rest = Array.from({ length: 90 }, (_, i) => ({ id: `lead-${i + 61}` }));
  loaded = mergePaginatedLeads(loaded, rest, true);
  assert.equal(loaded.length, 150);
  assert.equal(computeHasMore(140, 10, totalCount), false);
  assert.equal(formatLeadCountLabel({ totalCount, loading: false, loadedCount: loaded.length, upgraded: false }), '150');
});

test('Duplicate items across pages are deduplicated without changing totalCount', () => {
  const page1 = [{ id: 'a' }, { id: 'b' }];
  const page2 = [{ id: 'b' }, { id: 'c' }];
  const merged = mergePaginatedLeads(page1, page2, true);
  assert.deepEqual(merged.map((x) => x.id), ['a', 'b', 'c']);
});

test('Empty results display 0 and upgraded CRM view displays formatted count', () => {
  assert.equal(formatLeadCountLabel({ totalCount: 0, loading: false, loadedCount: 0, upgraded: false }), '0');
  assert.equal(formatLeadCountLabel({ totalCount: 150, loading: false, loadedCount: 50, upgraded: true }), '150 leads found');
});

test('getPaginationState formats current / total pages accurately', () => {
  // 200 pages example (limit 50, total 10,000)
  assert.deepEqual(getPaginationState({ offset: 0, limit: 50, totalCount: 10000 }), {
    currentPage: 1,
    totalPages: 200,
    label: '1 / 200',
  });
  assert.deepEqual(getPaginationState({ offset: 50, limit: 50, totalCount: 10000 }), {
    currentPage: 2,
    totalPages: 200,
    label: '2 / 200',
  });
  assert.deepEqual(getPaginationState({ offset: 200, limit: 50, totalCount: 10000 }), {
    currentPage: 5,
    totalPages: 200,
    label: '5 / 200',
  });
  assert.deepEqual(getPaginationState({ offset: 9950, limit: 50, totalCount: 10000 }), {
    currentPage: 200,
    totalPages: 200,
    label: '200 / 200',
  });

  // Never exceeds totalPages when offset overshoots
  assert.deepEqual(getPaginationState({ offset: 15000, limit: 50, totalCount: 10000 }), {
    currentPage: 200,
    totalPages: 200,
    label: '200 / 200',
  });

  // Filtered subset recalculates total pages (e.g., 201 leads => 5 pages; 50 leads => 1 page)
  assert.deepEqual(getPaginationState({ offset: 0, limit: 50, totalCount: 201 }), {
    currentPage: 1,
    totalPages: 5,
    label: '1 / 5',
  });
  assert.deepEqual(getPaginationState({ offset: 0, limit: 50, totalCount: 50 }), {
    currentPage: 1,
    totalPages: 1,
    label: '1 / 1',
  });

  // Zero results display 0 / 0
  assert.deepEqual(getPaginationState({ offset: 0, limit: 50, totalCount: 0 }), {
    currentPage: 0,
    totalPages: 0,
    label: '0 / 0',
  });
});

test('LeadsWorkspace and CrmLeadsTable render compact pagination counter from getPaginationState', () => {
  const leadsWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/leads/LeadsWorkspace.jsx'),
    'utf8'
  );
  assert.match(leadsWorkspaceSrc, /formatLeadCountLabel\(/);
  assert.match(leadsWorkspaceSrc, /mergePaginatedLeads\(/);
  assert.match(leadsWorkspaceSrc, /computeHasMore\(/);
  assert.match(leadsWorkspaceSrc, /getPaginationState\(/);
  assert.match(leadsWorkspaceSrc, /\[debouncedSearch,\s*selectedFilter,\s*filters,\s*effectiveWsId\]/);

  const crmTableSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/leads/CrmLeadsTable.jsx'),
    'utf8'
  );
  assert.match(crmTableSrc, /getPaginationState\(/);
  assert.match(crmTableSrc, /\{pageCounterLabel\}/);
});
