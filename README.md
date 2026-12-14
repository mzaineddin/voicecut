# VoiceCut – Einfacher Voiceover Recorder (PWA)

**VoiceCut** ist eine minimalistische, mobile-first Web-App (Progressive Web App) für die Aufnahme von Voiceovers für **TikTok**, **Instagram Reels** und **YouTube Shorts** – inspiriert vom TikTok-Voiceover-Editor, aber rein für Audio und ohne Videoimport.

Satz für Satz einsprechen, Fehler mit einem Tipp rückgängig machen, direkt weiter aufnehmen und alles nahtlos als eine einzige Audiodatei exportieren.

---

## Funktionen im Überblick

- **KI-Filter** entfernt mit [RNNoise](https://github.com/xiph/rnnoise) Hintergrundgeräusche aus der Sprachspur. Er läuft lokal bei Wiedergabe und Export und ersetzt bei Aktivierung den klassischen Rauschfilter. Nach vollständigem Laden ist das Modell offline verfügbar.
- **Satz-für-Satz-Aufnahme (TikTok-Prinzip):** Aufnahme mit einem Klick starten & stoppen. Jeder Satz wird als eigener Clip gespeichert und sofort nahtlos hinter dem vorherigen angeordnet – **ohne künstliche Pausen**.
- **Rückgängig und Wiederholen** mit den Pfeilen neben der Aufnahmetaste oder **Strg+Z** und **Strg+Y** (auch **Strg+Umschalt+Z**, am Mac **⌘Z** und **⌘⇧Z**). Pro Projekt bleiben bis zu 50 Audiobearbeitungen lokal gespeichert, auch nach Neuladen. Das gilt auch für „Alle Audios löschen“. Beim Löschen des gesamten Projekts wird sein Verlauf entfernt. Neue Änderungen verwerfen die Wiederholen-Liste.
- **Echo pro Abschnitt** durch Antippen des Clips und **FX · Echo**. Wähle **Projekt** für den gemeinsamen Wert, **Aus** für ein trockenes Signal oder stelle den Regler auf 0–100 %. Der restliche Klang des Clips bleibt erhalten.
- **Stille weg** kürzt lange Pausen beim Anhören und Export. Die Abspielmarke überspringt entfernte Stellen. Die Originaldaten und manuell gesetzten Pausen bleiben erhalten.
- **Horizontale Audio-Timeline mit Live-Wellenform:** Während der Aufnahme wächst dein aktiver Abschnitt live mit Echtzeit-Wellenform mit.
- **Clip-Bearbeitung:** Tippe auf einen beliebigen Abschnitt zum **Anhören**, **Kürzen (Trimmen)**, **Ersetzen** (direkt an dieser Stelle neu einsprechen), **Umordnen (Links/Rechts)** oder **Löschen**.
- **Nahtlose Gesamtwiedergabe:** Alle Abschnitte werden über die Web Audio API sample-genau ohne Lücken hintereinander abgespielt.
- **Clientseitiger Export & iOS-Teilen-Menü:**
  - **WAV** (16-Bit PCM, verlustfrei – funktioniert in jedem Browser und auf jedem iPhone).
  - **MP3** (192 kbps, vollständig lokal im Browser kodiert).
  - **M4A (AAC)** (wird dynamisch angeboten, sofern der Browser WebCodecs `AudioEncoder` mit `mp4a.40.2` unterstützt).
  - Direktes Teilen über das native iOS-Teilen-Menü (*In Dateien sichern*, AirDrop, CapCut, Instagram usw.) sowie Download-Fallback.
- **Integrierter Teleprompter (optional & ausblendbar):** Eigene Sprechertexte einfügen, Schriftgröße anpassen, manuelles & automatisches Scrollen während der Aufnahme, geschätzte Sprechdauer anhand der Wortanzahl und Zielzeit-Vergleich (15s / 20s / 30s / 45s / 60s oder frei wählbar).
- **Projektverwaltung & Auto-Save (IndexedDB):** Alle Clips und Projekte werden nach jedem Schritt automatisch lokal im Browser gespeichert. Nach versehentlichem Schließen wird das letzte Projekt sofort wiederhergestellt. Projekte können erstellt, umbenannt, dupliziert und gelöscht werden.
- **Optionale Audioverbesserung (standardmäßig deaktiviert):** Rauschunterdrückung, Lautstärkenormalisierung, automatisches Entfernen unnötiger Stille und Mikrofon-Pegelanzeige – alles 100 % lokal.
- **Dark Mode & Light Mode:** Standardmäßig dunkles Design, jederzeit umschaltbar.
- **100 % Privat & Offline-fähig:** Kein Backend, keine Registrierung, keine Werbung, keine Übertragung von Audiodaten an Server.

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
