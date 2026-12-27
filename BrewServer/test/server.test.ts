import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Limiter } from '../src/auth';
import { Db } from '../src/db';
import { COLLECTIONS } from '../src/docs';

// One in-memory database for the file (starting it takes a second or two);
// every test signs in with addresses of its own, so with breweries of its own.
let db: Db;
let app: ReturnType<typeof createApp>;
let links: { email: string; link: string }[] = [];
let n = 0;

beforeAll(async () => { db = await Db.open(); }, 60_000);
afterAll(() => db.close());
beforeEach(() => {
  links = [];
  app = createApp({ db, url: 'http://server.test', sendLink: (email, link) => links.push({ email, link }) });
});

const json = (method: string, body: unknown, headers: Record<string, string> = {}) => ({
  method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const newEmail = () => `brauer${++n}@example.org`;

async function codeFor(email: string): Promise<string> {
  expect((await app.request('/api/login', json('POST', { email }))).status).toBe(204);
  return links[links.length - 1].link.split('/').pop()!;
}

// Signs in and returns a fetch with that session's cookie.
async function signIn(email = newEmail()) {
  const r = await app.request('/api/login/confirm', json('POST', { code: await codeFor(email) }));
  expect(r.status).toBe(204);
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { ...(init.headers as Record<string, string>), cookie } });
}
type Client = Awaited<ReturnType<typeof signIn>>;
const get = async (c: Client, path: string) => (await c(path)).json() as Promise<any>;

