# CLAUDE.md — Brauerei Monorepo

This file provides shared guidance for Claude Code when working anywhere in this repository. Each sub-project loads this file first, then its own CLAUDE.md with project-specific details.

## Monorepo-Struktur

```
Brauerei/
├── SensActCtrl/   ESP32-Library: generische Sensor/Aktor/Regler-Primitive + Remote-Transporte
├── BrewControl/   Web-UI Consumer: Firmware (ESPAsyncWebServer) + Preact-SPA (Vite)
└── BrewServer/    Server für Rezepte und Sude (Node, PGlite); nutzt die Web-UI aus BrewControl/web
```

**Verhältnis:** SensActCtrl stellt die Domain-Abstraktionen bereit (`Registry`, `Sensor`, `Actuator`, `Controller`, `RegistrySnapshot`). BrewControl nutzt diese Library unverändert und fügt HTTP + SSE Transport sowie das Browser-Frontend hinzu. Die Library ist frontend-agnostisch — `serializeRegistry()` emittiert bereits das vollständige JSON-State.

**SensActCtrl bleibt standalone veröffentlichbar** (library.json / library.properties sind unverändert).

**lib_dep:** `BrewControl/firmware/platformio.ini` referenziert die Library via `symlink://../../SensActCtrl` — kein Publish-Umweg nötig.

## Common Commands

```powershell
# SensActCtrl — Unit-Tests (native, kein Hardware nötig)
cd SensActCtrl
pio test -e native               # 358 Tests
pio run -e esp32dev_core2         # Compile-Check gegen Arduino Core 2 (globales Core-Dir, nicht .pc3)

# BrewControl — Firmware
cd BrewControl/firmware
pio test -e native               # 178 Tests der Firmware selbst (test/, kein Hardware nötig)
pio run -e lilygo_t_display_s3_amoled              # compile-smoke
pio run -e lilygo_t_display_s3_amoled -t upload    # flash
pio device monitor               # serial @ 115200
# Achtung: `pio run -e native` schlägt hier fehl und ist kein Defekt —
# das Env ist mit `test_build_src = no` reines Test-Env, `src/` gehört
# nicht dazu und lässt sich ohne Arduino-Header ohnehin nicht bauen.

# BrewControl — Web-Frontend
cd BrewControl/web
pnpm install
pnpm dev                         # HMR auf :5173, /api → ESP32
pnpm build                       # → web/dist/, auf SD-Karte kopieren
pnpm build:server                # → web/dist-server/, Oberfläche für BrewServer
pnpm typecheck

# BrewServer
cd BrewServer
pnpm install
pnpm start                       # http://localhost:8080, Anmelde-Code steht in der Konsole
pnpm test
pnpm typecheck
```

## Dokumentation

SensActCtrl und BrewControl werden nicht mehr unabhängig geplant — Backlog,
offene Punkte und Session-Log leben ausschließlich auf Root-Ebene, unabhängig
davon, welches Teilprojekt eine Änderung betrifft:

