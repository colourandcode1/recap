/**
 * Picking sessions in a list: tick one, shift-click to tick a run of them, or tick the whole page.
 * Pure helpers over a Set of ids, so the Sessions page and the tests share them.
 */

/** Ids with one ticked or unticked; with `from`, every id between the last one clicked and this one. */
export function toggle(picked: ReadonlySet<string>, ids: readonly string[], id: string, from?: string | null): Set<string> {
  const next = new Set(picked);
  const on = !picked.has(id);
  const a = from ? ids.indexOf(from) : -1;
  const b = ids.indexOf(id);
  const run = a >= 0 && b >= 0 ? ids.slice(Math.min(a, b), Math.max(a, b) + 1) : [id];
  for (const x of run) if (on) next.add(x); else next.delete(x);
  return next;
}

/** Whether none, some or all of the ids on screen are ticked. */
export function pageState(picked: ReadonlySet<string>, ids: readonly string[]): 'none' | 'some' | 'all' {
  const n = ids.filter((id) => picked.has(id)).length;
  return n === 0 ? 'none' : n === ids.length ? 'all' : 'some';
}

/** Ticks every id on screen, or unticks them all when they're all ticked already. */
export function togglePage(picked: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(picked);
  const all = pageState(picked, ids) === 'all';
  for (const id of ids) if (all) next.delete(id); else next.add(id);
  return next;
}

/** A long list in pieces, so each delete request's address stays short. */
export function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
