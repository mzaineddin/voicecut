import { detectBestRecordMimeType, getAudioContextConstructor } from './capabilities';
import { setIOSAudioSession } from '../utils/device';

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  approxDuration: number;
  livePeaks: number[];
}

export interface RecorderCallbacks {
  onLiveUpdate?: (state: { elapsed: number; level: number; peaks: number[] }) => void;
  onInterrupted?: (result: RecordingResult | null, reason: string) => void;
}

export function translateMicError(err: unknown): string {
  if (typeof window !== 'undefined' && !window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    return 'Mikrofonzugriff benötigt eine sichere HTTPS-Verbindung. Bitte öffne VoiceCut über HTTPS (z. B. GitHub Pages).';
  }
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'Mikrofonzugriff wurde abgelehnt. Bitte erlaube das Mikrofon in den Safari-/Website-Einstellungen (aA-Symbol in der Adressleiste → Website-Einstellungen → Mikrofon).';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'Kein Mikrofon gefunden. Bitte prüfe, ob ein Mikrofon angeschlossen oder verfügbar ist.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'Das Mikrofon wird gerade von einer anderen App verwendet. Bitte schließe andere Audio-Apps und versuche es erneut.';
      case 'OverconstrainedError':
        return 'Die angeforderten Mikrofoneinstellungen werden von diesem Gerät nicht unterstützt.';
      case 'AbortError':
        return 'Die Mikrofonaufnahme wurde unterbrochen. Bitte versuche es erneut.';
    }
  }
  if (err instanceof Error && err.message) {
    return `Mikrofonfehler: ${err.message}`;
  }
  return 'Mikrofon konnte nicht gestartet werden. Bitte überprüfe die Berechtigungen.';
}

export class VoiceRecorder {
  private stream: MediaStream | null = null;
  private streamNoiseSuppression = false;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private silentGainNode: GainNode | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private isRecordingFlag = false;
  private startTimeMs = 0;
  private livePeaks: number[] = [];
  private rafId: number | null = null;
  private lastPeakPushMs = 0;
  private activeMimeType = '';
  private callbacks: RecorderCallbacks = {};
  private stopPromiseResolver: ((res: RecordingResult) => void) | null = null;
  private stopPromiseRejecter: ((err: Error) => void) | null = null;
  private interruptionHandled = false;
  private idleReleaseTimer: number | null = null;

  private boundVisibilityHandler: () => void;

  constructor(callbacks?: RecorderCallbacks) {
    if (callbacks) this.callbacks = callbacks;
    this.boundVisibilityHandler = () => {
      if (document.visibilityState === 'hidden') {
        if (this.isRecordingFlag) {
          void this.handleInterruption('App wechselte in den Hintergrund – Aufnahme wurde automatisch gesichert.');
        } else if (this.stream) {
          // Immediately release any idle warm mic stream when backgrounding/locking screen
          this.releaseStream(true);
        }
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibilityHandler);
    }
  }

  public setCallbacks(callbacks: RecorderCallbacks): void {
    this.callbacks = callbacks;
  }

  public get isRecording(): boolean {
    return this.isRecordingFlag;
  }

  public get hasWarmStream(): boolean {
    return this.isStreamAlive();
  }

  private isStreamAlive(): boolean {
    if (!this.stream) return false;
    const tracks = this.stream.getAudioTracks();
    return tracks.length > 0 && tracks.every((t) => t.readyState === 'live');
  }

  private async ensureStream(noiseSuppression: boolean): Promise<MediaStream> {
    if (this.isStreamAlive() && this.streamNoiseSuppression === noiseSuppression) {
      setIOSAudioSession('auto');
      return this.stream!;
    }

    this.releaseStream(false);
    // Guarantee iOS audioSession is strictly 'auto' right before getUserMedia()!
    setIOSAudioSession('auto');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Dein Browser unterstützt keine Mikrofonaufnahme (getUserMedia fehlt).');
    }

