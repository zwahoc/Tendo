// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { paReadCoverageComplete, paRequestedWindowCovered } from '../src/main/services/pa-read-coverage';
import type { PaReadToolResult } from '../src/main/services/pa-context';

function page(index: number, hasMore: boolean): PaReadToolResult {
  return { kind: 'planner_list', id: '', page: index, query: 'Security', found: true,
    record: { page: index, total: 30, hasMore, items: [] } };
}

describe('PA read coverage before preparing actions', () => {
  it('accepts a full paged list, but not page one alone or a missing middle page', () => {
    expect(paReadCoverageComplete([page(0, false)])).toBe(true);
    expect(paReadCoverageComplete([page(0, true)])).toBe(false);
    expect(paReadCoverageComplete([page(0, true), page(1, false)])).toBe(true);
    expect(paReadCoverageComplete([page(0, true), page(2, false)])).toBe(false);
    expect(paReadCoverageComplete([page(0, true), { ...page(1, false),
      record: { page: 1, total: 31, hasMore: false, items: [] } }])).toBe(false);
  });

  it('rejects a failed read and treats separate queries independently', () => {
    expect(paReadCoverageComplete([{ kind: 'planner_detail', id: 'missing', found: false,
      record: null }])).toBe(false);
    expect(paReadCoverageComplete([page(0, false), { ...page(0, true), query: 'Blockchain' }]))
      .toBe(false);
  });

  it('requires every list to cover the full requested window without a query filter', () => {
    const window = { from: '2026-10-01T00:00:00Z', to: '2026-10-16T00:00:00Z', days: 15,
      requiredKinds: ['planner_list', 'exam_list'] as Array<'planner_list' | 'exam_list'> };
    const planner = { ...page(0, false), from: '2026-09-30T00:00:00Z',
      to: '2026-10-17T00:00:00Z', query: '' };
    const exam: PaReadToolResult = { ...planner, kind: 'exam_list' };
    expect(paRequestedWindowCovered([planner], window)).toBe(false);
    expect(paRequestedWindowCovered([planner, exam], window)).toBe(true);
    expect(paRequestedWindowCovered([planner, { ...exam, query: 'Security' }], window)).toBe(false);
    expect(paRequestedWindowCovered([planner, { ...exam, to: '2026-10-15T00:00:00Z' }], window)).toBe(false);
  });
});
