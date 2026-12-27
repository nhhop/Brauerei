# BrewServer

Rezepte, Sude, Lager und Brauanlage auf einem Server statt auf der SD-Karte eines Boards, mit derselben
Oberfläche. Etappe S1 des [Server-Konzepts](../docs/superpowers/specs/2026-12-27-server-konzept-design.md),
Einzelheiten in der [Spec](../docs/superpowers/specs/2026-12-27-server-s1-design.md). Boards lassen sich noch nicht
koppeln: Timer, Programme und Livewerte gibt es nur am Board.

## Starten

Braucht Node 22 und pnpm, aber weder Docker noch PostgreSQL.

```powershell
cd BrewControl/web
pnpm install
pnpm build:server        # Oberfläche nach BrewControl/web/dist-server/

cd ../../BrewServer
pnpm install
pnpm start               # http://localhost:8080
```

Beenden mit Strg+C.

**Anmelden:** E-Mail-Adresse eingeben. Der Server verschickt noch keine Mails, Link und Code stehen in seinem
Konsolenfenster. Beim ersten Mal entsteht ein Konto mit eigener Brauerei.

**Daten vom Board übernehmen:** am Board unter „Einstellungen › Backup & Restore“ die Dateien für Rezepte, Sude und
Brauanlage herunterladen und am Server unter „Einstellungen › Sicherungen“ einspielen. Zurück geht es genauso.

## Einstellungen

Als Umgebungsvariablen:

| Variable | Vorgabe | Bedeutung |
|---|---|---|
| `PORT` | `8080` | Port |
| `BREWSERVER_HOST` | `127.0.0.1` | `0.0.0.0` macht den Server im Heimnetz erreichbar, auch für das Handy |
| `BREWSERVER_URL` | aus Host und Port | Adresse in den Anmelde-Links |
| `BREWSERVER_DATA` | `data` | Ordner der Datenbank |

Im Heimnetz läuft die Verbindung unverschlüsselt, wie bei den Boards. **Nicht ins Internet stellen:** Mailversand,
HTTPS und Betrieb kommen erst mit Etappe S6.

## Daten sichern

Bei beendetem Server den Ordner `data/` kopieren. Es darf immer nur ein Server auf einen Ordner zugreifen.

## Entwickeln

```powershell
pnpm dev                 # startet bei Änderungen neu
pnpm test                # gegen eine Datenbank im Speicher
pnpm typecheck
```

Die Routen und Formate sind die des Boards (`BrewControl/docs/openapi.yaml`). Dazu kommt je Dokument eine Revision
(`_rev`): Wer einen veralteten Stand speichert, bekommt 412 statt still zu überschreiben.
