# Server für Rezepte und Sude — Konzept

**Datum:** 2026-12-27
**Status:** Entwurf, noch nicht freigegeben. Getroffene und offene Entscheidungen stehen am Ende.
**Kontext:** Rezepte, Sude, Lager und Brauanlage liegen heute als JSON-Dokumente auf der SD-Karte eines
Boards, die Oberfläche dazu ist das Paket `recipes` der Web-UI. Sie sollen auf einen gehosteten Server
wandern können, die Boards bleiben vor Ort.

## Vorgaben des Nutzers (2026-12-27)

1. Der Server ist **von Anfang an für andere** gedacht, nicht nur für die eigene Brauerei.
2. Dashboards der Boards braucht der Server nicht. **Sensoren, Aktoren und Regler aller Boards** sollen aber
   in der Brausteuerung am Brautag nutzbar sein.
3. Fällt Internet oder Server aus, bleibt der **laufende Sud bedienbar**: Rezept und Schritte sehen,
   Messwerte und Haken eintragen, Abgleich später. Planen und Rezepte bearbeiten braucht Verbindung.
4. **Beides, eine Codebasis:** Dieselbe Oberfläche läuft wahlweise am Board (SD-Karte) oder am Server.

## Aufgabenteilung

Der Leitsatz: **Der Server weiß, was gebraut wird. Das Board weiß, was gerade passiert.**

| | Server | Board |
|---|---|---|
| Rezepte, Sude, Lager, Brauanlage, Profile, eigene Zutaten | führend | nur im Betrieb ohne Server |
| Zutatenkatalog, Bierstile | liefert sie aus | im Paket `recipes` |
| Programm erzeugen | rechnet es aus dem Rezept (heutiger Code in `brewPrograms.ts`) | |
| Programm ausführen | nie | immer, auch ohne Verbindung |
| Regelung, Not-Aus, Alarme, Timer | nie | immer |
| Messwerte | Kopie für den Verlauf im Sud | führend, Log auf der SD |
| Geräte einrichten, Dashboard, Updates, WLAN | nie | immer |

Der Server greift also nie in einen Regelkreis ein. Er schickt Programme und einzelne Befehle, das Board
führt aus und meldet den Zustand zurück. Was das Board meldet, gilt.

## Mehrere Boards am Brautag

Jedes Sudhaus und jeder Gärplatz bekommt ein **Leitboard** (`boardId`). Das Programm läuft komplett dort,
und alle Verknüpfungen (`controller`, `actuator`, `sensor`) bleiben wie heute IDs auf diesem einen Board.
Sudhaus und Gärplatz dürfen verschiedene Leitboards haben.

Geräte anderer Boards kommen als **Remote-Item** auf das Leitboard, über die vorhandene Verbindung im
Heimnetz (MQTT, ESP-NOW, WebSocket, Webhook). Der Weg führt bewusst nicht über den Server: Sonst hinge die
Maische am Internet.

- **Sensoren und Aktoren:** geht heute schon (`RemoteSensor`, `RemoteActuator`).
- **Regler: geht heute nicht.** Es gibt keinen `RemoteController`, `Discovery.h` listet keine Regler. Das ist
  der Backlog-Punkt „Remote-Regler-Proxy“ und wird **Voraussetzung** für Vorgabe 2. Der Regelkreis bleibt
  dabei auf dem anderen Board, das Leitboard setzt nur Sollwert und Ein/Aus.
- **Veraltete Werte:** `RemoteSensor` übernimmt nur, was das andere Board schickt, und kennt keine Zeitgrenze.
  Fällt es aus, bleibt der letzte Wert gültig stehen, ein Regler am Leitboard regelt darauf weiter und heizt
  womöglich durch. Der Backlog-Punkt „Zuletzt gesehen“ gehört deshalb davor, mit einer Zeitgrenze, nach der der
  Wert ungültig wird. Alle Reglertypen schalten bei ungültigem Wert ab (PID und
  Zweipunkt nach 10 s, seit 2026-12-27).
- **Komfort, später:** Im Sudhaus-Editor am Server die Geräte aller Boards der Brauerei zur Auswahl anbieten
  und das Remote-Item auf dem Leitboard anlegen lassen. Bis dahin legt man es wie heute am Board an.

## Verbindung zwischen Board und Server

**Empfehlung: Das Board baut eine WebSocket-Verbindung über TLS zum Server auf** und hält sie offen. Im
Heimnetz ist keine Portfreigabe nötig, und der Rückweg für Befehle ist damit da.

