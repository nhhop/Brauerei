// Sign-in at BrewServer (BrewServer/src/app.ts).
export interface Session { email: string; brewery: { id: string; name: string } }

async function post(url: string, body: unknown = {}): Promise<Response> {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

// Null when nobody is signed in.
export async function getSession(): Promise<Session | null> {
  const r = await fetch('/api/session');
  if (r.status === 401) return null;
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return (await r.json()) as Session;
}

function message(r: Response, refused: string): string | null {
  if (r.ok) return null;
  if (r.status === 400) return refused;
  if (r.status === 429) return 'Zu viele Versuche. Bitte in einer Viertelstunde noch einmal.';
  return `Der Server meldet einen Fehler (${r.status}).`;
}

// Both return a German error text, null = done.
export const requestLink = async (email: string) =>
  message(await post('/api/login', { email }), 'Das ist keine gültige E-Mail-Adresse.');
export const confirmCode = async (code: string) =>
  message(await post('/api/login/confirm', { code }), 'Der Code ist falsch, abgelaufen oder schon benutzt.');

export async function signOut(): Promise<void> {
  await post('/api/logout');
}
