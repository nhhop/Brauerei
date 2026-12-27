// The HTTP side: sign-in, and the boards' document routes for the brewery of
// the session. Answers match the firmware's (WebUI.cpp), so the web UI needs no
// second client.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import {
  Limiter, SESSION_SECONDS, createCode, endSession, isEmail, readSession, redeemCode, type Session,
} from './auth';
import type { Db } from './db';
import {
  BREW_PARTS, COLLECTIONS, Conflict, deleteDoc, getDoc, isValidId, listDocs, partKind, putDoc, type Doc,
} from './docs';

const COOKIE = 'brewserver';
const MAX_BODY_BYTES = 1024 * 1024;

type Env = { Variables: { session: Session } };

export interface AppOptions {
  db: Db;
  url: string;                                          // public address, for the sign-in links
  sendLink: (email: string, link: string) => void;
  webDir?: string;                                      // the built web UI (dist-server)
}

export function createApp({ db, url, sendLink, webDir }: AppOptions) {
  const app = new Hono<Env>();
  const codeRequests = new Limiter(10);
  const codeAttempts = new Limiter(20);

  app.use(secureHeaders());
  app.use('/api/*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.text('too large', 413) }));

  // A page of another site must not write with the user's cookie.
  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('origin');
    if (c.req.method !== 'GET' && origin && !sameHost(origin, c.req.header('host'))) return c.text('wrong origin', 403);
    await next();
  });

  // ── Sign-in ────────────────────────────────────────────────────────────────
  app.post('/api/login', async (c) => {
    const { email } = await jsonBody(c);
    if (typeof email !== 'string' || !isEmail(email.trim())) return c.text('invalid email', 400);
    if (!codeRequests.hit(clientOf(c))) return c.text('too many requests', 429);
    sendLink(email.trim(), `${url}/anmelden/${await createCode(db, email)}`);
    return c.body(null, 204);
  });

  app.post('/api/login/confirm', async (c) => {
    const { code } = await jsonBody(c);
    if (!codeAttempts.hit(clientOf(c))) return c.text('too many requests', 429);
    const token = typeof code === 'string' ? await redeemCode(db, code) : null;
    if (!token) return c.text('invalid code', 400);
    setCookie(c, COOKIE, token, {
      httpOnly: true, sameSite: 'Lax', secure: url.startsWith('https:'), path: '/', maxAge: SESSION_SECONDS,
    });
    return c.body(null, 204);
  });

  app.post('/api/logout', async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await endSession(db, token);
    deleteCookie(c, COOKIE, { path: '/' });
    return c.body(null, 204);
  });

  // Everything below needs a session.
  app.use('/api/*', async (c, next) => {
    const token = getCookie(c, COOKIE);
    const session = token ? await readSession(db, token) : null;
    if (!session) return c.text('unauthorized', 401);
    c.set('session', session);
    await next();
  });

  app.get('/api/session', (c) => c.json(c.get('session')));

  // ── Documents ──────────────────────────────────────────────────────────────
  const read = async (c: Context<Env>, kind: string, id: string) => {
    const doc = isValidId(id) ? await db.asBrewery(c.get('session').brewery.id, (tx) => getDoc(tx, kind, id)) : null;
    return doc ? c.json(doc) : c.text('not found', 404);
  };
  const write = async (c: Context<Env>, kind: string, id: string, doc: Doc) => {
    const brewery = c.get('session').brewery.id;
    try {
      const rev = await db.asBrewery(brewery, (tx) => putDoc(tx, brewery, kind, id, doc));
      return c.body(null, 204, { ETag: `"${rev}"` });
    } catch (e) {
      if (e instanceof Conflict) return c.text('changed meanwhile', 412);
      throw e;
    }
  };
  const writeNamed = async (c: Context<Env>, kind: string, id: string) => {
    if (!isValidId(id)) return c.text('invalid id', 400);
    const doc = await jsonBody(c);
    return doc.id === id ? write(c, kind, id, doc) : c.text('id mismatch', 400);
  };

  for (const [kind, fields] of Object.entries(COLLECTIONS)) {
    app.get(`/api/${kind}`, async (c) =>
      c.json(await db.asBrewery(c.get('session').brewery.id, (tx) => listDocs(tx, kind, fields))));
    if (fields) app.get(`/api/${kind}/:id`, (c) => read(c, kind, c.req.param('id')));
    app.put(`/api/${kind}/:id`, (c) => writeNamed(c, kind, c.req.param('id')));
    app.delete(`/api/${kind}/:id`, async (c) => {
      const gone = await db.asBrewery(c.get('session').brewery.id, (tx) => deleteDoc(tx, kind, c.req.param('id')));
      return gone ? c.body(null, 204) : c.text('not found', 404);
    });
  }
  for (const part of BREW_PARTS) {
    app.get(`/api/brews/:id/${part}`, (c) => read(c, partKind(part), c.req.param('id')));
    app.put(`/api/brews/:id/${part}`, (c) => writeNamed(c, partKind(part), c.req.param('id')));
  }
  // The values shared by all brewhouses: one document without an id.
  app.get('/api/brewery', (c) => read(c, 'brewery', 'brewery'));
  app.put('/api/brewery', async (c) => write(c, 'brewery', 'brewery', await jsonBody(c)));

  app.all('/api/*', (c) => c.text('not found', 404));

  // ── Web UI ─────────────────────────────────────────────────────────────────
  if (webDir) {
    app.use(serveStatic({ root: webDir }));
    // Client-side routes get the page; a missing file stays a 404 (the web UI
    // looks for optional files this way, see optionalModules.ts).
    app.get('*', async (c) => (/\.[a-z0-9]+$/i.test(c.req.path)
      ? c.text('not found', 404)
      : c.html(await readFile(join(webDir, 'server.html'), 'utf8'))));
  }

  app.onError((e, c) => {
    if (e instanceof BadJson) return c.text('invalid json', 400);
    console.error(e);
    return c.text('internal error', 500);
  });

  return app;
}

class BadJson extends Error {}

async function jsonBody(c: Context): Promise<Doc> {
  const body: unknown = await c.req.json().catch(() => { throw new BadJson(); });
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadJson();
  return body as Doc;
}

function sameHost(origin: string, host: string | undefined): boolean {
  try { return new URL(origin).host === host; } catch { return false; }
}

// Without a connection (tests) everything counts as one client.
function clientOf(c: Context): string {
  try { return getConnInfo(c).remote.address ?? ''; } catch { return ''; }
}