| Weg | Bewertung |
|---|---|
| **WebSocket über TLS, vom Board aus** | Empfehlung. Ein Kanal für Anfragen und Livewerte, `links2004/WebSockets` kann TLS und ist schon eingebunden. |
| MQTT über einen zentralen Broker | Kennt nur Items, nicht Programme und Logs. Dazu ein weiterer Dienst mit Rechten je Brauerei. |
| Webhook | Der Server müsste ins Heimnetz hinein, also Portfreigabe. Scheidet aus. |
| Browser spricht direkt mit dem Board | Eine https-Seite darf keine http-Adresse im Heimnetz aufrufen (Ausnahme nur in Chrome, siehe „HTTPS-Support“ in PLAN.md). |

Die vorhandene WebSocket-Anbindung der Library (`WebSocketTransport`, Hub) bleibt für das Heimnetz und ist
davon getrennt. Die Hub-Authentifizierung und die Webhook-Discovery hängen damit **nicht mehr** am Server.

### Protokoll

Der Server leitet Aufrufe der **vorhandenen API** (`openapi.yaml`) durch die Verbindung, statt eine zweite
zu erfinden:

- Anfrage `{ id, method, path, body }`, Antwort `{ id, status, body }`, lange Antworten in Teilen.
- Livewerte als Ereignis, nur solange am Server jemand zusieht. Heute 1 Snapshot/s, 3,8 KB am LilyGo und
  2,8 KB am runden Waveshare, höchstens 4160 Byte (`kSnapshotCap`).
- Meldungen und Zustandswechsel eines Programms immer.
- Lebenszeichen, Wiederverbinden mit wachsendem Abstand.

**Erlaubt ist nur eine feste Liste, geprüft auf dem Board:**

| Über den Server möglich | Nur im Heimnetz |
|---|---|
| Snapshot lesen, Item-Namen lesen | Items, Busse, Pins, Kalibrierung |
| Programme anlegen, steuern, löschen | Einstellungen, WLAN, Passwort, Dateien |
| Regler: Sollwert und Ein/Aus | Reglerparameter, AutoTune |
| Aktoren schalten | Firmware-Update, Sicherung einspielen |
| Logs anlegen und lesen | Logs löschen |
| Not-Aus **auslösen** | Not-Aus **aufheben** |

### Koppeln und Rechte

1. Am Server „Board hinzufügen“ zeigt einen kurzen, einmal gültigen Code.
2. Der Nutzer trägt ihn auf der Einstellungsseite des Boards ein. Wer das Board nicht bedienen darf, kann es
   also auch nicht koppeln.
3. Das Board erhält ein eigenes Geheimnis (im NVS, nicht auf der SD und nicht in der Sicherung). Am Server ist
   es je Board widerrufbar, dort liegt nur ein Hash.

Das Board **prüft das Zertifikat** des Servers. Der heutige Code tut das bei Updates und MQTT nicht
(`setInsecure()`), hier wäre das ein offenes Tor zur Heizung.

**Schalten nur nach Freigabe vor Ort (vorgesehen, Umsetzung später):** Aktoren und Regler nehmen Befehle des Servers erst
an, wenn jemand am Display oder in der Web-UI des Boards für 24 Stunden freigegeben hat. So kann ein
gestohlenes Konto keine Platte einschalten, während niemand da ist.

- **Von Anfang an:** Das Board prüft jeden Befehl des Servers an **einer** Stelle gegen die Liste oben, und die
  Einstellung kennt die Stufen **aus**, **nur lesen** und **schalten**.
- **Später:** die Stufe „schalten nach Freigabe“ mit Ablaufzeit an derselben Stelle. Ein Board, das nur einen
  Gärplatz steuert, bliebe auf „schalten“.
- **Spätestens** bevor der Server aus dem Internet erreichbar ist. Solange er im Heimnetz läuft, kommt ohnehin
  niemand von außen heran.

## Server

**Empfehlung:** TypeScript auf Node mit PostgreSQL, ein Container, ein Prozess, gehostet in der EU. Neuer
Ordner `BrewServer/` im Monorepo.

- **TypeScript**, weil die Fachlogik schon so vorliegt, ohne Browser läuft und getestet ist (`brews.ts`,
  `recipes.ts`, `brewPrograms.ts`, `docBundle.ts`). Der Server übernimmt etwa `summaryOf()`, statt sie ein
  drittes Mal zu schreiben.
- **Ablage als Dokumente:** eine Tabelle `docs(brewery_id, kind, id, rev, updated_at, body jsonb)`. Die
  Formate bleiben exakt die der SD-Karte, Sicherungen lassen sich in beide Richtungen einspielen.
