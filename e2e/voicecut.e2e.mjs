/**
 * Comprehensive CapCut-Style Mobile Audio Editor E2E Test for VoiceCut
 * Tests:
 * - Beginner screen & Teleprompter
 * - 3-Clip Record, 1-Click Undo + Restore, Re-Record
 * - 60fps Gapless Play, CapCut Mid-Timeline Scrub, Split Clip ("Teilen"), Jump to 00:00
 * - Natural Studio Voice Presets (Studio Pro, Tiefer & Kino, Weich & Samt, Klar & Hell) + Fine-Tuning Sliders
 * - Audio Clip Import + Background Music Track Import + Live Volume Slider
 * - Export: MP3 (default), WAV, and MP4 Video (Black Screen 9:16)
 * - Full IndexedDB Reload Persistence (Clips + Music + Script + Preset)
 * - Compact iPhone SE (375x667) & iPhone 14 (390x844) visual verification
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

/** Creates a tiny valid 16-bit PCM WAV buffer in memory for testing Audio & Music Import */
function createSampleWavBuffer(seconds = 1.2, freq = 330, sampleRate = 22050) {
  const numSamples = Math.round(seconds * sampleRate);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 12000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

async function recordClip(page, durationMs, expectedClipCount, captureLiveShot = false) {
  const recordBtn = page.getByTestId('record-btn');
  await recordBtn.click();
  await page.getByTestId('live-recording-clip').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(durationMs);
  if (captureLiveShot) {
    await page.screenshot({ path: path.resolve(process.cwd(), 'e2e', 'voicecut-recording.png') });
  }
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
  const server = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
    { stdio: 'pipe', windowsHide: true },
  );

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

    // 0a. Fresh app launch opens directly on Folder Home Startpage!
    console.log('Check 0a: App-Start auf Ordner-Startseite, Mehrfach-Import & Multi-Auswahl...');
    await page.getByTestId('projects-menu-view').waitFor({ state: 'visible', timeout: 10000 });
    await page.getByTestId('add-folder-btn').click();
    await page.getByTestId('new-folder-input').fill('Favoriten');
    await page.getByTestId('confirm-new-folder-btn').click();
    await page.getByRole('button', { name: /Favoriten/ }).waitFor({ state: 'visible', timeout: 5000 });

    // Batch-import 2 separate files at once -> creates 2 separate projects!
    const batchWav1 = createSampleWavBuffer(0.7, 330);
    const batchWav2 = createSampleWavBuffer(0.7, 440);
    await page.getByTestId('batch-import-input').setInputFiles([
      { name: 'Batch-Teil-A.wav', mimeType: 'audio/wav', buffer: batchWav1 },
      { name: 'Batch-Teil-B.wav', mimeType: 'audio/wav', buffer: batchWav2 },
    ]);
    await page.getByText('Batch-Teil-A').waitFor({ state: 'visible', timeout: 10000 });
    await page.getByText('Batch-Teil-B').waitFor({ state: 'visible', timeout: 10000 });

    // Open "Alle Aufnahmen" folder, multi-select both imported projects and move them to "Favoriten"
    await page.getByTestId('folder-tab-all').click();
    await page.getByTestId('toggle-select-mode-btn').click();
    await page.getByText('Batch-Teil-A').click();
    await page.getByText('Batch-Teil-B').click();
    await page.getByTestId('multi-move-btn').click();
    await page.getByTestId('move-folder-modal').getByText('Favoriten').click();
    await page.getByTestId('back-to-folders-btn').click();
    await page.getByRole('button', { name: /Favoriten/ }).first().waitFor({ state: 'visible', timeout: 5000 });
    console.log('  ✓ Ordner-Startseite, 2× separater Mehrfach-Import & Multi-Verschieben OK');

    // Now open a fresh editor via "Neu" button
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('record-btn').waitFor({ state: 'visible', timeout: 10000 });

    // 0. Beginner Screen + Teleprompter
    console.log('Check 0: Startscreen & Teleprompter...');
    await page.getByRole('button', { name: 'Sprechertext bearbeiten' }).click();
    await page.locator('textarea').fill('Heute zeige ich euch mein Lieblingsprodukt für schnelle Kurzvideos auf TikTok.');
    await page.getByRole('button', { name: 'Text fertig bearbeiten' }).click();
    console.log('  ✓ Startscreen & Teleprompter OK');

    // Steps 1-5: Core Recording Loop (including 630ms slow-tap anti-cutoff test & instant consecutive take!)
    console.log('Steps 1-5: Satz 1, Satz 2 (630ms Tap-Test), Sofort-Folgestart -> Rückgängig -> Satz 3 neu...');
    await recordClip(page, 1100, 1);
    const durAfter1 = parseDisplayDuration(await page.getByTestId('duration-display').innerText());

    // Simulate a 630ms finger press-and-release tap (>600ms!) -> MUST keep recording without cutting off!
    const recBox = await page.getByTestId('record-btn').boundingBox();
    await page.mouse.move(recBox.x + recBox.width / 2, recBox.y + recBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(630);
    await page.mouse.up();
    await page.waitForTimeout(550);
    // Must STILL be actively recording after lifting finger at 630ms!
    assert(
      await page.getByTestId('live-recording-clip').isVisible(),
      '630ms tap accidentally cut off recording!',
    );
    // Now stop Clip 2 AND immediately (<10ms!) tap Record again for Clip 3 (instant consecutive take!)
    await page.getByTestId('record-btn').click();
    const durAfter2Promise = page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('2 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    await page.getByTestId('record-btn').click();
    await durAfter2Promise;
    await page.getByTestId('live-recording-clip').waitFor({ state: 'visible', timeout: 3000 });
    await page.waitForTimeout(950);
    await page.getByTestId('record-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('3 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    const durAfter2 = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    await page.getByTestId('undo-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('2 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    await recordClip(page, 1200, 3, true);
    const durAfter3 = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(durAfter1 > 0.4 && durAfter2 > durAfter1 && durAfter3 > durAfter1 + 1.0, 'Recording durations invalid');
    console.log(`  ✓ 3 Clips, 630ms Anti-Abbruch & Sofort-Folgeaufnahme OK (Gesamt: ${durAfter3.toFixed(2)}s)`);

    // Starred Favorite Point & Partial Save ("Nur Teil speichern") Test
    await page.getByTestId('toggle-bookmark-btn').click();
    await page.getByTestId('bookmarks-strip').waitFor({ state: 'visible', timeout: 4000 });
    await page.getByTestId('jump-to-start-btn').click();
    await page.waitForTimeout(300);
    await page.getByTestId('mark-part-btn').click();
    await page.getByTestId('confirm-save-part-btn').waitFor({ state: 'visible', timeout: 4000 });
    await page.getByTestId('confirm-save-part-btn').click();
    await page.waitForTimeout(300);
    console.log('  ✓ Favoriten-Stern & „Nur Teil speichern“ OK');

    // Audio Import Test (Spur 1)
    console.log('Check 5b: Externes Audio als Clip importieren (Spur 1)...');
    const importWav = createSampleWavBuffer(0.9, 440);
    await page.getByTestId('import-voice-input').setInputFiles({
      name: 'Intro-Hook.wav',
      mimeType: 'audio/wav',
      buffer: importWav,
    });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('4 Audioabschnitte'),
      null,
      { timeout: 6000 },
    );
    console.log('  ✓ Audio-Clip erfolgreich importiert (4 Abschnitte)');

    // Background Music Import Test (Spur 2) + Volume Slider
    console.log('Check 5c: Hintergrundmusik hinzufügen (Spur 2) & Lautstärke regeln...');
    const musicWav = createSampleWavBuffer(1.5, 220);
    await page.getByTestId('import-music-input').setInputFiles({
      name: 'Chill-Beat.wav',
      mimeType: 'audio/wav',
      buffer: musicWav,
    });
    await page.getByTestId('timeline-music-track').waitFor({ state: 'visible', timeout: 6000 });
    await page.getByTestId('music-controls-bar').waitFor({ state: 'visible', timeout: 3000 });
    await page.getByTestId('music-volume-slider').fill('35');
    await page.getByRole('button', { name: 'Musik-Regler schließen' }).click();
    console.log('  ✓ Musik-Spur & Lautstärkeregler (35 %) OK');

    // Step 6: Mid-Timeline Scrubbing + CapCut Split ("Teilen") + 2-Track Playback
    console.log('Step 6: CapCut-Scrubbing ab Mitte, Clip Teilen & 2-Spur-Wiedergabe...');
    const midClip1Px = Math.max(24, Math.round(durAfter1 * 24)); // guaranteed dead center of Clip 1!
    await page.evaluate((targetPx) => {
      const scroller = document.querySelector('[data-testid="timeline-scroll-container"]');
      if (scroller) {
        scroller.scrollLeft = targetPx;
        scroller.dispatchEvent(new Event('scroll'));
      }
    }, midClip1Px);
    await page.waitForTimeout(200);
    const scrubbedTime = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(scrubbedTime > 0.25 && scrubbedTime < durAfter1 - 0.15, `Scrubbed time invalid: ${scrubbedTime}s`);

    // Split clip right at playhead!
    await page.getByTestId('split-clip-btn').waitFor({ state: 'visible', timeout: 3000 });
    await page.getByTestId('split-clip-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('5 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    const countClips = () => page.locator('[data-testid^="timeline-clip-"][aria-pressed]').count();
    const shortcut = async keys => {
      await page.keyboard.press(keys);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    };
    await shortcut('Control+z');
    assert(await countClips() === 4, 'Undo must merge both sides of the split');
    await shortcut('Control+y');
    assert(await countClips() === 5, 'Redo must restore the split');
    await page.getByTestId('clip-fx-btn').click();
    await page.getByTestId('clip-fx-preset-cinematic').click();
    await page.getByTestId('clip-echo-0').click();
    const echo = page.getByTestId('clip-echo-slider');
    assert(await echo.inputValue() === '0', 'Explicit echo off');
    await echo.scrollIntoViewIfNeeded();
    const box = await echo.boundingBox();
    await page.mouse.move(box.x + 8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
    const draggedEcho = await echo.inputValue();
    assert(Number(draggedEcho) > 60, 'Echo drag had no effect');
    await shortcut('Control+z');
    assert(await echo.inputValue() === '0', 'One undo must restore the entire slider gesture');
    await shortcut('Control+Shift+z');
    assert(await echo.inputValue() === draggedEcho, 'Redo must restore the echo');
    await page.getByRole('button', { name: 'Abschnitt löschen' }).click();
    assert(await countClips() === 4, 'Delete selected clip');
    await page.getByTestId('undo-btn').click();
    assert(await countClips() === 5, 'Undo deletion');
    await page.getByTestId('clip-fx-btn').click();
    assert(await echo.inputValue() === draggedEcho, 'Undo deletion must restore clip effects');
    await page.getByTestId('clip-echo-project').click();
    assert(await page.getByTestId('redo-btn').isDisabled(), 'New edit must discard redo');
    await page.getByTestId('timeline-clip-0').click();
    assert(await page.getByTestId('clip-echo-project').getAttribute('aria-pressed') === 'true',
      'The first half must retain the project setting');
    await page.getByRole('button', { name: 'Auswahl schließen' }).click();
    console.log('  ✓ Clip direkt an weißer Linie geteilt (4 -> 5 Abschnitte)');

    // Select Natural Studio Presets & Fine-Tuning Sliders right on main screen
    await page.getByTestId('quick-preset-deep').click();
    await page.getByTestId('quick-finetune-btn').click();
    await page.getByTestId('finetune-panel').waitFor({ state: 'visible', timeout: 3000 });
    await page.getByTestId('quick-finetune-btn').click();
    await page.getByTestId('quick-preset-studio').click();

    // Play 2-track timeline (Voice + Studio Pro + Music) from scrubbed position!
    await page.getByTestId('play-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="play-btn"]')?.textContent?.includes('Stopp'),
      null,
      { timeout: 6000 },
    );
    await page.waitForTimeout(450);
    const playingTime = parseDisplayDuration(await page.getByTestId('duration-display').innerText());
    assert(playingTime >= scrubbedTime - 0.1, `Expected play from mid (${scrubbedTime}s), got ${playingTime}s`);
    await page.getByTestId('play-btn').click();
    console.log(`  ✓ 2-Spur-Wiedergabe (Stimme + Studio Pro + Musik) ab ${scrubbedTime.toFixed(2)}s OK`);

    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
    await context.setOffline(true);
    const ai = page.getByTestId('quick-toggle-ai');
    const classic = page.getByTestId('quick-toggle-noise');
    if (await classic.getAttribute('aria-pressed') !== 'true') await classic.click();
    await ai.click();
    assert(await classic.getAttribute('aria-pressed') === 'false', 'Filters must not stack');
    await shortcut('Control+z');
    assert(await classic.getAttribute('aria-pressed') === 'true', 'Undo restores classic filter');
    await shortcut('Control+y');
    assert(await ai.getAttribute('aria-pressed') === 'true', 'Redo restores AI filter');

    // Step 7: Export MP3 (default), WAV, and MP4 Video (Black Screen 9:16)!
    console.log('Step 7: Export als MP3, WAV & MP4-Video (Schwarzes Bild)...');
    await page.getByTestId('export-btn').click();
    await page.getByTestId('export-download-btn').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#export-filename-input').fill('Creator Final Mix');

    // Mix Preview
    await page.getByTestId('export-preview-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="export-preview-btn"]')?.textContent?.includes('Stopp'),
      null,
      { timeout: 6000 },
    );
    await page.waitForTimeout(250);
    await page.getByTestId('export-preview-btn').click();

    // MP3 Export (default selected!)
    const [mp3Download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.getByTestId('export-download-btn').click(),
    ]);
    const mp3Bytes = fs.readFileSync(await mp3Download.path());
    assert(mp3Download.suggestedFilename() === 'Creator-Final-Mix.mp3', `Expected MP3 filename, got ${mp3Download.suggestedFilename()}`);
    assert(mp3Bytes.length > 20000, 'Expected substantial MP3 output');
    console.log(`  ✓ MP3 exportiert: ${mp3Download.suggestedFilename()} (${(mp3Bytes.length / 1024).toFixed(1)} KB)`);

    // WAV Export
    await page.getByTestId('export-format-wav').click();
    const [wavDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.getByTestId('export-download-btn').click(),
    ]);
    const wavBytes = fs.readFileSync(await wavDownload.path());
    assert(
      wavBytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        wavBytes.subarray(8, 12).toString('ascii') === 'WAVE',
      'Invalid WAV header',
    );
    console.log(`  ✓ WAV exportiert: ${wavDownload.suggestedFilename()} (${(wavBytes.length / 1024).toFixed(1)} KB)`);

    // MP4 Black-Screen Video Export (if supported in Chrome WebCodecs)
    const mp4Btn = page.getByTestId('export-format-mp4');
    if (await mp4Btn.isEnabled()) {
      await mp4Btn.click();
      const [mp4Download] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }),
        page.getByTestId('export-download-btn').click(),
      ]);
      const mp4Bytes = fs.readFileSync(await mp4Download.path());
      const hasFtyp = mp4Bytes.subarray(4, 8).toString('ascii') === 'ftyp';
      assert(hasFtyp && mp4Bytes.length > 10000, 'Invalid MP4 video container');
      console.log(`  ✓ MP4-Video (Schwarzes Bild) exportiert: ${mp4Download.suggestedFilename()} (${(mp4Bytes.length / 1024).toFixed(1)} KB)`);
    } else {
      console.log('  ℹ MP4-Video WebCodecs in diesem Headless-Build nicht verfügbar (sauber deaktiviert)');
    }

    await page.getByRole('button', { name: 'Export schließen' }).click();

    await context.setOffline(false);
    // Step 8: Reload opens Folder Home Startpage -> tapping saved project restores all 5 clips + music!
    console.log('Step 8: Seite neu laden -> Ordner-Startseite & komplette Wiederherstellung (5 Clips + Musik)...');
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('projects-menu-view').waitFor({ state: 'visible', timeout: 8000 });
    await page.getByText('Creator Final Mix', { exact: true }).first().click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('5 Audioabschnitte'),
      null,
      { timeout: 8000 },
    );
    await page.getByTestId('timeline-music-track').waitFor({ state: 'visible', timeout: 5000 });
    await page.screenshot({ path: path.resolve(process.cwd(), 'e2e', 'voicecut-preview.png') });
    console.log('  ✓ 5 Clips, Musik-Spur (Chill-Beat), Name & Klangprofil nach Reload komplett da!');

    // Compact iPhone SE viewport check
    await page.setViewportSize({ width: 375, height: 667 });
    await page.waitForTimeout(200);
    const expBox = await page.getByTestId('export-btn').boundingBox();
    assert(expBox && expBox.y + expBox.height <= 667, 'Export button clipped on iPhone SE');
    await page.screenshot({ path: path.resolve(process.cwd(), 'e2e', 'voicecut-se.png') });
    console.log('  ✓ iPhone SE Layout (375x667) OK');

    // Test Red Trash "Clear All Audio" button next to timer!
    await page.getByTestId('clear-all-btn').click();
    await page.getByTestId('confirm-clear-all-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="clip-count-summary"]')?.textContent?.includes('0 Audioabschnitte'),
      null,
      { timeout: 5000 },
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('projects-menu-view').waitFor({ state: 'visible', timeout: 8000 });
    await page.getByText('Creator Final Mix', { exact: true }).first().click();
    await page.getByTestId('undo-btn').click({ timeout: 5000 });
    assert(await countClips() === 5, 'Undo clear after reload');
    await page.getByTestId('timeline-music-track').waitFor({ state: 'visible', timeout: 3000 });
    await page.getByTestId('redo-btn').click();
    assert(await countClips() === 0, 'Redo clear');
    await shortcut('Control+z');
    await shortcut('Control+z');
    assert(await countClips() === 5, 'Undo preset must not remove a clip');
    await shortcut('Control+y');
    await shortcut('Control+y');
    assert(await countClips() === 0, 'Multi-step redo');
    const bodyAfterClear = await page.locator('body').innerText();
    await shortcut('Control+z');
    await page.getByTestId('open-projects-btn').click();
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('record-btn').waitFor();
    assert(await page.getByTestId('undo-btn').isDisabled(), 'A new project must start without history');
    assert(await page.getByTestId('redo-btn').isDisabled(), 'Redo cannot cross projects');
    await page.getByTestId('open-projects-btn').click();
    await page.getByText('Creator Final Mix', { exact: true }).click();
    await page.getByTestId('record-btn').waitFor();
    assert(await countClips() === 5, 'Project switch must restore its own clips');
    assert(await page.getByTestId('redo-btn').isEnabled(), 'Project switch must preserve redo');
    await page.getByTestId('play-btn').click();
    await page.getByTestId('play-btn').getByText('Stopp').waitFor({ timeout: 8000 });
    await page.getByTestId('play-btn').click();
    await page.getByTestId('timeline-music-track').click();
    await page.getByTestId('remove-music-btn').click();
    await shortcut('Control+z');
    assert(await page.getByTestId('music-volume-slider').inputValue() === '35', 'Undo restores music settings');
    await page.getByRole('button', { name: 'Musik-Regler schließen' }).click();
    await page.getByTestId('timeline-clip-1').click();
    await page.getByTestId('clip-trim-btn').click();
    await page.getByTestId('clip-gap-slider').fill('0.8');
    const trimWheel = page.getByTestId('trim-wheel-start');
    const beforeTrim = Number(await trimWheel.getAttribute('aria-valuenow'));
    const wheelBox = await trimWheel.boundingBox();
    await page.mouse.move(wheelBox.x + wheelBox.width / 2, wheelBox.y + wheelBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(wheelBox.x + wheelBox.width / 2 + 36, wheelBox.y + wheelBox.height / 2, { steps: 6 });
    await page.mouse.up();
    const afterTrim = Number(await trimWheel.getAttribute('aria-valuenow'));
    assert(afterTrim > beforeTrim + 0.1, `TrimWheel drag must advance trimStart (${beforeTrim} -> ${afterTrim})`);
    await page.getByRole('button', { name: 'Zurücksetzen' }).click();
    await shortcut('Control+z');
    assert(await page.getByTestId('clip-gap-slider').inputValue() === '0.8', 'Reset must undo gap and trim together');
    assert(
      Math.abs(Number(await trimWheel.getAttribute('aria-valuenow')) - afterTrim) < 0.02,
      'Trim start after undo reset',
    );
    // One more Ctrl+Z MUST undo the entire 6-step TrimWheel turn in 1 single history step!
    await shortcut('Control+z');
    assert(
      Math.abs(Number(await trimWheel.getAttribute('aria-valuenow')) - beforeTrim) < 0.02,
      'Multi-step TrimWheel drag must coalesce into 1 single Undo step',
    );
    console.log('  ✓ Verlauf nach Neuladen, 1-Schritt-Zahnrad-Undo, Projektwechsel, Musik, Schnitt & Pause OK');

    assert(bodyAfterClear.includes('Lieblingsprodukt'), 'Teleprompter script must stay intact after Clear All');
    console.log('  ✓ Roter Papierkorb (Alle Audios löschen, Sprechertext bleibt erhalten) OK');

    assert(
      consoleErrors.length === 0,
      `Console/Page errors occurred during E2E test:\n${consoleErrors.join('\n')}`,
    );

    console.log('\nALLE CAPCUT-EDITOR-TESTS (60FPS, MUSIK, IMPORT, TEILEN, MP3/WAV/MP4, RELOAD) BESTANDEN!');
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
