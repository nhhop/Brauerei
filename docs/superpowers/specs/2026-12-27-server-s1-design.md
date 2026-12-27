# Server, Etappe S1: Dokumente, Konten, zweiter Einstieg — Spec

**Datum:** 2026-12-27
**Grundlage:** [Server-Konzept](2026-12-27-server-konzept-design.md)

## Ziel

Ein lokaler Server, auf dem Rezepte, Sude, Lager, Zutaten, Profile und Brauanlage liegen, mit derselben
Oberfläche wie am Board. Noch ohne Verbindung zu Boards.

**Fertig heißt:** Server starten, per Magic Link anmelden, Sicherungen vom LilyGo einspielen, Rezept bearbeiten,
Sud starten und durch die Phasen führen. Zwei Fenster überschreiben sich dabei nicht still. Das Board
verhält sich unverändert.

## Annahmen

- **Datenbank:** PGlite (`@electric-sql/pglite`), ein PostgreSQL im Node-Prozess mit Ablage in einem Ordner. Auf
  dem Rechner sind weder Docker noch PostgreSQL installiert. Das SQL ist dasselbe, für S6 kommt ein
  Adapter für einen echten PostgreSQL-Server dazu. Row-Level Security ist damit geprüft.
- **Ein Prozess je Datenordner.** Mehr kann PGlite nicht, mehr braucht der lokale Betrieb nicht.
- **Node 22**, gestartet mit `tsx`, also ohne Build-Schritt für den Server.
- **Abweichung vom Konzept:** Die Sudnummer rechnet weiter der Browser („höchste plus eins“). Eine
  eindeutige Nummer im Server würde das Einspielen von Suden mehrerer Boards blockieren.

## Aufbau

```
BrewServer/
├── src/db.ts        Datenbank, Schema, Zugriff je Brauerei (RLS)
├── src/docs.ts      Dokumentsammlungen: Liste, Lesen, Schreiben, Löschen
├── src/auth.ts      Magic Link, Sitzungen, Konto und Brauerei
├── src/app.ts       HTTP-Routen (Hono)
├── src/main.ts      Start: Konfiguration, Port, statische Dateien
└── test/            Vitest gegen eine Datenbank im Speicher
```

### Dokumente

Tabelle `docs(brewery_id, kind, id, rev, updated_at, body)`. Routen und Antworten sind die des Boards
(`openapi.yaml`): gleiche Pfade, 204 beim Schreiben, 400 „invalid id“/„id mismatch“, 404 „not found“.
`/api/recipes` und `/api/brews` liefern nur die Listenfelder, alle anderen Sammlungen ganze Dokumente. Mit einem Sud
gehen seine Messungen und Verkostungen.

**Revision:** Der Server legt beim Lesen `_rev` ins Dokument (`"<id>:<Nummer>"`). Kommt es beim Schreiben
zurück und passt nicht mehr, antwortet er mit 412. Nach dem Schreiben steht die neue Revision im Header `ETag`.

- `_rev` wird nie gespeichert.
- Die `id` darin sorgt dafür, dass Kopien („Duplizieren“, neue Version) nicht als veraltet gelten.
- Schreiben ohne `_rev` überschreibt, so arbeitet das Einspielen von Sicherungen.
- Das Board kennt `_rev` nicht. Ohne `ETag` bleibt im Browser alles wie heute.

### Anmeldung

- `POST /api/login {email}` erzeugt einen Code (8 Zeichen, 15 Minuten, einmalig) und schreibt den Link
  `<Adresse>/anmelden/<Code>` ins Server-Log. Die Antwort verrät nicht, ob es das Konto gibt.
- Der Code ist kurz, damit man ihn am Handy abtippen kann, solange es keinen Mailversand gibt. Dafür sind
  Fehlversuche begrenzt.
- Erst ein Klick auf „Anmelden“ löst den Code ein (`POST /api/login/confirm`), nicht das bloße Öffnen des Links.
- Beim ersten Mal entstehen Konto, Brauerei und Mitgliedschaft.
- Sitzung: zufälliges Cookie (`HttpOnly`, `SameSite=Lax`, bei https `Secure`), 90 Tage ab letzter Nutzung. In der
  Datenbank stehen von Code und Cookie nur Hashes.
- Schreibende Aufrufe mit fremdem `Origin` lehnt der Server ab.

### Web-UI

- `pnpm build:server` baut mit `server.html` und `src/server/main.tsx` nach `dist-server/`. Der Build für das
  Board bleibt gleich.
- Navigation: Rezepte, Sude, Zutaten, Profile, Rechner; Einstellungen mit Brauanlage, Sicherungen, Abmelden.
- `DEVICES` (Konstante aus dem Build-Modus) blendet am Server aus, was ein Board braucht: Timer, Programme,
  „Pumpen & Geräte“, Log-Verläufe. Messwerte trägt man von Hand ein. S2 ersetzt die Konstante durch das
  gekoppelte Board.
- Bei 412: Ein Sud wird neu gelesen und die Änderung noch einmal angewendet. Ein Rezept zeigt „inzwischen
  geändert“ mit „Neu laden“ und „Als neue Version speichern“. Alles andere meldet den Konflikt als Fehler.

## Nicht in S1

Boards koppeln, Livewerte, Mailversand, Mitglieder einladen, Offline-Betrieb, Container-Image.
