/**
 * Automated Headless Chrome E2E Test for VoiceCut
 * Tests the exact 8-step creator workflow using Chrome's built-in fake microphone stream
 * (--use-fake-device-for-media-stream --use-fake-ui-for-media-stream) on an iPhone-sized viewport (390x844).
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findBrowserExecutable() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start within ${timeoutMs}ms`);
}

function parseDisplayDuration(text) {
  // Format MM:SS.CC
  const m = text.trim().match(/^(\d+):(\d+)\.(\d+)$/);
  if (!m) return NaN;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + parseInt(m[3], 10) / 100;
}

async function recordClip(page, durationMs, expectedClipCount) {
  const recordBtn = page.getByTestId('record-btn');
  await recordBtn.click();
  // Confirm live recording clip appears
  await page.getByTestId('live-recording-clip').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(durationMs);
  await recordBtn.click();
  // Wait for clip count to update
  await page.waitForFunction(
    (expected) => {
      const el = document.querySelector('[data-testid="clip-count-summary"]');
      return el && el.textContent && el.textContent.includes(`${expected} Audioabschnitt`);
    },
    expectedClipCount,
    { timeout: 8000 },
  );
}

async function main() {
  const port = 4179;
  const baseUrl = `http://127.0.0.1:${port}/`;

  console.log('Starting Vite preview server...');
  const server = spawn('npx.cmd', ['vite', 'preview', '--port', String(port), '--host', '127.0.0.1', '--strictPort'], {
    stdio: 'pipe',
    shell: true,
  });

  const consoleErrors = [];
  let browser;

  try {
    await waitForServer(baseUrl);
    console.log(`Preview server running at ${baseUrl}`);

    const executablePath = findBrowserExecutable();
    console.log(`Launching headless browser: ${executablePath ?? 'default'}`);

    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      permissions: ['microphone'],
      acceptDownloads: true,
    });

    const page = await context.newPage();
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByTestId('record-btn').waitFor({ state: 'visible', timeout: 10000 });

    // Step 1: Record sentence 1 and stop
    console.log('Step 1: Ersten Satz aufnehmen und stoppen...');
    await recordClip(page, 1100, 1);
    const durAfter1 = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter1 >= 0.4, `Expected duration after clip 1 >= 0.4s, got ${durAfter1}s`);
    console.log(`  ✓ Clip 1 aufgenommen (${durAfter1.toFixed(2)}s)`);

    // Step 2: Record sentence 2 and stop
    console.log('Step 2: Zweiten Satz aufnehmen und stoppen...');
    await recordClip(page, 1100, 2);
    const durAfter2 = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter2 > durAfter1 + 0.3, `Expected duration after clip 2 (${durAfter2}s) > clip 1 (${durAfter1}s)`);
    console.log(`  ✓ Clip 2 aufgenommen (Gesamt: ${durAfter2.toFixed(2)}s)`);

    // Step 3: Record sentence 3 with intentional mistake and stop
    console.log('Step 3: Dritten Satz (mit Fehler) aufnehmen und stoppen...');
    await recordClip(page, 950, 3);
    const durAfter3Bad = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter3Bad > durAfter2 + 0.3, `Expected duration after clip 3 (${durAfter3Bad}s) > clip 2 (${durAfter2}s)`);
    console.log(`  ✓ Clip 3 (Fehler) aufgenommen (Gesamt: ${durAfter3Bad.toFixed(2)}s)`);

    // Step 4: Undo ONLY sentence 3 with 1 click (+ verify Wiederherstellen safety net exists)
    console.log('Step 4: Nur den dritten Satz mit 1 Klick rückgängig machen...');
    await page.getByTestId('undo-btn').click();
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="clip-count-summary"]');
        return el && el.textContent && el.textContent.includes('2 Audioabschnitte');
      },
      null,
      { timeout: 5000 },
    );
    await page.getByTestId('restore-undo-btn').waitFor({ state: 'visible', timeout: 3000 });
    const durAfterUndo = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(
      Math.abs(durAfterUndo - durAfter2) < 0.05,
      `Expected duration after undo (${durAfterUndo}s) to match duration after clip 2 (${durAfter2}s)`,
    );
    console.log(`  ✓ Nur Clip 3 entfernt, Clips 1 & 2 unverändert (${durAfterUndo.toFixed(2)}s, Wiederherstellen-Option sichtbar)`);

    // Step 5: Re-record sentence 3
    console.log('Step 5: Dritten Satz erneut aufnehmen...');
    await recordClip(page, 1200, 3);
    const durAfter3Good = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter3Good > durAfter2 + 0.4, `Expected duration after re-recorded clip 3 (${durAfter3Good}s) > clip 2`);
    console.log(`  ✓ Clip 3 neu aufgenommen (Gesamt: ${durAfter3Good.toFixed(2)}s)`);

    // Step 6: Play all clips seamlessly back-to-back
    console.log('Step 6: Alle 3 Sätze nahtlos hintereinander abspielen...');
    await page.getByTestId('play-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="play-btn"]')?.textContent?.includes('Stopp'),
      null,
      { timeout: 4000 },
    );
    // Wait for playback to advance smoothly and finish (or verify active progress)
    await page.waitForTimeout(800);
    const midPlayDur = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(midPlayDur > 0.2, `Expected playback timer to advance (> 0.2s), got ${midPlayDur}s`);
    // Wait for playback to finish automatically
    await page.waitForFunction(
      () => document.querySelector('[data-testid="play-btn"]')?.textContent?.includes('Anhören'),
      null,
      { timeout: Math.ceil((durAfter3Good + 3) * 1000) },
    );
    console.log(`  ✓ Gesamte Aufnahme ohne Fehler abgespielt`);

    // Step 6b: Test CapCut-style horizontal scroll scrubbing -> play from middle (NOT from 0.00!)
    await page.evaluate(() => {
      const scroller = document.querySelector('[data-testid="timeline-scroll-container"]');
      if (scroller) {
        scroller.scrollLeft = 72; // ~1.5s into the recording
        scroller.dispatchEvent(new Event('scroll'));
      }
    });
    await page.waitForTimeout(150);
    const scrubbedTime = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(
      scrubbedTime > 0.8 && scrubbedTime < durAfter3Good - 0.5,
      `Expected scrubbed mid-timeline time between 0.8s and ${(durAfter3Good - 0.5).toFixed(2)}s, got ${scrubbedTime}s`,
    );
    await page.getByTestId('play-btn').click();
    await page.waitForTimeout(250);
    const playingFromMid = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(
      playingFromMid >= scrubbedTime - 0.1,
      `Expected playback to start from scrubbed position (${scrubbedTime}s), not 0s (got ${playingFromMid}s)`,
    );
    await page.getByTestId('play-btn').click(); // stop mid-play
    console.log(`  ✓ Timeline-Scrubbing & Abspielen ab der Mitte (${scrubbedTime.toFixed(2)}s) geprüft`);

    // Step 6c: Test Direct Main-Screen Quick-Sound Bar (Herren, Frauen, Tiefer & Warm, Rauschfilter)
    await page.getByTestId('quick-preset-male').click();
    await page.getByTestId('quick-preset-female').click();
    await page.getByTestId('quick-preset-deep').click();
    await page.getByTestId('quick-toggle-noise').click();
    // Reset back to original before export benchmark so export speed check stays clean
    await page.getByTestId('quick-preset-original').click();
    await page.getByTestId('quick-toggle-noise').click();
    console.log('  ✓ Startseiten-Klang-Leiste (Herren, Frauen, Tiefer & Warm, Rauschfilter) geprüft');

    // Step 7: Export entire recording as WAV and MP3 (+ test Final Mix Preview via Web Audio)
    console.log('Step 7: Gesamte Aufnahme als eine Audiodatei exportieren (WAV & MP3)...');
    await page.getByTestId('export-btn').click();
    await page.getByTestId('export-download-btn').waitFor({ state: 'visible', timeout: 5000 });

    // Verify Final Mix Preview plays and stops cleanly
    await page.getByTestId('export-preview-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="export-preview-btn"]')?.textContent?.includes('Stopp'),
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(300);
    await page.getByTestId('export-preview-btn').click();
    console.log('  ✓ Export-Mix-Vorschau (Web Audio) geprüft');

    const [wavDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.getByTestId('export-download-btn').click(),
    ]);
    const wavPath = await wavDownload.path();
    assert(wavPath && fs.existsSync(wavPath), 'WAV download file missing');
    const wavBytes = fs.readFileSync(wavPath);
    const riffHeader = wavBytes.subarray(0, 4).toString('ascii');
    const waveHeader = wavBytes.subarray(8, 12).toString('ascii');
    assert(riffHeader === 'RIFF' && waveHeader === 'WAVE', `Invalid WAV header: ${riffHeader}/${waveHeader}`);
    assert(wavBytes.length > 50000, `Expected substantial merged WAV (>50KB), got ${wavBytes.length} bytes`);
    console.log(`  ✓ WAV exportiert: ${wavDownload.suggestedFilename()} (${(wavBytes.length / 1024).toFixed(1)} KB)`);

    // Also test MP3 export
    await page.getByRole('button', { name: /MP3/ }).click();
    const [mp3Download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.getByTestId('export-download-btn').click(),
    ]);
    const mp3Path = await mp3Download.path();
    assert(mp3Path && fs.existsSync(mp3Path), 'MP3 download file missing');
    const mp3Bytes = fs.readFileSync(mp3Path);
    assert(mp3Bytes.length > 10000, `Expected substantial MP3 (>10KB), got ${mp3Bytes.length} bytes`);
    console.log(`  ✓ MP3 exportiert: ${mp3Download.suggestedFilename()} (${(mp3Bytes.length / 1024).toFixed(1)} KB)`);

    // Close export sheet
    await page.getByRole('button', { name: 'Export schließen' }).click();

    // Test Clip Selection & Inspector
    await page.getByTestId('timeline-clip-1').click();
    await page.getByTestId('clip-action-bar').waitFor({ state: 'visible', timeout: 3000 });
    await page.getByRole('button', { name: 'Auswahl schließen' }).click();
    console.log('  ✓ Clip-Auswahl & Aktionsleiste geprüft');

    // Step 8: Reload page and verify project & all 3 clips are restored from IndexedDB
    console.log('Step 8: Seite neu laden und gespeichertes Projekt wieder öffnen...');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="clip-count-summary"]');
        return el && el.textContent && el.textContent.includes('3 Audioabschnitte');
      },
      null,
      { timeout: 8000 },
    );
    const durAfterReload = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(
      Math.abs(durAfterReload - durAfter3Good) < 0.05,
      `Expected restored duration (${durAfterReload}s) to match saved duration (${durAfter3Good}s)`,
    );
    console.log(`  ✓ Projekt nach Reload komplett wiederhergestellt (3 Abschnitte, ${durAfterReload.toFixed(2)}s)`);

    // Verify Projects overview & creating a second project
    await page.getByTestId('open-projects-btn').click();
    await page.getByTestId('new-project-btn').waitFor({ state: 'visible', timeout: 4000 });
    await page.getByTestId('new-project-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('0 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    console.log('  ✓ Projektverwaltung (Übersicht & Neues Projekt) geprüft');

    // Verify Settings, Klang-Studio presets & Light/Dark mode switch
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('voice-preset-deep').click();
    await page.getByRole('switch', { name: /Umgebungsgeräusche filtern/ }).click();
    await page.getByRole('button', { name: /Light Mode/ }).click();
    const isLight = await page.evaluate(() => document.documentElement.classList.contains('light'));
    assert(isLight, 'Expected html element to have .light class after switching to Light Mode');
    await page.getByRole('button', { name: /Dark Mode/ }).click();
    await page.getByRole('button', { name: 'Einstellungen schließen' }).click();
    console.log('  ✓ Einstellungen, Klang-Studio (Tiefer & Warm + Umgebungsfilter) & Dark/Light Mode geprüft');

    // Capture a screenshot of the restored 3-clip project for visual verification!
    await page.getByTestId('open-projects-btn').click();
    await page.getByText('Mein erstes Voiceover').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('3 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    const screenshotPath = path.resolve(process.cwd(), 'e2e', 'voicecut-preview.png');
    await page.screenshot({ path: screenshotPath });
    console.log(`  ✓ Visual screenshot saved to ${screenshotPath}`);

    assert(
      consoleErrors.length === 0,
      `Console/Page errors occurred during E2E test:\n${consoleErrors.join('\n')}`,
    );

    console.log('\nALLE 8 SCHRITTE + ZUSATZPRÜFUNGEN ERFOLGREICH BESTANDEN!');
  } finally {
    if (browser) await browser.close();
    if (process.platform === 'win32' && server.pid) {
      spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      server.kill('SIGTERM');
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