- **Dieselben Routen** wie am Board (`/api/recipes`, `/api/brews`, …). Die Web-UI merkt keinen Unterschied.
- **Boards** hängen unter `/api/boards/<id>/…`, dahinter liegt die durchgeleitete Board-API.

### Konten und Brauereien

- **Konto** (Person) und **Brauerei** (Besitzerin aller Dokumente und Boards) sind getrennt, dazwischen steht
  eine Mitgliedschaft mit Rolle. Zum Start legt jedes Konto genau eine Brauerei an und ist Inhaber. Mitglieder
  einzuladen kommt später ohne Umbau dazu.
- Die Trennung nach Brauerei setzt **die Datenbank** durch (Row-Level Security), nicht nur der Code. Ein
  Test je Route prüft, dass eine fremde Brauerei 404 bekommt.
- Anmeldung per **Magic Link** an die E-Mail-Adresse, danach lange Sitzung. Der Server speichert so keine
  Passwörter. Der Link gilt kurz und einmal.

### Erst lokal, später auf einem Webserver

Derselbe Container läuft zuerst auf einem Rechner im Heimnetz und zieht später auf einen Webserver um. Der
Umzug ist eine Datenbanksicherung plus eine neue Serveradresse in den Boards. Unterschiede im lokalen Betrieb:

| | Lokal | Webserver |
|---|---|---|
| Anmeldung | kein Mailversand, der Magic Link steht im Server-Log | Versand über einen Mail-Dienst |
| Verbindung der Boards | `ws://`, nur zu Adressen im Heimnetz erlaubt | `wss://` mit Zertifikatsprüfung |
| Laufender Sud ohne Verbindung (S4) | nur an dem Rechner, auf dem der Server läuft: Browser erlauben Service Worker nur über https oder `localhost` | überall |
| Rechner aus | Rezepte und Sude nicht erreichbar, Boards laufen weiter | entfällt |

### Gleichzeitiges Bearbeiten

Heute gewinnt still, wer zuletzt speichert. Mit mehreren Geräten und Personen reicht das nicht:

- Jedes Dokument hat eine Revision. Speichern schickt die gelesene mit, bei Abweichung antwortet der Server
  mit 412.
- **Sude:** `patchBrew()` ändert schon heute nur ein Feld an einer frischen Kopie. Bei 412 wird neu gelesen
  und noch einmal angewendet, der Nutzer merkt nichts.
- **Rezepte:** Hinweis „inzwischen geändert“ mit der Wahl zwischen neu laden und als neue Version speichern.
- **Sudnummer:** rechnet vorerst weiter der Browser („höchste plus eins“). Eine im Server erzwungene Eindeutigkeit
  würde das Einspielen von Suden mehrerer Boards blockieren (Spec S1).

## Web-UI: eine Codebasis

Der heutige Schnitt ist günstig. Das Paket `recipes` ist ein eigener Teil des Builds. Mit Geräten sprechen
darin fünf Dateien unter `pages/brew/` (`BrewTimer`, `DeviceList`, `FermentCourse`, `FermentTab`,
`MashCourse`) sowie `ProgramCard.tsx` und `logWindow.ts`. Die Livewerte kommen zentral aus `app.tsx`.

- **Gerätezugriff bekommt eine Naht:** Die Geräteaufrufe erhalten das Board mit. Am Board bleibt es
  `/api/…`, am Server wird daraus `/api/boards/<id>/api/…`.
- **Zweiter Einstieg** für den Server: Anmeldung, Navigation ohne Geräteseiten, Liste der Boards mit
  Verbindungsstand. Alle Seiten des Pakets sind dieselben.
- Sudhaus und Gärplatz erhalten das optionale Feld `boardId`. Fehlt es, ist das eigene Board gemeint. Alte
  Dokumente bleiben gültig.
- **Regel für neue Funktionen:** Was Rezepte und Sude betrifft, muss mit reiner Dokumentablage auskommen,
  sonst läuft es am Board nicht. Reine Serverfunktionen (Konten, Mitglieder, Teilen) sind davon ausgenommen.

**Wer ist führend, wenn beides da ist?** Ein Board ist entweder eigenständig oder mit dem Server gekoppelt.

- **Eigenständig:** Unter `http://brewcontrol.local` gibt es wie heute Rezepte, Sude, Zutaten, Brauanlage und
  Rechner, gespeichert auf der SD-Karte.
