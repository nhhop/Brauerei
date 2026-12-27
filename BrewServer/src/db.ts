// The database: PostgreSQL inside this process (PGlite), its files in one
// folder. Only plain PostgreSQL features are used, so a real server can take
// over later. Exactly one process may use the folder at a time.
import { PGlite, type Transaction } from '@electric-sql/pglite';

export type Tx = Pick<Transaction, 'query'>;

// Applied in order, once each; add new ones at the end, never change one that ran.
const MIGRATIONS = [`
  create table accounts (
    id uuid primary key default gen_random_uuid(),
    email text not null unique,
    created_at timestamptz not null default now()
  );
  create table breweries (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz not null default now()
  );
  create table members (
    brewery_id uuid not null references breweries on delete cascade,
    account_id uuid not null references accounts on delete cascade,
    role text not null,
    primary key (brewery_id, account_id)
  );
  create table login_codes (
    code_hash text primary key,
    email text not null,
    expires_at timestamptz not null
  );
  create table sessions (
    token_hash text primary key,
    account_id uuid not null references accounts on delete cascade,
    brewery_id uuid not null references breweries on delete cascade,
    last_used timestamptz not null
  );

  -- One JSON document per row, in the format of the boards' SD card. Revisions
  -- come from one sequence, so a document deleted and created again never gets
  -- an old one back.
  create sequence doc_rev;
  create table docs (
    brewery_id uuid not null references breweries on delete cascade,
    kind text not null,
    id text not null,
    rev bigint not null default nextval('doc_rev'),
    updated_at timestamptz not null default now(),
    body jsonb not null,
    primary key (brewery_id, kind, id)
  );

  -- Documents are only reached as brewery_member, and then only the rows of the
  -- brewery set for the transaction (Db.asBrewery).
  create role brewery_member nologin;
  grant select, insert, update, delete on docs to brewery_member;
  grant usage on sequence doc_rev to brewery_member;
  alter table docs enable row level security;
  create policy own_brewery on docs to brewery_member
    using (brewery_id = nullif(current_setting('app.brewery', true), '')::uuid)
    with check (brewery_id = nullif(current_setting('app.brewery', true), '')::uuid);
`];

export class Db {
  private constructor(private readonly pg: PGlite) {}

  // Without a folder the database lives in memory (tests).
  static async open(dataDir?: string): Promise<Db> {
    const pg = new PGlite(dataDir);
    await pg.waitReady;
    await pg.exec('create table if not exists migrations (n int primary key)');
    const { rows } = await pg.query<{ n: number }>('select coalesce(max(n), 0) as n from migrations');
    for (let n = rows[0].n; n < MIGRATIONS.length; n++) {
      await pg.transaction(async (tx) => {
        await tx.exec(MIGRATIONS[n]);
        await tx.query('insert into migrations values ($1)', [n + 1]);
      });
    }
    return new Db(pg);
  }

  // Accounts and sessions. Not for documents.
  system<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
    return this.pg.transaction(run);
  }

  // Documents of one brewery; the database refuses every other one's.
  asBrewery<T>(breweryId: string, run: (tx: Tx) => Promise<T>): Promise<T> {
    return this.pg.transaction(async (tx) => {
      await tx.query("select set_config('app.brewery', $1, true)", [breweryId]);
      await tx.exec('set local role brewery_member');
      return run(tx);
    });
  }

  close(): Promise<void> {
    return this.pg.close();
  }
}
