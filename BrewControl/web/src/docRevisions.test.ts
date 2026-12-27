import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, carryRev, putDoc } from './api';
import { exportBrews, patchBrew, type Brew } from './brews';
import type { BrewSummary } from './brews';
import { BREW_SUMMARY_FIELDS, RECIPE_SUMMARY_FIELDS } from './summaryFields';
import type { RecipeSummary } from './recipes';

afterEach(() => vi.unstubAllGlobals());

// The list fields and the types that describe the lists must not drift apart.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameFields: [Same<(typeof BREW_SUMMARY_FIELDS)[number], keyof BrewSummary>, Same<(typeof RECIPE_SUMMARY_FIELDS)[number], keyof RecipeSummary>] = [true, true];

// One brew behind /api/brews/b1. `server` keeps revisions like BrewServer, a
// board does not.
function fakeStore(server: boolean) {
  const s = { doc: { id: 'b1', name: 'alt' } as Record<string, unknown>, rev: 1, puts: 0, beforePut: undefined as undefined | (() => void) };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!init?.method) {
      if (url === '/api/brews') return Response.json([{ id: 'b1' }]);
      if (url !== '/api/brews/b1') return new Response('not found', { status: 404 });
      return Response.json(server ? { ...s.doc, _rev: `b1:${s.rev}` } : s.doc);
    }
    s.beforePut?.();
    s.puts++;
    const { _rev, ...body } = JSON.parse(init.body as string);
    if (server && _rev && _rev !== `b1:${s.rev}`) return new Response('changed meanwhile', { status: 412 });
    s.doc = body;
    return new Response(null, { status: 204, headers: server ? { ETag: `"b1:${++s.rev}"` } : {} });
  });
  return s;
}
const other = (s: ReturnType<typeof fakeStore>) => { s.doc = { ...s.doc, notes: 'vom Handy' }; s.rev++; s.beforePut = undefined; };

describe('putDoc', () => {
  it('returns the document on its new revision', async () => {
    fakeStore(true);
    const a = await putDoc('/api/brews/b1', { id: 'b1' });
    expect(a).toEqual({ id: 'b1', _rev: 'b1:2' });
    expect(await putDoc('/api/brews/b1', a)).toEqual({ id: 'b1', _rev: 'b1:3' });
  });

  it('leaves the document alone on a board', async () => {
    fakeStore(false);
    expect(await putDoc('/api/brews/b1', { id: 'b1' })).toEqual({ id: 'b1' });
    expect(carryRev({ id: 'b1', x: 1 }, { id: 'b1', x: 2 })).toEqual({ id: 'b1', x: 1 });
  });

  it('reports a conflict as one', async () => {
    fakeStore(true);
    await expect(putDoc('/api/brews/b1', { id: 'b1', _rev: 'b1:0' })).rejects.toBeInstanceOf(ConflictError);
  });

  it('moves edits made during a save onto its revision', () => {
    expect(carryRev({ x: 'neu', _rev: 'b1:1' }, { x: 'alt', _rev: 'b1:2' })).toEqual({ x: 'neu', _rev: 'b1:2' });
  });
});

describe('patchBrew', () => {
  const rename = (b: Brew) => ({ ...b, name: 'neu' });

  it('makes the change again when another device saved in between', async () => {
    const s = fakeStore(true);
    s.beforePut = () => other(s);
    const b = await patchBrew('b1', rename);
    expect(b).toMatchObject({ name: 'neu', notes: 'vom Handy' });
    expect(s.doc).toMatchObject({ name: 'neu', notes: 'vom Handy' });
    expect(s.puts).toBe(2);
  });

  it('gives up after three conflicts and saves once on a board', async () => {
    const s = fakeStore(true);
    s.beforePut = () => { s.rev++; };
    await expect(patchBrew('b1', rename)).rejects.toBeInstanceOf(ConflictError);
    expect(s.puts).toBe(3);
    const board = fakeStore(false);
    await patchBrew('b1', rename);
    expect(board.puts).toBe(1);
  });
});

it('keeps revisions out of backup files', async () => {
  fakeStore(true);
  expect(sameFields).toEqual([true, true]);
  const text = await exportBrews();
  expect(JSON.parse(text).brews).toEqual([{ id: 'b1', name: 'alt' }]);
  expect(text).not.toContain('_rev');
});
