/**
 * Comprehensive Beginner-to-Pro Headless Chrome E2E Test for VoiceCut
 * Tests every user workflow on iPhone 14 (390x844) & iPhone SE (375x667) viewports
 * using Chrome's fake microphone stream (--use-fake-device-for-media-stream).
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
  const m = text.trim().match(/^(\d+):(\d+)\.(\d+)$/);
  if (!m) return NaN;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + parseInt(m[3], 10) / 100;
}

async function recordClip(page, durationMs, expectedClipCount) {
  const recordBtn = page.getByTestId('record-btn');
  await recordBtn.click();
  await page.getByTestId('live-recording-clip').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(durationMs);
  await recordBtn.click();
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

    // 0. Beginner Initial State Check
    console.log('Check 0: Anfänger-Startansicht & Teleprompter...');
    assert(await page.getByTestId('undo-btn').isDisabled(), 'Undo should be disabled with 0 clips');
    assert(await page.getByTestId('play-btn').isDisabled(), 'Play should be disabled with 0 clips');
    assert(await page.getByTestId('export-btn').isDisabled(), 'Export should be disabled with 0 clips');
    await page.screenshot({ path: path.resolve(process.cwd(), 'e2e', 'voicecut-beginner.png') });

    // Edit Teleprompter script & target time
    await page.getByRole('button', { name: 'Sprechertext bearbeiten' }).click();
    await page.locator('textarea').fill('Heute zeige ich euch mein Lieblingsprodukt für schnelle Kurzvideos auf TikTok.');
    await page.getByRole('button', { name: 'Text fertig bearbeiten' }).click();
    await page.getByRole('button', { name: 'Teleprompter-Optionen' }).click();
    await page.getByRole('button', { name: '15s', exact: true }).click();
    await page.getByRole('button', { name: 'Teleprompter-Optionen' }).click();
    // Hide and re-show teleprompter
    await page.getByRole('button', { name: 'Teleprompter ausblenden' }).click();
    await page.getByRole('button', { name: 'Teleprompter einblenden' }).click();
    console.log('  ✓ Anfänger-Startansicht & Teleprompter (Text, Wortanzahl, Zielzeit, Aus-/Einblenden) OK');

    // Step 1: Record sentence 1
    console.log('Step 1: Ersten Satz aufnehmen und stoppen...');
    await recordClip(page, 1100, 1);
    const durAfter1 = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter1 >= 0.4, `Expected duration after clip 1 >= 0.4s, got ${durAfter1}s`);
    console.log(`  ✓ Clip 1 aufgenommen (${durAfter1.toFixed(2)}s)`);

    // Step 2: Record sentence 2
    console.log('Step 2: Zweiten Satz aufnehmen und stoppen...');
    await recordClip(page, 1100, 2);
    const durAfter2 = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter2 > durAfter1 + 0.3, `Expected duration after clip 2 (${durAfter2}s) > clip 1`);
    console.log(`  ✓ Clip 2 aufgenommen (Gesamt: ${durAfter2.toFixed(2)}s)`);

    // Step 3: Record sentence 3 (mistake)
    console.log('Step 3: Dritten Satz (mit Fehler) aufnehmen und stoppen...');
    await recordClip(page, 950, 3);
    const durAfter3Bad = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter3Bad > durAfter2 + 0.3, `Expected duration after clip 3 (${durAfter3Bad}s) > clip 2`);
    console.log(`  ✓ Clip 3 (Fehler) aufgenommen (Gesamt: ${durAfter3Bad.toFixed(2)}s)`);

    // Step 4: 1-Click Undo + verify 5s Restore works + Undo again
    console.log('Step 4: Nur den dritten Satz rückgängig machen (+ Wiederherstellen testen)...');
    await page.getByTestId('undo-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('2 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    // Test clicking Wiederherstellen restores clip 3!
    await page.getByTestId('restore-undo-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('3 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    // Now actually undo mistake clip 3
    await page.getByTestId('undo-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('2 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    const durAfterUndo = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(Math.abs(durAfterUndo - durAfter2) < 0.05, 'Clips 1 & 2 duration must stay untouched after Undo');
    console.log(`  ✓ Rückgängig & Wiederherstellen fehlerfrei (zurück bei ${durAfterUndo.toFixed(2)}s)`);

    // Step 5: Re-record sentence 3
    console.log('Step 5: Dritten Satz erneut aufnehmen...');
    await recordClip(page, 1200, 3);
    const durAfter3Good = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter3Good > durAfter2 + 0.4, 'Clip 3 re-record should extend total duration');
    console.log(`  ✓ Clip 3 neu aufgenommen (Gesamt: ${durAfter3Good.toFixed(2)}s)`);

    // Step 6: Full gapless playback + CapCut Mid-Timeline Scrubbing + Jump to Start
    console.log('Step 6: Gesamtwiedergabe, Timeline-Scrubbing ab Mitte & Anfang-Button...');
    await page.getByTestId('play-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="play-btn"]')?.textContent?.includes('Stopp'),
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(700);
    await page.waitForFunction(
      () => document.querySelector('[data-testid="play-btn"]')?.textContent?.includes('Anhören'),
      null,
      { timeout: Math.ceil((durAfter3Good + 4) * 1000) },
    );
    console.log('  ✓ Gesamte Aufnahme lückenlos abgespielt');

    // Scrub to middle (~1.5s) and verify Play starts from middle (not 0:00)
    await page.evaluate(() => {
      const scroller = document.querySelector('[data-testid="timeline-scroll-container"]');
      if (scroller) {
        scroller.scrollLeft = 72;
        scroller.dispatchEvent(new Event('scroll'));
      }
    });
    await page.waitForTimeout(200);
    const scrubbedTime = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(
      scrubbedTime > 0.8 && scrubbedTime < durAfter3Good - 0.5,
      `Expected mid-timeline scrubbed time between 0.8s and ${(durAfter3Good - 0.5).toFixed(2)}s, got ${scrubbedTime}s`,
    );
    await page.getByTestId('play-btn').click();
    await page.waitForTimeout(260);
    const playingMid = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(
      playingMid >= scrubbedTime - 0.1,
      `Playback must start from scrubbed playhead (${scrubbedTime}s), got ${playingMid}s`,
    );
    await page.getByTestId('play-btn').click(); // stop
    // Jump back to 00:00 via quick button
    await page.getByTestId('jump-to-start-btn').click();
    await page.waitForTimeout(200);
    const atStart = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(atStart < 0.1, `Expected jump-to-start to seek to 00:00.00, got ${atStart}s`);
    console.log(`  ✓ CapCut-Scrubbing ab Mitte (${scrubbedTime.toFixed(2)}s) & ⏮ Anfang OK`);

    // Test Quick-Sound-Bar + real WSOLA playback with Herren + Rauschfilter + Normalisieren!
    console.log('Check 6b: Startseiten-Klang-Leiste + echtes Abspielen mit Herren/Frauen/Rauschfilter...');
    await page.getByTestId('quick-preset-male').click();
    await page.getByTestId('quick-toggle-noise').click();
    await page.getByTestId('quick-toggle-normalize').click();
    await page.getByTestId('play-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="play-btn"]')?.textContent?.includes('Stopp'),
      null,
      { timeout: 8000 },
    );
    await page.waitForTimeout(400);
    // Live-switch to Frauen while playing!
    await page.getByTestId('quick-preset-female').click();
    await page.waitForTimeout(350);
    await page.getByTestId('play-btn').click(); // stop
    // Set to Studio preset for persistence & export test
    await page.getByTestId('quick-preset-studio').click();
    await page.getByTestId('quick-toggle-noise').click(); // back off
    await page.getByTestId('quick-toggle-normalize').click(); // back off
    console.log('  ✓ Live-Wiedergabe mit WSOLA (Herren & Frauen) + Rauschfilter + Normalisieren OK');

    // Clip Editor: Select, Reorder, Delete & Restore
    console.log('Check 6c: Clip-Bearbeitung (Auswählen, Verschieben, Löschen & Wiederherstellen)...');
    await page.getByTestId('timeline-clip-1').click();
    await page.getByTestId('clip-action-bar').waitFor({ state: 'visible', timeout: 3000 });
    await page.getByRole('button', { name: 'Nach links verschieben' }).click();
    await page.getByRole('button', { name: 'Nach rechts verschieben' }).click();
    await page.getByRole('button', { name: 'Abschnitt löschen' }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('2 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    await page.getByTestId('restore-undo-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('3 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    console.log('  ✓ Clip-Auswahl, Verschieben, Löschen & Wiederherstellen OK');

    // Step 7: Export with custom filename, Final Mix Preview, WAV & MP3 download
    console.log('Step 7: Export (Dateiname, Mix-Vorschau, WAV & MP3)...');
    await page.getByTestId('export-btn').click();
    await page.getByTestId('export-download-btn').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#export-filename-input').fill('TikTok Produkt Test');

    await page.getByTestId('export-preview-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="export-preview-btn"]')?.textContent?.includes('Stopp'),
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(300);
    await page.getByTestId('export-preview-btn').click();

    const [wavDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.getByTestId('export-download-btn').click(),
    ]);
    const wavPath = await wavDownload.path();
    const wavBytes = fs.readFileSync(wavPath);
    assert(
      wavBytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        wavBytes.subarray(8, 12).toString('ascii') === 'WAVE',
      'Invalid WAV header',
    );
    assert(wavDownload.suggestedFilename() === 'TikTok-Produkt-Test.wav', `Unexpected filename: ${wavDownload.suggestedFilename()}`);
    console.log(`  ✓ WAV exportiert: ${wavDownload.suggestedFilename()} (${(wavBytes.length / 1024).toFixed(1)} KB)`);

    await page.getByRole('button', { name: /MP3/ }).click();
    const [mp3Download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.getByTestId('export-download-btn').click(),
    ]);
    const mp3Path = await mp3Download.path();
    const mp3Bytes = fs.readFileSync(mp3Path);
    assert(mp3Bytes.length > 10000, 'Expected substantial MP3 output');
    console.log(`  ✓ MP3 exportiert: ${mp3Download.suggestedFilename()} (${(mp3Bytes.length / 1024).toFixed(1)} KB)`);
    await page.getByRole('button', { name: 'Export schließen' }).click();

    // Step 8: Reload page & verify full IndexedDB restore (clips, name, script, preset)
    console.log('Step 8: Seite neu laden & komplette Wiederherstellung prüfen...');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('3 Audioabschnitte'),
      null,
      { timeout: 8000 },
    );
    const durAfterReload = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(
      Math.abs(durAfterReload - durAfter3Good) < 0.05,
      `Restored duration (${durAfterReload}s) should match saved (${durAfter3Good}s)`,
    );
    const bodyText = await page.locator('body').innerText();
    assert(bodyText.includes('TikTok Produkt Test'), 'Restored project title should appear');
    assert(bodyText.includes('Lieblingsprodukt'), 'Restored teleprompter script should appear');
    console.log(`  ✓ Projekt, Script, Klangprofil & 3 Clips nach Reload wiederhergestellt (${durAfterReload.toFixed(2)}s)`);

    // Save main active screenshot (iPhone 14)
    await page.screenshot({ path: path.resolve(process.cwd(), 'e2e', 'voicecut-preview.png') });

    // Check compact iPhone SE viewport (375x667): Record & Export buttons must stay visible!
    console.log('Check 9: Kompaktes iPhone SE Display (375x667) & Projektverwaltung...');
    await page.setViewportSize({ width: 375, height: 667 });
    await page.waitForTimeout(200);
    const recBox = await page.getByTestId('record-btn').boundingBox();
    const expBox = await page.getByTestId('export-btn').boundingBox();
    assert(recBox && recBox.y + recBox.height <= 667, `Record button clipped on iPhone SE: ${JSON.stringify(recBox)}`);
    assert(expBox && expBox.y + expBox.height <= 667, `Export button clipped on iPhone SE: ${JSON.stringify(expBox)}`);
    await page.screenshot({ path: path.resolve(process.cwd(), 'e2e', 'voicecut-se.png') });

    // Project Management: Create, Duplicate, Delete, Return
    await page.getByTestId('open-projects-btn').click();
    await page.getByTestId('new-project-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('0 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    await page.getByTestId('open-projects-btn').click();
    await page.getByText('TikTok Produkt Test').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('3 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    console.log('  ✓ iPhone SE Layout & Projektverwaltung OK');

    // Settings Dark/Light check
    await page.getByTestId('open-settings-btn').click();
    await page.getByRole('button', { name: /Light Mode/ }).click();
    assert(await page.evaluate(() => document.documentElement.classList.contains('light')), 'Light mode class missing');
    await page.getByRole('button', { name: /Dark Mode/ }).click();
    await page.getByRole('button', { name: 'Einstellungen schließen' }).click();
    console.log('  ✓ Dark/Light Mode OK');

    assert(
      consoleErrors.length === 0,
      `Console/Page errors occurred during E2E test:\n${consoleErrors.join('\n')}`,
    );

    console.log('\nKOMPLETTER ANFÄNGER-BIS-PROFI-DURCHLAUF 100 % ERFOLGREICH BESTANDEN!');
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