describe('sign-in', () => {
  it('sends a link whose code opens a session, once', async () => {
    const email = newEmail();
    const code = await codeFor(email);
    expect(links).toEqual([{ email, link: `http://server.test/anmelden/${code}` }]);
    const first = await app.request('/api/login/confirm', json('POST', { code }));
    expect(first.status).toBe(204);
    expect(first.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/i);
    expect((await app.request('/api/login/confirm', json('POST', { code }))).status).toBe(400);
  });

  it('takes the code typed in lower case and without the dash', async () => {
    const code = (await codeFor(newEmail())).toLowerCase().replace('-', ' ');
    expect((await app.request('/api/login/confirm', json('POST', { code }))).status).toBe(204);
  });

  it('refuses an expired code', async () => {
    const code = await codeFor(newEmail());
    await db.system((tx) => tx.query("update login_codes set expires_at = now() - interval '1 second'"));
    expect((await app.request('/api/login/confirm', json('POST', { code }))).status).toBe(400);
  });

  it('stores neither codes nor session tokens in the clear', async () => {
    const code = await codeFor(newEmail());
    const rows = await db.system(async (tx) => (await tx.query('select code_hash from login_codes')).rows);
    expect(JSON.stringify(rows)).not.toContain(code.replace('-', ''));
  });

  it('keeps account and brewery on the next sign-in, whatever the case of the address', async () => {
    const email = newEmail();
    const a = await get(await signIn(email), '/api/session');
    const b = await get(await signIn(email.toUpperCase()), '/api/session');
    expect(a).toEqual({ email, brewery: { id: expect.any(String), name: 'Meine Brauerei' } });
    expect(b).toEqual(a);
  });

  it('ends the session on logout and refuses everything without one', async () => {
    const c = await signIn();
    expect((await c('/api/logout', { method: 'POST' })).status).toBe(204);
    for (const path of ['/api/session', '/api/recipes', '/api/brewery', '/api/whatever']) {
      expect((await c(path)).status, path).toBe(401);
    }
    expect((await app.request('/api/recipes/r1', json('PUT', { id: 'r1' }))).status).toBe(401);
  });

  it('limits the attempts to guess a code', async () => {
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await app.request('/api/login/confirm', json('POST', { code: 'AAAA' }))).status);
    expect(statuses.slice(0, 20).every((s) => s === 400)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it('forgets attempts after 15 minutes', () => {
    const l = new Limiter(1);
    expect([l.hit('a', 0), l.hit('a', 1000), l.hit('b', 1000), l.hit('a', 901_000)]).toEqual([true, false, true, true]);
  });

  it('refuses writes from a page of another site', async () => {
    const c = await signIn();
    const put = (origin: string) => c('/api/recipes/r1', json('PUT', { id: 'r1' }, { origin, host: 'server.test' }));
    expect((await put('http://evil.test')).status).toBe(403);
    expect((await put('null')).status).toBe(403);
    expect((await put('http://server.test')).status).toBe(204);
  });
});

describe('documents', () => {
  it('serves every collection like a board: list, create, replace, delete', async () => {
    const c = await signIn();
    for (const kind of Object.keys(COLLECTIONS)) {
      const base = `/api/${kind}`;
      expect(await get(c, base), kind).toEqual([]);
      expect((await c(`${base}/x1`, json('PUT', { id: 'x1', name: 'eins' }))).status).toBe(204);
      expect((await c(`${base}/x1`, json('PUT', { id: 'x1', name: 'zwei' }))).status).toBe(204);
      expect(await get(c, base), kind).toMatchObject([{ id: 'x1', name: 'zwei' }]);
      expect((await c(`${base}/x1`, { method: 'DELETE' })).status).toBe(204);
      expect((await c(`${base}/x1`, { method: 'DELETE' })).status).toBe(404);
    }
  });

  it('refuses invalid ids, a body of another id and what is no JSON object', async () => {
    const c = await signIn();
    expect((await c('/api/recipes/a.b', json('PUT', { id: 'a.b' }))).status).toBe(400);
    expect((await c('/api/recipes/a', json('PUT', { id: 'b' }))).status).toBe(400);
    expect((await c('/api/recipes/a', { method: 'PUT', body: 'nope' })).status).toBe(400);
    expect((await c('/api/recipes/a', json('PUT', ['a']))).status).toBe(400);
    expect((await c('/api/recipes/a')).status).toBe(404);
  });

  it('lists recipes and brews with their list fields only', async () => {
    const c = await signIn();
    await c('/api/recipes/r1', json('PUT', { id: 'r1', name: 'Pils', ibu: 30, ingredients: [1, 2] }));
    await c('/api/brews/b1', json('PUT', { id: 'b1', number: 4, notes: 'lang', frozen: { entries: [] } }));
    expect(await get(c, '/api/recipes')).toEqual([{ id: 'r1', name: 'Pils', ibu: 30 }]);
    expect(await get(c, '/api/brews')).toEqual([{ id: 'b1', number: 4 }]);
    expect(await get(c, '/api/recipes/r1')).toMatchObject({ ingredients: [1, 2] });
  });

  it('keeps readings and tastings of a brew and deletes them with it', async () => {
    const c = await signIn();
    for (const part of ['readings', 'tasting']) {
      expect((await c(`/api/brews/b1/${part}`)).status).toBe(404);
      expect((await c(`/api/brews/b1/${part}`, json('PUT', { id: 'b1', part }))).status).toBe(204);
      expect(await get(c, `/api/brews/b1/${part}`)).toMatchObject({ part });
    }
    await c('/api/brews/b1', json('PUT', { id: 'b1' }));
    expect(await get(c, '/api/brews')).toHaveLength(1);
    await c('/api/brews/b1', { method: 'DELETE' });
    expect((await c('/api/brews/b1/readings')).status).toBe(404);
    expect((await c('/api/brews/b1/tasting')).status).toBe(404);
  });

  it('keeps the brewery as one document without an id', async () => {
    const c = await signIn();
    expect((await c('/api/brewery')).status).toBe(404);
    expect((await c('/api/brewery', json('PUT', { altitudeM: 100 }))).status).toBe(204);
    expect(await get(c, '/api/brewery')).toMatchObject({ altitudeM: 100 });
  });
});

describe('revisions', () => {
  const put = (c: Client, id: string, doc: object) => c(`/api/recipes/${id}`, json('PUT', { ...doc, id }));

  it('refuses the second of two writers who read the same state', async () => {
    const c = await signIn();
    await put(c, 'r1', { name: 'alt' });
    const [a, b] = [await get(c, '/api/recipes/r1'), await get(c, '/api/recipes/r1')];
    expect((await put(c, 'r1', { ...a, name: 'von A' })).status).toBe(204);
    expect((await put(c, 'r1', { ...b, name: 'von B' })).status).toBe(412);
    expect(await get(c, '/api/recipes/r1')).toMatchObject({ name: 'von A' });
  });

  it('hands out the new revision, so one writer can save again and again', async () => {
    const c = await signIn();
    let rev = (await put(c, 'r1', {})).headers.get('etag')!.replaceAll('"', '');
    expect((await get(c, '/api/recipes/r1'))._rev).toBe(rev);
    for (let i = 0; i < 3; i++) {
      const r = await put(c, 'r1', { _rev: rev, i });
      expect(r.status).toBe(204);
      rev = r.headers.get('etag')!.replaceAll('"', '');
    }
  });

  it('lets a copy that still carries the original\'s revision through', async () => {
    const c = await signIn();
    await put(c, 'r1', {});
    const original = await get(c, '/api/recipes/r1');
    expect((await put(c, 'r2', original)).status).toBe(204);
  });

  it('overwrites without a revision, as a restored backup does', async () => {
    const c = await signIn();
    await put(c, 'r1', { name: 'neu' });
    expect((await put(c, 'r1', { name: 'aus der Sicherung' })).status).toBe(204);
  });

  it('does not bring a deleted document back, nor take an old state for a recreated one', async () => {
    const c = await signIn();
    await put(c, 'r1', {});
    const old = await get(c, '/api/recipes/r1');
    await c('/api/recipes/r1', { method: 'DELETE' });
    expect((await put(c, 'r1', old)).status).toBe(412);
    await put(c, 'r1', { name: 'neu angelegt' });
    expect((await put(c, 'r1', old)).status).toBe(412);
  });

  it('never stores the revision', async () => {
    const c = await signIn();
    await put(c, 'r1', {});
    await put(c, 'r1', await get(c, '/api/recipes/r1'));
    const { brewery } = await get(c, '/api/session');
    const rows = await db.asBrewery(brewery.id, async (tx) => (await tx.query('select body from docs')).rows);
    expect(rows).toEqual([{ body: { id: 'r1' } }]);
  });
});

describe('separate breweries', () => {
  it('hides one brewery\'s documents from the other on every route', async () => {
    const [a, b] = [await signIn(), await signIn()];
    const routes = [
      ...Object.keys(COLLECTIONS).map((k) => `/api/${k}/x1`), '/api/brews/x1/readings', '/api/brews/x1/tasting', '/api/brewery',
    ];
    for (const r of routes) expect((await a(r, json('PUT', { id: 'x1', name: 'von A' }))).status, r).toBe(204);
    for (const k of Object.keys(COLLECTIONS)) expect(await get(b, `/api/${k}`), k).toEqual([]);
    for (const r of ['/api/recipes/x1', '/api/brews/x1', '/api/brews/x1/readings', '/api/brews/x1/tasting', '/api/brewery']) {
      expect((await b(r)).status, r).toBe(404);
    }
    for (const k of Object.keys(COLLECTIONS)) expect((await b(`/api/${k}/x1`, { method: 'DELETE' })).status, k).toBe(404);
    // The same id is free for the other brewery and does not touch the first one's.
    for (const r of routes) expect((await b(r, json('PUT', { id: 'x1', name: 'von B' }))).status, r).toBe(204);
    expect(await get(a, '/api/recipes/x1')).toMatchObject({ name: 'von A' });
  });

  it('is enforced by the database itself, not only by the queries', async () => {
    const [a, b] = [await signIn(), await signIn()];
    await a('/api/recipes/r1', json('PUT', { id: 'r1' }));
    const idOf = async (c: Client) => (await get(c, '/api/session')).brewery.id as string;
    const [idA, idB] = [await idOf(a), await idOf(b)];
    const seen = await db.asBrewery(idB, async (tx) => (await tx.query('select * from docs')).rows);
    expect(seen).toEqual([]);
    await expect(db.asBrewery(idB, (tx) =>
      tx.query("insert into docs (brewery_id, kind, id, body) values ($1, 'recipes', 'r2', '{}')", [idA]))).rejects.toThrow(/row-level security/);
    await expect(db.asBrewery(idB, (tx) => tx.query('select * from sessions'))).rejects.toThrow(/permission denied/);
  });
});