- **`PLAN.md`** (Root): **nur Offenes** — Bugs, bekannte Einschränkungen, Backlog, Feature-Gedanken, beide Projekte. Sobald ein Punkt umgesetzt ist, wird er ersatzlos entfernt (kein durchgestrichener „erledigt"-Eintrag, keine Pointer-Zeile) — die Historie lebt in SESSION.md.
- **`SESSION.md`** (Root): chronologisches Log, ein kurzer Absatz pro Thema/Session mit Verweis auf die volle Historie. Erledigtes aus PLAN.md landet hier.
- **`SESSION-archive.md`** (Root): volle Detail-Historie älterer, abgeschlossener Themen (Root-Cause, Umsetzung, Verifikation) — unverändert übernommen, nicht gekürzt.
- **`SensActCtrl/CLAUDE.md`**: Library-spezifischer Kontext.
- **`SensActCtrl/README.md`**: Architektur-/API-Referenz — bleibt bewusst eigenständig verständlich, da die Library separat als PlatformIO-/Arduino-Paket veröffentlichbar ist (Standalone-Publish-Anspruch).
- **`BrewControl/CLAUDE.md`**: BrewControl-spezifischer Kontext.
- **`BrewControl/README.md`**: Architektur-Referenz, API-Übersicht, Setup/Build/Deploy, Troubleshooting.
- **`BrewServer/README.md`**: Start, Einstellungen und Datensicherung des Servers; Konzept und Spec liegen unter `docs/superpowers/specs/2026-12-27-server-*.md`.
- **`BrewControl/docs/openapi.yaml`**: maschinenlesbarer API-Vertrag (OpenAPI 3.1) — **Single Source of Truth** für alle HTTP-Endpoints der Firmware. Jede API-Änderung in `WebUI.cpp` muss im selben Commit hier nachgezogen werden.

Vor substanziellen Änderungen: `PLAN.md` lesen. `SESSION.md` danach aktualisieren (neuer Eintrag, ggf. ältere abgeschlossene Themen nach `SESSION-archive.md` verschieben und im `SESSION.md`-Eintrag auf eine Kurzform kürzen).

---

## Verhaltensrichtlinien

Diese Richtlinien gelten für alle Arbeiten im Repository.

### 1. Think Before Coding

**Keine Annahmen. Keine versteckte Verwirrung. Tradeoffs benennen.**

Vor der Implementierung:
- Annahmen explizit formulieren. Bei Unsicherheit fragen.
- Bei mehreren Interpretationen alle nennen — nicht still eine wählen.
- Wenn ein einfacherer Ansatz existiert, sagen. Zurückdrängen wenn gerechtfertigt.
- Bei Unklarheit: stoppen, benennen was unklar ist, fragen.

### 2. Simplicity First

**Minimaler Code der das Problem löst. Nichts Spekulatives.**

- Keine Features über das Verlangte hinaus.
- Keine Abstraktionen für Einzel-Use-Code.
- Keine "Flexibilität" oder "Konfigurierbarkeit" die nicht verlangt wurde.
- Kein Error-Handling für unmögliche Szenarien.
- Wenn 200 Zeilen, die 50 sein könnten: neu schreiben.

Frage: "Würde ein Senior-Engineer das als überkompliziert bezeichnen?" Wenn ja: vereinfachen.

### 3. Surgical Changes

**Nur anfassen was notwendig ist. Nur den eigenen Müll aufräumen.**

Beim Editieren von bestehendem Code:
- Keinen benachbarten Code, Kommentare oder Formatierung "verbessern".
- Nichts refaktoren was nicht kaputt ist.
- Bestehenden Stil matchen, auch wenn man es anders machen würde.
- Wenn unbenutzter Code auffällt: erwähnen — nicht löschen.

Wenn eigene Änderungen Orphans erzeugen:
- Imports/Variablen/Funktionen entfernen die durch die eigenen Änderungen unbenutzt wurden.
- Vorher existierenden Dead-Code nicht entfernen, außer explizit verlangt.

Test: Jede geänderte Zeile sollte direkt auf das User-Request zurückführen.

### 4. Goal-Driven Execution

**Erfolgskriterien definieren. Loop bis verifiziert.**

Tasks in verifizierbare Ziele überführen:
- "Validierung hinzufügen" → "Tests für ungültige Inputs schreiben, dann grün machen"
- "Bug fixen" → "Test schreiben der den Bug reproduziert, dann grün machen"
- "X refaktoren" → "Tests vor und nach dem Refactor grün halten"

Für Multi-Step-Tasks einen kurzen Plan formulieren:
```
1. [Schritt] → verify: [Check]
2. [Schritt] → verify: [Check]
```

---

**Dokumentationssprache:** Plan/Session-Docs sind auf Deutsch; Code-Identifier und Inline-Kommentare bleiben Englisch.
