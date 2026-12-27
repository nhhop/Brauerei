// Starts the server. Settings come from the environment:
//   PORT              port, default 8080
//   BREWSERVER_HOST   127.0.0.1 (default) = this computer only, 0.0.0.0 = home network
//   BREWSERVER_URL    address in the sign-in links, default derived from the two above
//   BREWSERVER_DATA   folder of the database, default ./data
import { existsSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { Db } from './db';

const port = Number(process.env.PORT ?? 8080);
const host = process.env.BREWSERVER_HOST ?? '127.0.0.1';
const url = (process.env.BREWSERVER_URL ?? `http://${host === '0.0.0.0' ? lanAddress() : 'localhost'}:${port}`).replace(/\/$/, '');
const dataDir = resolve(process.env.BREWSERVER_DATA ?? 'data');
const webDir = resolve(import.meta.dirname, '../../BrewControl/web/dist-server');

function lanAddress(): string {
  const all = Object.values(networkInterfaces()).flat();
  return all.find((a) => a && a.family === 'IPv4' && !a.internal)?.address ?? 'localhost';
}

mkdirSync(dataDir, { recursive: true });
const db = await Db.open(dataDir);
const app = createApp({
  db, url, webDir,
  // No mail yet: whoever runs the server reads the link here.
  sendLink: (email, link) => console.log(`\nAnmeldung für ${email} (15 Minuten gültig):\n  ${link}\n`),
});

const server = serve({ fetch: app.fetch, port, hostname: host }, () => {
  console.log(`BrewServer läuft: ${url}\nDaten: ${dataDir}`);
  if (!existsSync(webDir)) console.warn(`Web-UI fehlt (${webDir}): in BrewControl/web "pnpm build:server" ausführen.`);
});

// The database wants to be closed, or it has to recover on the next start.
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  server.close();
  await db.close();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
