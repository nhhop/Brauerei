// The document collections behind the routes the boards serve from their SD card
// (BrewControl/docs/openapi.yaml), plus a revision per document: read documents
// carry `_rev`, and writing one back with an outdated `_rev` is a conflict.
import { BREW_SUMMARY_FIELDS, RECIPE_SUMMARY_FIELDS } from '../../BrewControl/web/src/summaryFields';
import type { Tx } from './db';

export type Doc = Record<string, unknown>;

// Route segment → fields of the list; none = the list has the whole documents.
export const COLLECTIONS: Record<string, readonly string[] | undefined> = {
  recipes: RECIPE_SUMMARY_FIELDS,
  brews: BREW_SUMMARY_FIELDS,
  brewhouses: undefined,
  'mash-profiles': undefined,
  ingredients: undefined,
  stock: undefined,
  fermenters: undefined,
  containers: undefined,
  'water-profiles': undefined,
  'fermentation-profiles': undefined,
  styles: undefined,
};

// Documents that belong to a brew and go with it: /api/brews/<id>/<name>.
export const BREW_PARTS = ['readings', 'tasting'] as const;
export const partKind = (part: string) => `brews/${part}`;

// The boards' rule (RecipeFiles.h); there the id becomes a file name.
export const isValidId = (id: string) => /^[0-9a-zA-Z_-]{1,32}$/.test(id);

export class Conflict extends Error {}

interface Row { id: string; rev: number | bigint; body: Doc }

// The id in it tells a copy of a document from the document: a copy still has
// the original's `_rev`, which says nothing about the copy.
const revOf = (id: string, rev: number | bigint) => `${id}:${rev}`;
const withRev = (r: Row): Doc => ({ ...r.body, _rev: revOf(r.id, r.rev) });

export async function listDocs(tx: Tx, kind: string, fields?: readonly string[]): Promise<Doc[]> {
  const { rows } = await tx.query<Row>('select id, rev, body from docs where kind = $1 order by id', [kind]);
  if (!fields) return rows.map(withRev);
  return rows.map(({ body }) => Object.fromEntries(fields.filter((f) => body[f] != null).map((f) => [f, body[f]])));
}

export async function getDoc(tx: Tx, kind: string, id: string): Promise<Doc | null> {
  const { rows } = await tx.query<Row>('select id, rev, body from docs where kind = $1 and id = $2', [kind, id]);
  return rows[0] ? withRev(rows[0]) : null;
}

// Creates or replaces a document and returns its new revision. A `_rev` of this
// document has to be the current one; without it the write always wins.
export async function putDoc(tx: Tx, breweryId: string, kind: string, id: string, doc: Doc): Promise<string> {
  const { _rev, ...body } = doc;
  const known = typeof _rev === 'string' && _rev.startsWith(`${id}:`) ? _rev.slice(id.length + 1) : null;
  const json = JSON.stringify(body);
  const { rows } = known === null
    ? await tx.query<Row>(
      `insert into docs (brewery_id, kind, id, body) values ($1, $2, $3, $4)
       on conflict (brewery_id, kind, id)
       do update set body = excluded.body, rev = excluded.rev, updated_at = now()
       returning rev`, [breweryId, kind, id, json])
    : await tx.query<Row>(
      `update docs set body = $3, rev = nextval('doc_rev'), updated_at = now()
       where kind = $1 and id = $2 and rev::text = $4 returning rev`, [kind, id, json, known]);
  if (!rows[0]) throw new Conflict();
  return revOf(id, rows[0].rev);
}

export async function deleteDoc(tx: Tx, kind: string, id: string): Promise<boolean> {
  if (kind === 'brews') {
    await tx.query('delete from docs where id = $1 and kind = any($2)', [id, BREW_PARTS.map(partKind)]);
  }
  const { rows } = await tx.query('delete from docs where kind = $1 and id = $2 returning id', [kind, id]);
  return rows.length > 0;
}
