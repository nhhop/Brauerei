import { useEffect, useState } from 'preact/hooks';
import { Router, route } from 'preact-router';
import { DatabaseBackup, Factory, UserRound } from 'lucide-preact';
import { Breadcrumb } from '../components/Breadcrumb';
import { DocBackups } from '../components/DocBackups';
import { NavShell } from '../components/NavShell';
import { PageShell } from '../components/PageShell';
import { SettingsCard, SettingsGroup } from '../components/SettingsCard';
import { AnlageRoute, BrewProfilesRoute, BrewsRoute, IngredientsRoute, RecipesRoute, RechnerRoute } from '../pages/PackageRoutes';
import { applyTheme, loadCachedTheme } from '../theme';
import { btnSecondary } from '../ui';
import { SignInPage } from './SignInPage';
import { getSession, signOut, type Session } from './session';

const LINK = /^\/anmelden\/([^/]+)$/;

// The UI of BrewServer: the recipe package of the boards' UI behind a sign-in.
// No snapshot and no events, the server has no devices (runtime.ts).
export function ServerApp() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);  // null = nobody signed in
  const [expired, setExpired] = useState(false);
  const [failed, setFailed] = useState(false);
  const linkCode = LINK.exec(window.location.pathname)?.[1];

  const load = () => getSession()
    .then((s) => { setSession(s); setExpired(false); setFailed(false); })
    .catch(() => setFailed(true));

  useEffect(() => {
    const cached = loadCachedTheme();
    if (cached) applyTheme(cached);
    void load();
    // Any 401 (api.ts): the session ran out while a page was open.
    const onUnauthorized = () => setExpired(true);
    window.addEventListener('bc:unauthorized', onUnauthorized);
    return () => window.removeEventListener('bc:unauthorized', onUnauthorized);
  }, []);

  if (failed && !session) return <p class="p-6 text-sm text-critical">Der Server ist nicht erreichbar.</p>;
  if (session === undefined) return <p class="p-6 text-sm text-muted">Lädt …</p>;
  if (session === null) {
    return (
      <SignInPage code={linkCode} onSignedIn={() => {
        if (linkCode) window.history.replaceState(null, '', '/rezepte');
        void load();
      }} />
    );
  }
  return (
    <>
      <NavShell documentsOnly>
        <Router>
          <Start path="/" />
          <Start path="/anmelden/:code" />
          <RecipesRoute path="/rezepte" />
          <RecipesRoute path="/rezepte/:id" />
          <BrewsRoute path="/sude" snap={null} />
          <BrewsRoute path="/sude/:id" snap={null} />
          <IngredientsRoute path="/zutaten/:tab?" />
          <BrewProfilesRoute path="/profile/:tab?" />
          <RechnerRoute path="/rechner" />
          <RechnerRoute path="/rechner/:calc" />
          <ServerSettings path="/settings" session={session} onSignOut={() => signOut().then(load)} />
          <AnlageRoute path="/settings/anlage" snap={null} />
          <AnlageRoute path="/settings/anlage/sudhaus/:id" snap={null} />
          <ServerBackup path="/settings/backup" />
        </Router>
      </NavShell>
      {/* On top of the page, which keeps what is not saved yet. */}
      {expired && <div class="fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]"><SignInPage onSignedIn={load} /></div>}
    </>
  );
}

function Start(_: { path?: string; code?: string }) {
  useEffect(() => { route('/rezepte', true); }, []);
  return null;
}

function ServerSettings({ session, onSignOut }: { path?: string; session: Session; onSignOut: () => void }) {
  return (
    <PageShell>
      <h1 class="mb-6 text-2xl font-semibold tracking-tight">Einstellungen</h1>
      <SettingsGroup>
        <SettingsCard href="/settings/anlage" icon={Factory} title="Brauanlage" desc="Brauerei und Sudhäuser: Behälter, Geräte, Verluste" />
        <SettingsCard href="/settings/backup" icon={DatabaseBackup} title="Sicherungen" desc="Rezepte, Sude und Brauanlage exportieren oder von einem Board übernehmen" />
        <SettingsCard icon={UserRound} title="Konto" desc={`${session.email} · ${session.brewery.name}`}
          control={<button type="button" class={btnSecondary} onClick={onSignOut}>Abmelden</button>} />
      </SettingsGroup>
    </PageShell>
  );
}

function ServerBackup(_: { path?: string }) {
  return (
    <PageShell>
      <Breadcrumb trail={[{ label: 'Einstellungen', href: '/settings' }, { label: 'Sicherungen' }]} />
      <p class="mt-4 text-sm text-muted">
        Von einem Board übernehmen: dort unter „Einstellungen › Backup &amp; Restore“ die drei Dateien herunterladen und hier
        einspielen, zuerst die Brauanlage-Dokumente.
      </p>
      <DocBackups />
    </PageShell>
  );
}
