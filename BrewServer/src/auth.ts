// Sign-in by a link with a one-time code, and the sessions it opens. The
// database only holds hashes of codes and session tokens.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { Db } from './db';

const CODE_MINUTES = 15;
const SESSION_DAYS = 90;

// 32 characters without the look-alikes 0/O and 1/I: the code has to be easy to
// type on a phone while there is no mail to click in.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export interface Session { email: string; brewery: { id: string; name: string } }

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

// "k7qm-4xrt" → "K7QM4XRT"
const plainCode = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, '');

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const isEmail = (email: string) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// A new code for the address, whether or not it has an account yet.
export async function createCode(db: Db, email: string): Promise<string> {
  const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  await db.system(async (tx) => {
    await tx.query('delete from login_codes where expires_at < now()');
    await tx.query(
      'insert into login_codes values ($1, $2, now() + make_interval(mins => $3))',
      [hash(code), normalizeEmail(email), CODE_MINUTES],
    );
  });
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

// Uses the code up and opens a session; null if it is unknown, used or expired.
// The first sign-in of an address creates its account and brewery.
export async function redeemCode(db: Db, code: string): Promise<string | null> {
  const token = randomBytes(32).toString('base64url');
  return db.system(async (tx) => {
    const used = await tx.query<{ email: string }>(
      'delete from login_codes where code_hash = $1 and expires_at > now() returning email', [hash(plainCode(code))]);
    const email = used.rows[0]?.email;
    if (!email) return null;

    const known = await tx.query<{ account_id: string; brewery_id: string }>(
      `select m.account_id, m.brewery_id from members m join accounts a on a.id = m.account_id
       where a.email = $1 limit 1`, [email]);
    let member = known.rows[0];
    if (!member) {
      const made = await tx.query<{ account_id: string; brewery_id: string }>(
        `with a as (insert into accounts (email) values ($1) returning id),
              b as (insert into breweries (name) values ('Meine Brauerei') returning id)
         insert into members (account_id, brewery_id, role) select a.id, b.id, 'owner' from a, b
         returning account_id, brewery_id`, [email]);
      member = made.rows[0];
    }
    await tx.query('delete from sessions where last_used < now() - make_interval(days => $1)', [SESSION_DAYS]);
    await tx.query('insert into sessions values ($1, $2, $3, now())', [hash(token), member.account_id, member.brewery_id]);
    return token;
  });
}

// The session of a cookie, kept alive by being used.
export async function readSession(db: Db, token: string): Promise<Session | null> {
  return db.system(async (tx) => {
    const { rows } = await tx.query<{ email: string; brewery_id: string; name: string }>(
      `update sessions s set last_used = now() from accounts a, breweries b
       where s.token_hash = $1 and s.last_used > now() - make_interval(days => $2)
         and a.id = s.account_id and b.id = s.brewery_id
       returning a.email, s.brewery_id, b.name`, [hash(token), SESSION_DAYS]);
    const r = rows[0];
    return r ? { email: r.email, brewery: { id: r.brewery_id, name: r.name } } : null;
  });
}

export async function endSession(db: Db, token: string): Promise<void> {
  await db.system((tx) => tx.query('delete from sessions where token_hash = $1', [hash(token)]));
}

export const SESSION_SECONDS = SESSION_DAYS * 86400;

// At most `max` calls of hit() per key in 15 minutes.
export class Limiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max: number) {}

  hit(key: string, now = Date.now()): boolean {
    for (const [k, times] of this.hits) if (times[times.length - 1] < now - 900_000) this.hits.delete(k);
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - 900_000);
    if (recent.length >= this.max) return false;
    this.hits.set(key, [...recent, now]);
    return true;
  }
}