    try {
      // Disable ALL WebRTC voice-call DSP (echoCancellation & autoGainControl) so iOS does NOT
      // force AVAudioSessionModeVoiceChat (muffled phone-call/Anruf earpiece mode)!
      // Clean transparent linear preamp lift during decoding/playback ensures full Apple Voice Memos volume.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: { ideal: 48000 },
          sampleSize: { ideal: 16 },
          channelCount: { ideal: 1 },
          echoCancellation: false,
          autoGainControl: false,
          noiseSuppression,
        },
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'OverconstrainedError') {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            autoGainControl: false,
            noiseSuppression,
          },
        });
      } else {
        throw err;
      }
    }

    this.streamNoiseSuppression = noiseSuppression;

    // Listen for OS/phone-call audio track interruptions
    for (const track of this.stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (this.isRecordingFlag) {
          void this.handleInterruption('Audioaufnahme wurde vom System unterbrochen und gespeichert.');
        }
      });
    }

    await this.setupAnalyser(this.stream);
    return this.stream;
  }

  private async setupAnalyser(stream: MediaStream): Promise<void> {
    const Ctx = getAudioContextConstructor();
    if (!Ctx) return;

    if (!this.audioContext || this.audioContext.state === 'closed') {
      this.audioContext = new Ctx();
      this.audioContext.addEventListener('statechange', () => {
        const state = this.audioContext?.state as string | undefined;
        if (state === 'interrupted' && this.isRecordingFlag) {
          void this.handleInterruption('Audio-Unterbrechung erkannt – Aufnahme wurde gesichert.');
        }
      });
    }

    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    try {
      this.sourceNode?.disconnect();
      this.analyser?.disconnect();
      this.silentGainNode?.disconnect();
    } catch {
      // ignore
    }

    this.sourceNode = this.audioContext.createMediaStreamSource(stream);
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.25;

    // CRITICAL FOR iOS SAFARI WEBKIT:
    // Connecting AnalyserNode -> muted GainNode(0) -> destination ensures WebKit's audio render thread
    // actively pulls live mic samples into AnalyserNode (otherwise getFloatTimeDomainData returns all 0s!).
    this.silentGainNode = this.audioContext.createGain();
    this.silentGainNode.gain.value = 0;

    this.sourceNode.connect(this.analyser);
    this.analyser.connect(this.silentGainNode);
    this.silentGainNode.connect(this.audioContext.destination);
  }

  public async start(options?: { noiseSuppression?: boolean }): Promise<void> {
    if (this.isRecordingFlag) return;

    if (this.idleReleaseTimer !== null) {
      window.clearTimeout(this.idleReleaseTimer);
      this.idleReleaseTimer = null;
    }

    // Reset iOS audioSession from 'playback' back to 'auto' before getUserMedia()
    setIOSAudioSession('auto');
    const noiseSuppression = Boolean(options?.noiseSuppression);
    // Zero-await fast path when mic is already warm & running -> < 2ms instant start!
    const stream =
      this.isStreamAlive() && this.streamNoiseSuppression === noiseSuppression
        ? this.stream!
        : await this.ensureStream(noiseSuppression);

    if (this.audioContext && this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    if (typeof MediaRecorder === 'undefined') {
      throw new Error('MediaRecorder wird von diesem Browser nicht unterstützt.');
    }

    const mimeType = detectBestRecordMimeType();
    let recorder: MediaRecorder;
    try {
      // Request studio 256 kbps bitrate for crisp, lossless-grade iPhone Voice Memos fidelity
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 256000 })
        : new MediaRecorder(stream, { audioBitsPerSecond: 256000 });
    } catch {
      try {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }
    }

    const sessionChunks: Blob[] = [];
    this.mediaRecorder = recorder;
    this.activeMimeType = recorder.mimeType || mimeType || 'audio/webm';
    this.chunks = sessionChunks;
    this.livePeaks = [];
    this.interruptionHandled = false;
    this.startTimeMs = performance.now();
    this.lastPeakPushMs = this.startTimeMs;
    this.isRecordingFlag = true;

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        sessionChunks.push(ev.data);
      }
    };

    recorder.onstop = () => {
      this.stopMeterLoop();
      this.isRecordingFlag = false;
      // Keep mic stream warm for 90s between consecutive sentences -> < 2ms instant next-clip start!
      // Stream is automatically released immediately when user taps Play/Export, locks screen, or idles 90s.
      if (this.idleReleaseTimer !== null) window.clearTimeout(this.idleReleaseTimer);
      this.idleReleaseTimer = window.setTimeout(() => {
        if (!this.isRecordingFlag) {
          this.releaseStream(true);
        }
      }, 90000);

      const elapsed = Math.max(0.05, (performance.now() - this.startTimeMs) / 1000);
      const finalMime = recorder.mimeType || this.activeMimeType || 'audio/webm';
      const blob = new Blob(sessionChunks, { type: finalMime });
      const result: RecordingResult = {
        blob,
        mimeType: finalMime,
        approxDuration: elapsed,
        livePeaks: this.livePeaks.length > 0 ? [...this.livePeaks] : [0.15, 0.25, 0.15],
      };

      const resolve = this.stopPromiseResolver;
      this.stopPromiseResolver = null;
      this.stopPromiseRejecter = null;
      resolve?.(result);
    };

    recorder.onerror = () => {
      this.stopMeterLoop();
      this.isRecordingFlag = false;
      this.releaseStream();
      const reject = this.stopPromiseRejecter;
      this.stopPromiseResolver = null;
      this.stopPromiseRejecter = null;
      reject?.(new Error('Aufnahmefehler im Browser. Bitte erneut versuchen.'));
    };

    // On iOS Safari (audio/mp4), start() without timeslice produces one single clean MP4 container
    // that always decodes reliably via decodeAudioData. For WebM/Ogg, 250ms timeslice flushes steadily.
    const isMp4 = this.activeMimeType.toLowerCase().includes('mp4');
    try {
      if (isMp4) {
        recorder.start();
      } else {
        recorder.start(250);
      }
    } catch {
      recorder.start();
    }

    this.startMeterLoop();
  }

  public async stop(): Promise<RecordingResult> {
    if (!this.mediaRecorder || !this.isRecordingFlag) {
      throw new Error('Keine aktive Aufnahme.');
    }

    const recorder = this.mediaRecorder;
    return new Promise<RecordingResult>((resolve, reject) => {
      let settled = false;
      const fallbackTimer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        this.stopMeterLoop();
        this.isRecordingFlag = false;
        this.releaseStream();
        this.stopPromiseResolver = null;
        this.stopPromiseRejecter = null;
        const elapsed = Math.max(0.05, (performance.now() - this.startTimeMs) / 1000);
        const blob = new Blob(this.chunks, { type: this.activeMimeType || 'audio/webm' });
        resolve({
          blob,
          mimeType: this.activeMimeType || 'audio/webm',
          approxDuration: elapsed,
          livePeaks: this.livePeaks.length > 0 ? [...this.livePeaks] : [0.15],
        });
      }, 3500);

      this.stopPromiseResolver = (res) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(fallbackTimer);
        resolve(res);
      };
      this.stopPromiseRejecter = (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(fallbackTimer);
        reject(err);
      };

      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          this.stopMeterLoop();
          this.isRecordingFlag = false;
          this.releaseStream();
          const elapsed = Math.max(0.05, (performance.now() - this.startTimeMs) / 1000);
          const blob = new Blob(this.chunks, { type: this.activeMimeType || 'audio/webm' });
          this.stopPromiseResolver?.({
            blob,
            mimeType: this.activeMimeType || 'audio/webm',
            approxDuration: elapsed,
            livePeaks: this.livePeaks.length > 0 ? [...this.livePeaks] : [0.15],
          });
        }
      } catch (err) {
        this.isRecordingFlag = false;
        this.stopMeterLoop();
        this.releaseStream();
        this.stopPromiseRejecter?.(
          err instanceof Error ? err : new Error('Aufnahme konnte nicht gestoppt werden.'),
        );
      }
    });
  }

  private async handleInterruption(reason: string): Promise<void> {
    if (this.interruptionHandled || !this.isRecordingFlag) return;
    this.interruptionHandled = true;
    try {
      const result = await this.stop();
      this.releaseStream();
      this.callbacks.onInterrupted?.(result.blob.size > 0 ? result : null, reason);
    } catch {
      this.releaseStream();
      this.callbacks.onInterrupted?.(null, reason);
    }
  }

  private startMeterLoop(): void {
    this.stopMeterLoop();
    const floatData = this.analyser ? new Float32Array(this.analyser.fftSize) : null;
    const byteData = this.analyser ? new Uint8Array(this.analyser.fftSize) : null;
    const freqData = this.analyser ? new Uint8Array(this.analyser.frequencyBinCount) : null;
    let smoothedLevel = 0.08;

    const tick = () => {
      if (!this.isRecordingFlag) return;
      const now = performance.now();
      const elapsed = Math.max(0, (now - this.startTimeMs) / 1000);

      let rawLevel = 0.05;
      if (this.analyser) {
        let timeLevel = 0;
        if (floatData && typeof this.analyser.getFloatTimeDomainData === 'function') {
          this.analyser.getFloatTimeDomainData(floatData);
          let sumSq = 0;
          let peak = 0;
          for (let i = 0; i < floatData.length; i++) {
            const v = Math.abs(floatData[i]);
            sumSq += v * v;
            if (v > peak) peak = v;
          }
          const rms = Math.sqrt(sumSq / floatData.length);
          // Sensitive, natural speech response (normal voice fills 40-90% of waveform height!)
          timeLevel = Math.min(1, Math.pow(rms * 4.5 + peak * 0.9, 0.6));
        } else if (byteData) {
          this.analyser.getByteTimeDomainData(byteData);
          let peak = 0;
          for (let i = 0; i < byteData.length; i++) {
            const normalized = Math.abs(byteData[i] - 128) / 128;
            if (normalized > peak) peak = normalized;
          }
          timeLevel = Math.min(1, Math.pow(peak * 2.2, 0.65));
        }

        // Frequency-domain voice band (100 Hz - 4 kHz) fallback ensures rich visual energy on iOS Safari
        let freqLevel = 0;
        if (freqData) {
          this.analyser.getByteFrequencyData(freqData);
          let sum = 0;
          const endBin = Math.min(freqData.length, 48);
          for (let i = 1; i < endBin; i++) {
            sum += freqData[i];
          }
          const avg = sum / Math.max(1, endBin - 1) / 255;
          freqLevel = Math.min(1, Math.pow(avg * 2.1, 0.7));
        }

        rawLevel = Math.max(0.06, timeLevel, freqLevel);
      }

      // Fast attack, smooth liquid decay -> Apple Voice Memos buttery motion at 60/120fps
      smoothedLevel =
        rawLevel > smoothedLevel
          ? smoothedLevel * 0.28 + rawLevel * 0.72
          : smoothedLevel * 0.76 + rawLevel * 0.24;

      if (now - this.lastPeakPushMs >= 50) {
        this.livePeaks.push(Math.max(0.08, smoothedLevel));
        this.lastPeakPushMs = now;
      }

      this.callbacks.onLiveUpdate?.({
        elapsed,
        level: smoothedLevel,
        peaks: this.livePeaks,
      });

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private stopMeterLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public releaseStream(switchToPlayback = true): void {
    if (this.idleReleaseTimer !== null) {
      window.clearTimeout(this.idleReleaseTimer);
      this.idleReleaseTimer = null;
    }
    this.stopMeterLoop();
    try {
      this.sourceNode?.disconnect();
      this.analyser?.disconnect();
      this.silentGainNode?.disconnect();
    } catch {
      // ignore
    }
    this.sourceNode = null;
    this.analyser = null;
    this.silentGainNode = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }

    // Fully CLOSE recorder's AudioContext (not just suspend!) so iOS immediately exits
    // microphone/call hardware routing and restores 100% loud bottom-speaker media playback!
    if (this.audioContext) {
      const ctxToClose = this.audioContext;
      this.audioContext = null;
      if (ctxToClose.state !== 'closed') {
        void ctxToClose.close().catch(() => {});
      }
    }
    if (switchToPlayback) {
      setIOSAudioSession('playback');
    }
  }

  public dispose(): void {
    document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
    this.releaseStream();
    if (this.audioContext && this.audioContext.state !== 'closed') {
      void this.audioContext.close().catch(() => {});
    }
    this.audioContext = null;
  }
}
