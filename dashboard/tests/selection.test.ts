import { describe, expect, it } from 'vitest';
import { chunks, pageState, toggle, togglePage } from '../src/lib/selection';

const ids = ['a', 'b', 'c', 'd', 'e'];

describe('picking sessions', () => {
  it('ticks and unticks one', () => {
    const one = toggle(new Set(), ids, 'b');
    expect([...one]).toEqual(['b']);
    expect([...toggle(one, ids, 'b')]).toEqual([]);
  });

  it('shift-click ticks every row between the last one clicked and this one, either way round', () => {
    expect([...toggle(new Set(['b']), ids, 'd', 'b')].sort()).toEqual(['b', 'c', 'd']);
    expect([...toggle(new Set(['d']), ids, 'a', 'd')].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('shift-click on a ticked row unticks the run', () => {
    expect([...toggle(new Set(ids), ids, 'd', 'b')].sort()).toEqual(['a', 'e']);
  });

  it('a last click that is no longer on screen ticks just this one', () => {
    expect([...toggle(new Set(), ids, 'c', 'zz')]).toEqual(['c']);
  });

  it('knows whether none, some or all of the page is ticked, and keeps ticks from other pages', () => {
    expect(pageState(new Set(), ids)).toBe('none');
    expect(pageState(new Set(['a', 'x']), ids)).toBe('some');
    const all = togglePage(new Set(['x']), ids);
    expect(pageState(all, ids)).toBe('all');
    expect(all.has('x')).toBe(true);
    const none = togglePage(all, ids);
    expect(pageState(none, ids)).toBe('none');
    expect([...none]).toEqual(['x']);
  });

  it('splits a long list into short requests', () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 100)).toEqual([]);
  });
});
