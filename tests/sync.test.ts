import { describe, expect, it } from 'vitest';
import { applyFieldPatch, conflictingFields } from '../src/shared/sync';

describe('offline sync conflict rules', () => {
  it('merges changes when later cloud revisions touched different fields', () => {
    expect(conflictingFields({ title: 6, status: 7 }, 5, ['priority'], 'update', 7)).toEqual([]);
    expect(applyFieldPatch(
      { title: 'Report', status: 'planned', priority: 'none' },
      { priority: 'high' },
      ['priority'],
    )).toEqual({ title: 'Report', status: 'planned', priority: 'high' });
  });

  it('reports only fields changed both locally and in the cloud', () => {
    expect(conflictingFields(
      { title: 8, status: 7, notes: 4 },
      6,
      ['title', 'notes', 'title'],
      'update',
      8,
    )).toEqual(['title']);
  });

  it('treats deletion against a newer cloud revision as a conflict', () => {
    expect(conflictingFields({}, 3, [], 'delete', 4)).toEqual(['deletedAt']);
    expect(conflictingFields({}, 4, [], 'delete', 4)).toEqual([]);
  });
});
