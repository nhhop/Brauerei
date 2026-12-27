import { useRef, useState } from 'preact/hooks';
import { Download, Upload } from 'lucide-preact';
import { saveJson } from '../api';
import { exportRecipes, importRecipes } from '../recipes';
import { ON_SERVER } from '../runtime';
import { btnSecondary } from '../ui';
import { ConfirmModal } from './ConfirmModal';
import { ProgressBar } from './ProgressBar';
import { SettingsCard, SettingsGroup } from './SettingsCard';

// Export and import of the documents a board's configuration backup leaves out:
// recipes, brews and the brewery's documents, one file each. The files are the
// same on a board and on BrewServer, so this is also the way from one to the other.
export function DocBackups() {
  return (
    <>
      <DocBackup what="Rezepte" one="Rezept" file="brewcontrol-recipes" exportFile={exportRecipes} importFile={importRecipes} />
      {/* brews.ts loads on use, so the main bundle of the small boards stays as it was */}
      <DocBackup what="Sude" one="Sud" file="brewcontrol-brews"
        exportFile={() => import('../brews').then((m) => m.exportBrews())}
        importFile={(text, onProgress) => import('../brews').then((m) => m.importBrews(text, onProgress))}
        note="Der Lagerbestand bleibt dabei unverändert." />
      <DocBackup what="Brauanlage-Dokumente" one="Brauanlage" file="brewcontrol-library"
        exportFile={() => import('../libraryBackup').then((m) => m.exportLibrary())}
        importFile={(text, onProgress) => import('../libraryBackup').then((m) => m.importLibrary(text, onProgress))}
        note="Sie umfasst Sudhäuser, Brauerei, Maisch-, Wasser-, Gärprofile, Bierstile, Gärplätze, Gebinde, eigene Zutaten und das Lager; ein Lagerposten der Datei ersetzt den aktuellen mit gleicher ID. Rezepte und Sude sichern die Karten oben." />
    </>
  );
}

function DocBackup({ what, one, file, exportFile, importFile, note }: {
  what: string;   // "Rezepte"
  one: string;    // "Rezept"
  file: string;   // file name stem
  exportFile: () => Promise<string>;
  importFile: (text: string, onProgress: (done: number, total: number) => void) => Promise<number>;
  note?: string;  // appended to the import text
}) {
  const [pending, setPending] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const close = () => {
    setPending(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const download = async () => {
    setBusy(true);
    setMsg(null);
    try {
      saveJson(await exportFile(), `${file}-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (e) {
      setMsg({ ok: false, text: `Fehler: ${e}` });
    }
    setBusy(false);
  };

  const confirmImport = async () => {
    if (!pending) return;
    setBusy(true);
    setProgress(0);
    try {
      const n = await importFile(await pending.text(),
        (done, total) => setProgress(total ? Math.round((done / total) * 100) : 100));
      setMsg({ ok: true, text: `${n} ${what} eingespielt.` });
    } catch (e) {
      setMsg({ ok: false, text: `Fehler: ${e}` });
    }
    setBusy(false);
    close();
  };

  return (
    <div class="mt-6">
      <SettingsGroup>
        <SettingsCard title={`${what} exportieren`} icon={Download}
          desc={ON_SERVER ? `Lädt alle ${what} als JSON-Datei herunter. Ein Board mit SD-Karte kann sie einspielen.`
            : `Das Backup oben enthält keine ${what}. Lädt alle ${what} der SD-Karte als eigene JSON-Datei herunter.`}
          control={
            <button onClick={download} disabled={busy} class={btnSecondary}>
              {what} herunterladen
            </button>
          } />
        <SettingsCard title={`${what} importieren`} icon={Upload}
          desc={`${what} aus einer ${one}-Datei zurückspielen. ${what} mit gleicher ID werden überschrieben${ON_SERVER ? '' : ', das Gerät startet nicht neu'}.${note ? ` ${note}` : ''}`}
          control={
            <button type="button" class={btnSecondary} disabled={busy}
              onClick={() => fileRef.current?.click()}>
              Durchsuchen…
            </button>
          }>
          <input type="file" accept=".json,application/json" ref={fileRef} class="hidden"
            onChange={(e) => {
              const f = (e.currentTarget as HTMLInputElement).files?.[0];
              if (f) { setMsg(null); setPending(f); }
            }} />
          {msg && (
            <div class={`text-sm ${msg.ok ? '' : 'text-critical'}`}>{msg.text}</div>
          )}
        </SettingsCard>
      </SettingsGroup>

      <ConfirmModal open={pending !== null} title={`${what} importieren?`}
        confirmLabel="Importieren" cancelLabel="Abbrechen"
        pending={busy}
        onCancel={() => { if (!busy) close(); }}
        onConfirm={confirmImport}>
        Die {what} aus <span class="font-mono">{pending?.name}</span> werden auf {ON_SERVER ? 'den Server' : 'das Gerät'} geschrieben. {what} mit gleicher ID werden überschrieben.
        {busy && <div class="mt-3"><ProgressBar label="Import" pct={progress} /></div>}
      </ConfirmModal>
    </div>
  );
}