- **Gekoppelt (Vorschlag):** Dashboard, Geräte, Logs, Alarme und Einstellungen bleiben unverändert auf dem Board.
  Nur die Rezept- und Sudseiten entfallen dort, an ihrer Stelle steht ein Link zum Server. Sonst gäbe es
  jedes Rezept zweimal, und eine Änderung am Board käme nie am Server an.

Beim Koppeln bietet das Board an, seine Dokumente auf den Server zu übertragen. Die Dateien auf der SD bleiben
unangetastet liegen und sind nach dem Entkoppeln wieder da. Einen laufenden Abgleich zwischen SD und Server
gibt es nicht.

## Ausfall der Verbindung

| Fall | Was weiterläuft | Was fehlt |
|---|---|---|
| Internet weg | Programm, Regelung, Alarme und Log am Board; der offene Sud im Browser | Livewerte und Schalten im Sud, dafür das Dashboard des Boards im WLAN |
| Server weg | wie oben | wie oben |
| Board weg | Sud am Server vollständig, Eingabe von Hand | Livewerte, Programm |
| WLAN weg | Programm und Regelung am Board, Bedienung am Display | alles im Browser, wenn das Handy nur WLAN hat |

- **Sud im Browser:** Ein Service Worker hält Oberfläche, Katalog und den laufenden Sud samt Rezept vor.
  Eingaben landen als einzelne Feldänderungen mit Zeitstempel in einer Warteschlange und werden bei
  Rückkehr der Reihe nach über `patchBrew()` nachgetragen. Wurde dasselbe Feld woanders später geändert, gilt
  die spätere Eingabe.
- **Verlauf ohne Lücke:** Das Board loggt ohnehin auf die SD. Der Server holt den fehlenden Zeitraum
  nach und speichert den Verlauf beim Abschluss des Suds dauerhaft.
- **„Weiter“ bei einem wartenden Programmschritt** geht ohne Internet nur am Board. Der Sud zeigt in dem Fall
  den Link `http://<board>.local`.

## Für andere betreiben

Das unterscheidet diese Lösung am stärksten von einem privaten Server. Vor der Öffnung nötig:

- **Recht:** Impressum, Datenschutzerklärung, Vertrag zur Auftragsverarbeitung mit Hoster und
  Mail-Dienst. Rechtlich prüfen lassen, dieses Dokument ersetzt das nicht.
- **Daten der Nutzer:** vollständiger Export (die Sicherungsformate gibt es) und Löschen des Kontos.
- **Betrieb:** tägliche Datenbanksicherung mit geprobter Wiederherstellung, Überwachung, Obergrenzen je
  Brauerei (Dokumente, Boards, Messdaten).
- **Rechte an mitgelieferten Daten:** Klären, ob die Zustimmung der BJCP (2026-11-13) einen öffentlichen
  Dienst abdeckt, und ebenso die Hersteller-Angaben im Zutatenkatalog.
- **Lizenzen:** Das Repo hat keine Lizenzdatei. `Arduino_CO5300.cpp` steht unter GPL-3.0 (siehe PLAN.md) und
  steckt in jeder AMOLED-Firmware, die andere installieren.
- **Firmware-Updates ohne Zertifikatsprüfung** (`setInsecure()` in `FirmwareUpdater.cpp`) vorher beheben.

**Empfehlung:** erst geschlossener Betrieb auf Einladung, dann offene Registrierung.

## Arbeitsspeicher für die Verbindung

Eine TLS-Verbindung braucht rund 50 KB Puffer. Der interne Speicher ist knapp, der PSRAM (8 MB) fast leer:

| Board (2026-12-27, laufender Betrieb) | intern frei | größter Block | Tiefststand |
|---|---|---|---|
| LilyGo (viele Items) | 78 KB | 32 KB | 62 KB |
| Waveshare rund (wenige Items) | 117 KB | 74 KB | 105 KB |
| Waveshare LCD-5B | nicht erreichbar | | |

**Die TLS-Puffer liegen bereits im PSRAM:** `tlsAllocToPsram()` in `main.cpp` biegt die Speicheranforderung der
TLS-Bibliothek seit 2026-09-27 um. Nachgemessen am LilyGo mit zwei Update-Prüfungen im Betrieb: 44 und 54 KB
gingen in den PSRAM und kamen danach vollständig zurück. Intern fehlten in den Proben höchstens rund 11 KB, darin
steckt auch die Arbeit der Prüfung selbst, der größte Block blieb bei 32 KB. Eine Brücke im Heimnetz (Raspberry Pi) ist damit **nicht
vorgesehen** (auch vom Nutzer nicht gewünscht).

**Weitere Reserve, falls nötig,** nach Aufwand und Nutzen:

