import { detectBestRecordMimeType, getAudioContextConstructor } from './capabilities';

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

  private boundVisibilityHandler: () => void;

  constructor(callbacks?: RecorderCallbacks) {
    if (callbacks) this.callbacks = callbacks;
    this.boundVisibilityHandler = () => {
      if (document.visibilityState === 'hidden' && this.isRecordingFlag) {
        void this.handleInterruption('App wechselte in den Hintergrund – Aufnahme wurde automatisch gesichert.');
      }
    };
  }

  public setCallbacks(callbacks: RecorderCallbacks): void {
    this.callbacks = callbacks;
  }

  public get isRecording(): boolean {
    return this.isRecordingFlag;
  }

  private isStreamAlive(): boolean {
    if (!this.stream) return false;
    const tracks = this.stream.getAudioTracks();
    return tracks.length > 0 && tracks.every((t) => t.readyState === 'live');
  }

  private async ensureStream(noiseSuppression: boolean): Promise<MediaStream> {
    if (this.isStreamAlive() && this.streamNoiseSuppression === noiseSuppression) {
      return this.stream!;
    }

    this.releaseStream();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Dein Browser unterstützt keine Mikrofonaufnahme (getUserMedia fehlt).');
    }

    try {
      // CRITICAL FOR iPHONE SAFARI (Apple Voice Memos quality!):
      // echoCancellation: true & autoGainControl: true force iOS into muffled telephony/VoiceChat mode!
      // Disabling them when Rauschfilter is off captures full-bandwidth 48kHz studio microphone audio.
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
      // Fallback to simpler constraints if sampleRate/sampleSize fail on older iOS devices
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
    } catch {
      // ignore
    }

    this.sourceNode = this.audioContext.createMediaStreamSource(stream);
    this.analyser = this.audioContext.createAnalyser();
    // Higher resolution FFT + fast smooth response for silky 60/120fps Apple Voice Memos waveform
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.25;
    this.sourceNode.connect(this.analyser);
  }

  public async start(options?: { noiseSuppression?: boolean }): Promise<void> {
    if (this.isRecordingFlag) return;

    const noiseSuppression = Boolean(options?.noiseSuppression);
    const stream = await this.ensureStream(noiseSuppression);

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

    this.mediaRecorder = recorder;
    this.activeMimeType = recorder.mimeType || mimeType || 'audio/webm';
    this.chunks = [];
    this.livePeaks = [];
    this.interruptionHandled = false;
    this.startTimeMs = performance.now();
    this.lastPeakPushMs = this.startTimeMs;
    this.isRecordingFlag = true;

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    recorder.onstop = () => {
      this.stopMeterLoop();
      this.isRecordingFlag = false;
      const elapsed = Math.max(0.05, (performance.now() - this.startTimeMs) / 1000);
      const finalMime = recorder.mimeType || this.activeMimeType || 'audio/webm';
      const blob = new Blob(this.chunks, { type: finalMime });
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
      const reject = this.stopPromiseRejecter;
      this.stopPromiseResolver = null;
      this.stopPromiseRejecter = null;
      reject?.(new Error('Aufnahmefehler im Browser. Bitte erneut versuchen.'));
    };

    document.addEventListener('visibilitychange', this.boundVisibilityHandler);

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
    document.removeEventListener('visibilitychange', this.boundVisibilityHandler);

    if (!this.mediaRecorder || !this.isRecordingFlag) {
      throw new Error('Keine aktive Aufnahme.');
    }

    const recorder = this.mediaRecorder;
    return new Promise<RecordingResult>((resolve, reject) => {
      this.stopPromiseResolver = resolve;
      this.stopPromiseRejecter = reject;

      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          this.stopMeterLoop();
          this.isRecordingFlag = false;
          const elapsed = Math.max(0.05, (performance.now() - this.startTimeMs) / 1000);
          const blob = new Blob(this.chunks, { type: this.activeMimeType || 'audio/webm' });
          resolve({
            blob,
            mimeType: this.activeMimeType || 'audio/webm',
            approxDuration: elapsed,
            livePeaks: this.livePeaks.length > 0 ? [...this.livePeaks] : [0.15],
          });
        }
      } catch (err) {
        this.isRecordingFlag = false;
        this.stopMeterLoop();
        reject(err instanceof Error ? err : new Error('Aufnahme konnte nicht gestoppt werden.'));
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
    const data = this.analyser ? new Float32Array(this.analyser.fftSize) : null;
    const byteData = this.analyser ? new Uint8Array(this.analyser.fftSize) : null;
    let smoothedLevel = 0.06;

    const tick = () => {
      if (!this.isRecordingFlag) return;
      const now = performance.now();
      const elapsed = Math.max(0, (now - this.startTimeMs) / 1000);

      let rawLevel = 0.04;
      if (this.analyser) {
        // Prefer Float32 time-domain RMS+Peak for crisp, studio-accurate dynamic range
        if (data && typeof this.analyser.getFloatTimeDomainData === 'function') {
          this.analyser.getFloatTimeDomainData(data);
          let sumSq = 0;
          let peak = 0;
          for (let i = 0; i < data.length; i++) {
            const v = Math.abs(data[i]);
            sumSq += v * v;
            if (v > peak) peak = v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const combined = rms * 2.4 + peak * 0.55;
          rawLevel = Math.min(1, Math.pow(combined, 0.72));
        } else if (byteData) {
          this.analyser.getByteTimeDomainData(byteData);
          let peak = 0;
          for (let i = 0; i < byteData.length; i++) {
            const normalized = Math.abs(byteData[i] - 128) / 128;
            if (normalized > peak) peak = normalized;
          }
          rawLevel = Math.min(1, Math.pow(peak * 1.4, 0.78));
        }
      }

      // Fast attack, smooth natural decay -> buttery fluid motion without jitter
      smoothedLevel =
        rawLevel > smoothedLevel
          ? smoothedLevel * 0.35 + rawLevel * 0.65
          : smoothedLevel * 0.78 + rawLevel * 0.22;

      if (now - this.lastPeakPushMs >= 50) {
        this.livePeaks.push(Math.max(0.06, smoothedLevel));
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

  public releaseStream(): void {
    this.stopMeterLoop();
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    this.sourceNode = null;
    this.analyser = null;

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
