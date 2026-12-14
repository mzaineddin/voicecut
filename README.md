# VoiceCut – Einfacher Voiceover Recorder (PWA)

**VoiceCut** ist eine minimalistische, mobile-first Web-App (Progressive Web App) für die Aufnahme von Voiceovers für **TikTok**, **Instagram Reels** und **YouTube Shorts** – inspiriert vom TikTok-Voiceover-Editor, aber rein für Audio und ohne Videoimport.

Satz für Satz einsprechen, Fehler mit einem Tipp rückgängig machen, direkt weiter aufnehmen und alles nahtlos als eine einzige Audiodatei exportieren.

---

## Funktionen im Überblick

- **Sofortige Satz-für-Satz-Aufnahme (CapCut-/TikTok-Prinzip):** Warmes 256-kbps-Mikrofon ohne Telefon-/Anruf-Modus auf iOS, 60/120-FPS-Retina-Wellenform (auch für 20+-Minuten-Aufnahmen) und Pausen-Lücken einfach durch Rechts-Wischen auf der Timeline.
- **Lokaler KI-Rauschfilter ([RNNoise](https://github.com/xiph/rnnoise)) + 3-Stufen-Bewegungsfilter:** Entfernt Zimmerrauschen, Lüfter und Griffgeräusche direkt im Web-Worker auf dem Gerät – nach dem ersten Laden auch komplett offline.
- **7 natürliche Studio-Stimmen + SoundTouch-Engine:** `Original`, `Studio Pro`, `Tiefer & Kino`, `Ultra Bass` (echter Sub-Oktav-Bass), `Kino Hall`, `Weich & Samt` & `Klar & Hell` sowie Regler für **Tiefe/Bass**, **Weich ↔ Klar**, **Echo/Raum (0–100 %)**, **Tonhöhe (−6 bis +6 Halbtöne)** und **Lautstärke**.
- **CapCut-Editing pro einzelnem Clip:** Clips direkt an der weißen Linie **Teilen**, **Kopieren**, mit dem **3D-Präzisions-Zahnrad (0,01 s)** fein kürzen oder pro Clip eigenes **Echo** (mit weichem Nachhall-Übergang), **Stimm-Preset**, **Lautstärke (20–250 %)**, **tonhöhen-stabiles Tempo (0,75×–1,35×)** und **Fade In/Out** einstellen.
- **2-Spur-Mixer (Stimme + Hintergrundmusik):** Musik importieren, Lautstärke, Startpunkt, Auto-Ducking während des Sprechens und 1,5-s-Fade-Out am Ende.
- **50-Schritte-Rückgängig & Wiederholen:** Touch-Pfeile (`↶` / `↷`) sowie `Strg+Z` / `Strg+Y` (`⌘Z` / `⌘⇧Z`), dauerhaft pro Projekt in IndexedDB gespeichert.
- **Mehrsprachiger Teleprompter (Deutsch & Arabisch RTL):** Volle Rechts-nach-Links-Unterstützung (`SF Arabic`), Auto-Scroll, Zielzeit-Anzeige sowie **automatischer Titel** aus den ersten Wörtern (plus optionales AR/DE-Sprachdiktat beim Export).
- **Clientseitiger Export (MP3 256 kbps, WAV 16-Bit, 9:16 MP4-Video mit schwarzem Bild, M4A AAC)** inkl. **−14 LUFS Broadcast-Normalisierung**, Mix-Vorschau und nativem iOS-Teilen-Menü (*In Dateien sichern*, CapCut, AirDrop).
- **Sauberer App-Start & 100 % Privat:** Startet beim frischen Öffnen mit einer neuen leeren Aufnahme (alle bisherigen Projekte bleiben unter `< VoiceCut` gespeichert). Kein Backend, kein Account, keine Werbung, null Cloud-Upload.

---

## Lokale Entwicklung

Voraussetzung: **Node.js 20+**

```bash
# Abhängigkeiten installieren
npm install

# Entwicklungsserver starten
npm run dev

# Automatisierte Unit- & Integrationstests ausführen
npm test

# Produktions-Build erstellen
npm run build

# Produktions-Build lokal prüfen
npm run preview
```

---

## Kostenloses Hosting über GitHub Pages (inkl. HTTPS)

GitHub Pages stellt automatisch **HTTPS** bereit – das ist zwingend erforderlich, damit iOS Safari den Mikrofonzugriff erlaubt. Dein Computer muss danach nicht eingeschaltet sein.

### Schritt-für-Schritt-Deployment

1. **Neues GitHub-Repository erstellen** (z. B. `voicecut`, öffentlich oder mit GitHub Pages aktiviert).
2. **Code in das Repository pushen** (auf den Branch `main`):
   ```bash
   git init
   git add .
   git commit -m "Initial commit: VoiceCut Voiceover Recorder"
   git branch -M main
   git remote add origin https://github.com/<DEIN-BENUTZERNAME>/<DEIN-REPO>.git
   git push -u origin main
   ```
3. **GitHub Pages auf „GitHub Actions“ umstellen:**
   - Öffne auf GitHub dein Repository → **Settings** → **Pages**.
   - Wähle unter **Build and deployment → Source** die Option **GitHub Actions**.
4. **Automatisches Deployment abwarten:**
   - Der enthaltene Workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) führt automatisch `npm ci`, `npm test` und `npm run build` mit der passenden `VITE_BASE_PATH` (`/<DEIN-REPO>/`) aus und veröffentlicht die App.
   - Deine App ist nach ca. 1–2 Minuten dauerhaft unter `https://<DEIN-BENUTZERNAME>.github.io/<DEIN-REPO>/` erreichbar.

> **Hinweis zur Base-URL:** `vite.config.ts` liest `VITE_BASE_PATH` (Standard `./`). Im GitHub-Actions-Workflow wird `VITE_BASE_PATH=/${{ github.event.repository.name }}/` automatisch gesetzt, sodass Assets, Manifest und Service Worker unter jeder Repository-URL korrekt laden.

---

## VoiceCut zum iPhone-Home-Bildschirm hinzufügen

1. Öffne deine GitHub-Pages-URL (`https://<DEIN-BENUTZERNAME>.github.io/<DEIN-REPO>/`) in **Safari** auf dem iPhone.
2. Tippe unten in der Safari-Leiste auf das **Teilen-Symbol** (Quadrat mit Pfeil nach oben).
3. Scrolle nach unten und tippe auf **„Zum Home-Bildschirm“**.
4. Bestätige den Namen **VoiceCut** und tippe auf **„Hinzufügen“**.
5. Öffne VoiceCut anschließend direkt vom Home-Bildschirm – die App startet im Vollbildmodus wie eine native iPhone-App und funktioniert nach dem ersten Laden auch offline.

Beim ersten Tippen auf **Aufnehmen** fragt iOS einmalig nach der Mikrofon-Berechtigung → **Erlauben** antippen.

---

## Bekannte iOS- & Browser-Einschränkungen (Transparenz)

- **HTTPS erforderlich:** Auf dem iPhone erlaubt Safari `getUserMedia` (Mikrofon) ausschließlich über HTTPS (oder `localhost`). GitHub Pages erfüllt diese Voraussetzung automatisch.
- **M4A (AAC)-Export:** Der clientseitige M4A-Export nutzt die WebCodecs-API (`AudioEncoder` mit `mp4a.40.2`). Je nach Browser- und iOS-Version steht diese API nicht überall zur Verfügung. VoiceCut prüft die Unterstützung dynamisch zur Laufzeit – falls M4A nicht unterstützt wird, stehen **WAV** und **MP3** jederzeit zuverlässig bereit.
- **Hintergrund-Unterbrechungen unter iOS:** Wenn während einer laufenden Aufnahme die App minimiert wird oder ein Anruf eingeht, beendet iOS den Mikrofonzugriff. VoiceCut erkennt diesen Wechsel (`visibilitychange`, `track.ended`, `AudioContext` `interrupted`), sichert den bisherigen Abschnitt automatisch in IndexedDB und zeigt einen Hinweis an.
- **Speicherbereinigung unter iOS (IndexedDB):** iOS kann lokalen Website-Speicher nach längerer Inaktivität freigeben, wenn wenig Gerätespeicher frei ist. Fertige Voiceovers sollten daher immer per **Audio exportieren** in der Dateien-App gesichert werden.
- **iOS-Teilen-Menü (`navigator.share`):** Auf Desktop-Browsern ohne Datei-Sharing-Unterstützung lädt VoiceCut die Audiodatei automatisch direkt herunter.