| Was | Heute intern | Möglich | Haken |
|---|---|---|---|
| Kleine Speicherblöcke (unter 4 KB) von Items, Logs, Routen, JSON | rund 75 KB (Stores 22, Registry 36, Routen 18) | Grenze zur Laufzeit senken (`heap_caps_malloc_extmem_enable()`), ein großer Teil wandert in den PSRAM | PSRAM ist langsamer; Daten für Interrupts müssen intern bleiben. Messen und testen |
| Stack der Web-API (`async_tcp`) | 16 KB, davon höchstens 3,9 KB benutzt | auf 8 KB kürzen, bringt 8 KB | eine Build-Zeile; Reserve prüfen |
| Zeichenpuffer des Displays | 37 KB | bleibt intern (DMA), aber halbierbar: 18 KB | mehr Übertragungen, evtl. sichtbar langsamer |
| WLAN | rund 50 KB | nichts | im fertigen Arduino-Core festgelegt |

Schon im PSRAM: TLS, LVGL-Objekte, Alarm-Ring, Warteschlange und Stack des Push-Dienstes.

**Noch zu zeigen**, bevor S2 beginnt:

1. Die Verbindung hält 24 Stunden mit laufendem Programm, offenem Dashboard und Push, ohne dass der freie
   Speicher sinkt. Gemessen sind bisher nur kurze Verbindungen.
2. Das Board kann die durchgeleiteten Aufrufe an seine eigene API stellen (127.0.0.1). Sonst müssen die
   Handler aus `WebUI.cpp` herausgelöst werden. Bei MQTT scheiterte ein Selbstaufruf im Hauptloop.

## Etappen

Jede Etappe ist für sich nutzbar und bekommt eine eigene Spec.

| | Inhalt | Ergebnis | Aufwand |
|---|---|---|---|
| **S1** | Server mit Konto, Brauerei, Dokumenten und Revisionen; zweiter Einstieg der Web-UI; Übernahme der Sicherungen | Rezepte, Sude und Lager im Heimnetz auf jedem Gerät, noch ohne Boards | groß |
| **S0** | Versuch am LilyGo: Dauerverbindung über 24 Stunden, Selbstaufruf der eigenen API | Weg für S2 steht fest | klein |
| **S2** | Koppeln, Verbindung, Leitboard, Livewerte und Verläufe (nur lesen) | Der Sud zeigt, was am Kessel passiert | groß |
| **S3** | Programme und Schalten vom Sud aus | Brautag komplett am Server | mittel |
| **S4** | Laufender Sud ohne Internet | Vorgabe 3 erfüllt | mittel |
| **S5** | Regler anderer Boards (`RemoteController`), Ablauf veralteter Werte | Vorgabe 2 erfüllt | groß |
| **S6** | Umzug auf den Webserver: Mailversand, `wss://`, Freigabe vor Ort | Von überall erreichbar, auf Einladung | mittel |
| **S7** | Öffnung: Registrierung, Recht, Export und Löschen, Betrieb | Andere können sich anmelden | mittel |

S5 ist reine Library- und Firmware-Arbeit, hängt an keiner anderen Etappe und nützt auch ohne Server. Es kann
vorgezogen werden. S1 und S0 sind ebenfalls voneinander unabhängig.

**Auswirkung auf andere Vorhaben:** Die Rohstoffverwaltung sollte nach S1 kommen, weil ihre Buchungen mit
mehreren Personen Revisionen brauchen. BeerJSON-Export, manueller Sensor und RTC sind unabhängig.

## Nicht enthalten

- Dashboards und Geräteeinrichtung am Server, Firmware-Updates über den Server.
- Regelung oder Programmablauf im Server.
- Laufender Abgleich zwischen SD-Karte und Server.
- Rezepte öffentlich teilen, gemeinsamer Zutatenkatalog mit Prüfung. Beides baut später auf S1 auf.
- Native Apps, Bezahlung.

## Entscheidungen

**Getroffen (Nutzer, 2026-12-27):**

1. Schalten nach Freigabe vor Ort wird mitgedacht, aber noch nicht vollständig umgesetzt.
2. Anmeldung per Magic Link.
3. Der Server läuft zuerst lokal und zieht später auf einen Webserver um.
4. Keine Brücke im Heimnetz für TLS.

**Offen:**

1. **Gekoppeltes Board:** Entfallen Rezept- und Sudseiten dort zugunsten eines Links (Vorschlag), oder zeigt es
   sie lesend weiter an?
2. **Rechner für den lokalen Betrieb**, nötig ab S1. Anbieter, Domain und Impressum erst ab S6.
