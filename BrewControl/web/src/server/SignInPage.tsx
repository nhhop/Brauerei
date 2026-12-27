import { useState } from 'preact/hooks';
import { Spinner } from '../components/Spinner';
import { btnPrimary, inp } from '../ui';
import { confirmCode, requestLink } from './session';

// Asks for the address, then for the code. `code` comes from an opened sign-in
// link; it is only used on the click, so a mail scanner that opens links cannot
// use it up.
export function SignInPage({ code: linkCode, onSignedIn }: { code?: string; onSignedIn: () => void }) {
  const [step, setStep] = useState<'email' | 'code'>(linkCode ? 'code' : 'email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState(linkCode ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: Event) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const failure = step === 'email' ? await requestLink(email) : await confirmCode(code);
      setError(failure);
      if (failure === null) {
        if (step === 'email') setStep('code');
        else onSignedIn();
      }
    } catch {
      setError('Der Server ist nicht erreichbar.');
    }
    setBusy(false);
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4 text-fg">
      <form onSubmit={submit} class="w-full max-w-sm rounded-md border border-card-border bg-card p-6 shadow-elev-2">
        <h1 class="text-xl font-semibold tracking-tight">Anmelden</h1>
        {step === 'email' ? (
          <label class="mt-4 block text-sm">
            <span class="text-muted">E-Mail-Adresse</span>
            <input type="email" class={`${inp} mt-1 w-full`} value={email} autocomplete="email" autofocus required
              onInput={(e) => setEmail(e.currentTarget.value)} />
            <span class="mt-2 block text-xs text-muted">Beim ersten Mal legt der Server ein Konto mit einer eigenen Brauerei an.</span>
          </label>
        ) : (
          <label class="mt-4 block text-sm">
            <span class="text-muted">Code</span>
            <input class={`${inp} mt-1 w-full font-mono uppercase`} value={code} placeholder="XXXX-XXXX" autofocus required
              autocomplete="one-time-code" autocapitalize="characters" spellcheck={false}
              onInput={(e) => setCode(e.currentTarget.value)} />
            {!linkCode && (
              <span class="mt-2 block text-xs text-muted">
                Der Server verschickt noch keine Mails: Link und Code für {email} stehen in seinem Konsolenfenster und gelten 15 Minuten.
              </span>
            )}
          </label>
        )}
        {error && <p class="mt-3 text-sm text-critical">{error}</p>}
        <div class="mt-5 flex items-center gap-4">
          <button type="submit" class={btnPrimary} disabled={busy}>
            {busy && <Spinner size={14} class="mr-1.5 -mt-0.5" />}{step === 'email' ? 'Weiter' : 'Anmelden'}
          </button>
          {step === 'code' && (
            <button type="button" class="text-sm text-accent hover:underline" onClick={() => { setStep('email'); setError(null); }}>
              Neuen Code anfordern
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
