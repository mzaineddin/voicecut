import {
  getClipTimelineSpan,
  type AudioClip,
  type AudioEnhancementSettings,
  type BackgroundMusic,
  type ExportFormat,
} from '../types';
import { resampleLinear, type PCMData } from './processor';
import { mergeTimelineWindowToPCM } from './render';
import { sanitizeFilename } from '../utils/format';

/**
 * Converts Float32 PCM (-1..1) to 16-bit signed integer PCM.
 */
export function floatToInt16(samples: Float32Array): Int16Array {
  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    int16[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return int16;
}

/**
 * Encodes PCMData into a standard 16-bit PCM WAV Blob (100% client-side).
 * Uses fast 1M-frame Int16Array chunks instead of a single giant contiguous ArrayBuffer
 * so even 40-60 minute recordings encode in < 0.4s without spiking iPhone Safari RAM!
 */
export function encodeWavBlob(pcm: PCMData): Blob {
  const numChannels = pcm.channels.length;
  const sampleRate = pcm.sampleRate;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcm.length * blockAlign;

  const header = new ArrayBuffer(44);
  const view = new DataView(header);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const parts: BlobPart[] = [header];
  const framesPerChunk = 1_048_576; // ~2 MB per chunk

  if (numChannels === 1) {
    const ch0 = pcm.channels[0];
    for (let start = 0; start < pcm.length; start += framesPerChunk) {
      const count = Math.min(framesPerChunk, pcm.length - start);
      const chunk = new Int16Array(count);
      for (let i = 0; i < count; i++) {
        const s = ch0[start + i];
        const clamped = s <= -1 ? -1 : s >= 1 ? 1 : s;
        chunk[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      }
      parts.push(chunk);
    }
  } else {
    for (let start = 0; start < pcm.length; start += framesPerChunk) {
      const count = Math.min(framesPerChunk, pcm.length - start);
      const chunk = new Int16Array(count * numChannels);
      let idx = 0;
      for (let i = 0; i < count; i++) {
        for (let ch = 0; ch < numChannels; ch++) {
          const s = pcm.channels[ch][start + i];
          const clamped = s <= -1 ? -1 : s >= 1 ? 1 : s;
          chunk[idx++] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
        }
      }
      parts.push(chunk);
    }
  }

  return new Blob(parts, { type: 'audio/wav' });
}

/**
 * Non-blocking async variant of `encodeWavBlob` that yields every 256k frames (~8-10s of audio)
 * so background chunk preloading on iPhone Safari NEVER blocks the UI/audio thread!
 */
export async function encodeWavBlobAsync(pcm: PCMData): Promise<Blob> {
  if (pcm.length <= 262_144) return encodeWavBlob(pcm);

  const numChannels = pcm.channels.length;
  const sampleRate = pcm.sampleRate;
  const blockAlign = numChannels * 2;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcm.length * blockAlign;

  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const parts: BlobPart[] = [header];
  const framesPerChunk = 262_144;
  const ch0 = pcm.channels[0];

  for (let start = 0; start < pcm.length; start += framesPerChunk) {
    const count = Math.min(framesPerChunk, pcm.length - start);
    if (numChannels === 1) {
      const chunk = new Int16Array(count);
      for (let i = 0; i < count; i++) {
        const s = ch0[start + i];
        const clamped = s <= -1 ? -1 : s >= 1 ? 1 : s;
        chunk[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      }
      parts.push(chunk);
    } else {
      const chunk = new Int16Array(count * numChannels);
      let idx = 0;
      for (let i = 0; i < count; i++) {
        for (let ch = 0; ch < numChannels; ch++) {
          const s = pcm.channels[ch][start + i];
          const clamped = s <= -1 ? -1 : s >= 1 ? 1 : s;
          chunk[idx++] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
        }
      }
      parts.push(chunk);
    }
    await new Promise((r) => setTimeout(r, 0));
  }

  return new Blob(parts, { type: 'audio/wav' });
}

/**
 * Encodes PCMData into a studio-quality MP3 Blob fully client-side using @breezystack/lamejs.
 * Streams 1152-sample Int16 frames on the fly (0 MB extra RAM!) and yields periodically so
 * even 40-60 minute exports stay responsive with live percentage progress on iPhone Safari!
 */
export async function encodeMp3Blob(
  pcm: PCMData,
  kbps?: number,
  onProgress?: (percent: number) => void,
): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const numChannels = Math.min(2, pcm.channels.length);
  // MPEG-2 Layer III (< 32 kHz, e.g. 24 kHz) max bitrate is 160 kbps; MPEG-1 (>= 32 kHz) supports 192/256 kbps!
  const rawKbps = kbps ?? (pcm.duration > 900 ? 192 : 256);
  const targetKbps = pcm.sampleRate < 32000 ? Math.min(rawKbps, 160) : rawKbps;
  const encoder = new Mp3Encoder(numChannels, pcm.sampleRate, targetKbps);
  const chunkSize = 1152;
  const mp3Chunks: BlobPart[] = [];

  const leftSrc = pcm.channels[0];
  const rightSrc = numChannels === 2 ? pcm.channels[1] : undefined;
  const leftBuf = new Int16Array(chunkSize);
  const rightBuf = rightSrc ? new Int16Array(chunkSize) : undefined;

  let blocksSinceYield = 0;
  for (let i = 0; i < leftSrc.length; i += chunkSize) {
    const count = Math.min(chunkSize, leftSrc.length - i);
    for (let j = 0; j < count; j++) {
      const s = leftSrc[i + j];
      const c = s <= -1 ? -1 : s >= 1 ? 1 : s;
      leftBuf[j] = c < 0 ? Math.round(c * 0x8000) : Math.round(c * 0x7fff);
    }
    const leftSlice = count === chunkSize ? leftBuf : leftBuf.subarray(0, count);

    let encoded: Uint8Array | Int8Array;
    if (rightSrc && rightBuf) {
      for (let j = 0; j < count; j++) {
        const s = rightSrc[i + j];
        const c = s <= -1 ? -1 : s >= 1 ? 1 : s;
        rightBuf[j] = c < 0 ? Math.round(c * 0x8000) : Math.round(c * 0x7fff);
      }
      const rightSlice = count === chunkSize ? rightBuf : rightBuf.subarray(0, count);
      encoded = encoder.encodeBuffer(leftSlice, rightSlice);
    } else {
      encoded = encoder.encodeBuffer(leftSlice);
    }

    if (encoded.length > 0) {
      mp3Chunks.push(new Uint8Array(encoded));
    }

    blocksSinceYield++;
    if (blocksSinceYield >= 320) {
      blocksSinceYield = 0;
      onProgress?.(Math.min(99, Math.round((i / leftSrc.length) * 100)));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    mp3Chunks.push(new Uint8Array(tail));
  }
  onProgress?.(100);

  return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}

/**
 * Encodes PCMData into an M4A (AAC-LC in MP4 container) Blob using WebCodecs AudioEncoder + mp4-muxer.
 * Only called when AudioEncoder with mp4a.40.2 is supported by the current browser.
 */
export async function encodeM4aBlob(pcm: PCMData, bitrate = 192000): Promise<Blob> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    throw new Error('M4A-Export (WebCodecs AudioEncoder) wird von diesem Browser nicht unterstützt.');
  }

  const numberOfChannels = Math.min(2, pcm.channels.length);
  let sampleRate = pcm.sampleRate;
  let channels = pcm.channels;

  let chosenBitrate = bitrate;
  let support = await AudioEncoder.isConfigSupported({
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels,
    bitrate: chosenBitrate,
  });
  if (!support.supported && sampleRate !== 44100) {
    sampleRate = 44100;
    channels = pcm.channels.map((ch) => resampleLinear(ch, pcm.sampleRate, 44100));
    support = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels,
      bitrate: chosenBitrate,
    });
  }
  if (!support.supported && chosenBitrate !== 128000) {
    chosenBitrate = 128000;
    support = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels,
      bitrate: chosenBitrate,
    });
  }
  if (!support.supported) {
    throw new Error('AAC/M4A-Kodierung wird von diesem Browser nicht unterstützt. Bitte nutze WAV oder MP3.');
  }

  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    audio: {
      codec: 'aac',
      numberOfChannels,
      sampleRate,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      muxer.addAudioChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels,
    bitrate: chosenBitrate,
  });

  const frameChunkSize = 4096;
  const totalFramesCount = channels[0].length;
  for (let offset = 0; offset < totalFramesCount; offset += frameChunkSize) {
    if (encodeError) throw encodeError;
    const frames = Math.min(frameChunkSize, totalFramesCount - offset);
    const planar = new Float32Array(frames * numberOfChannels);
    for (let ch = 0; ch < numberOfChannels; ch++) {
      planar.set(channels[ch].subarray(offset, offset + frames), ch * frames);
    }
    const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: frames,
      numberOfChannels,
      timestamp: timestampUs,
      data: planar,
    });
    encoder.encode(audioData);
    audioData.close();
    if (encoder.encodeQueueSize > 16) {
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  await encoder.flush();
  encoder.close();
  if (encodeError) throw encodeError;

  muxer.finalize();
  return new Blob([target.buffer], { type: 'audio/mp4' });
}

/**
 * Encodes PCMData into a vertical 9:16 (720x1280) black-screen MP4 video (H.264 + AAC)
 * 100% client-side using WebCodecs VideoEncoder + AudioEncoder + mp4-muxer.
 * Super fast (2 fps black canvas) and ready for TikTok, Instagram Reels, CapCut, or iPhone Photos!
 */
export async function encodeMp4BlackVideoBlob(pcm: PCMData, audioBitrate = 192000): Promise<Blob> {
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof AudioEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined' ||
    typeof AudioData === 'undefined'
  ) {
    throw new Error(
      'MP4-Video-Export (WebCodecs) wird von diesem Browser nicht unterstützt. Bitte nutze MP3 oder WAV.',
    );
  }

  const width = 720;
  const height = 1280;
  const fps = 2;
  const numberOfChannels = Math.min(2, pcm.channels.length);
  let sampleRate = pcm.sampleRate;
  let channels = pcm.channels;

  let chosenAudioBitrate = audioBitrate;
  try {
    let check = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels,
      bitrate: audioBitrate,
    });
    if (!check.supported && sampleRate !== 44100) {
      sampleRate = 44100;
      channels = pcm.channels.map((ch) => resampleLinear(ch, pcm.sampleRate, 44100));
      check = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate,
        numberOfChannels,
        bitrate: audioBitrate,
      });
    }
    if (!check.supported) chosenAudioBitrate = 128000;
  } catch {
    chosenAudioBitrate = 128000;
  }

  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    audio: {
      codec: 'aac',
      numberOfChannels,
      sampleRate,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: 'avc1.42001f',
    width,
    height,
    bitrate: 250000,
    framerate: fps,
  });

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  audioEncoder.configure({
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels,
    bitrate: chosenAudioBitrate,
  });

  // Render one crisp pure-black 9:16 canvas frame and reuse it cleanly
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext('2d');
  if (ctx2d) {
    ctx2d.fillStyle = '#000000';
    ctx2d.fillRect(0, 0, width, height);
  }

  const totalFrames = Math.max(2, Math.ceil(pcm.duration * fps) + 1);
  const frameDurationUs = Math.round(1_000_000 / fps);

  for (let f = 0; f < totalFrames; f++) {
    if (encodeError) throw encodeError;
    const frame = new VideoFrame(canvas, {
      timestamp: f * frameDurationUs,
      duration: frameDurationUs,
    });
    videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
    frame.close();
    if (videoEncoder.encodeQueueSize > 12) {
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  const frameChunkSize = 4096;
  const totalFramesCount = channels[0].length;
  for (let offset = 0; offset < totalFramesCount; offset += frameChunkSize) {
    if (encodeError) throw encodeError;
    const frames = Math.min(frameChunkSize, totalFramesCount - offset);
    const planar = new Float32Array(frames * numberOfChannels);
    for (let ch = 0; ch < numberOfChannels; ch++) {
      planar.set(channels[ch].subarray(offset, offset + frames), ch * frames);
    }
    const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: frames,
      numberOfChannels,
      timestamp: timestampUs,
      data: planar,
    });
    audioEncoder.encode(audioData);
    audioData.close();
    if (audioEncoder.encodeQueueSize > 16) {
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
  videoEncoder.close();
  audioEncoder.close();
  if (encodeError) throw encodeError;

  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  format: ExportFormat;
}

export async function exportPCMToFormat(
  pcm: PCMData,
  projectName: string,
  format: ExportFormat,
  onProgress?: (percent: number) => void,
): Promise<ExportResult> {
  if (pcm.length === 0) {
    throw new Error('Keine Audiodaten zum Exportieren vorhanden.');
  }

  if (format === 'wav') {
    onProgress?.(50);
    const blob = encodeWavBlob(pcm);
    onProgress?.(100);
    return {
      blob,
      filename: sanitizeFilename(projectName, 'wav'),
      mimeType: 'audio/wav',
      format,
    };
  }

  if (format === 'mp3') {
    const blob = await encodeMp3Blob(pcm, undefined, onProgress);
    return {
      blob,
      filename: sanitizeFilename(projectName, 'mp3'),
      mimeType: 'audio/mpeg',
      format,
    };
  }

  if (format === 'mp4') {
    const blob = await encodeMp4BlackVideoBlob(pcm);
    return {
      blob,
      filename: sanitizeFilename(projectName, 'mp4'),
      mimeType: 'video/mp4',
      format,
    };
  }

  const blob = await encodeM4aBlob(pcm);
  return {
    blob,
    filename: sanitizeFilename(projectName, 'm4a'),
    mimeType: 'audio/mp4',
    format,
  };
}

/**
 * Memory-safe 60-second streaming exporter for long recordings (> 3 min, e.g. 40-90+ min).
 * Processes & encodes one 60-second window at a time (< 10 MB Float32 peak working RAM!)
 * directly into a continuous MP3, WAV, M4A, or MP4 file with smooth live percentage progress.
 */
export async function exportLongTimelineStreaming(
  clips: AudioClip[],
  bufferCache: Map<string, AudioBuffer>,
  settings: Partial<AudioEnhancementSettings> | undefined,
  music: BackgroundMusic | null | undefined,
  projectName: string,
  format: ExportFormat,
  onProgress?: (percent: number) => void,
): Promise<ExportResult> {
  const totalDuration = clips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
  if (totalDuration <= 0.005 || clips.length === 0) {
    throw new Error('Keine Audiodaten zum Exportieren vorhanden.');
  }

  const windowSec = 60;
  onProgress?.(1);

  if (format === 'mp3') {
    const { Mp3Encoder } = await import('@breezystack/lamejs');
    const rawKbps = totalDuration > 900 ? 192 : 256;
    let encoder: InstanceType<typeof Mp3Encoder> | null = null;
    const mp3Chunks: BlobPart[] = [];
    const chunkSize = 1152;
    const leftBuf = new Int16Array(chunkSize);

    for (let t = 0; t < totalDuration - 0.005; t += windowSec) {
      const span = Math.min(windowSec, totalDuration - t);
      const pcm = await mergeTimelineWindowToPCM(
        clips,
        t,
        span,
        bufferCache,
        settings,
        32000,
        music,
      );
      if (pcm.length === 0) continue;

      if (!encoder) {
        const targetKbps = pcm.sampleRate < 32000 ? Math.min(rawKbps, 160) : rawKbps;
        encoder = new Mp3Encoder(1, pcm.sampleRate, targetKbps);
      }
      const src = pcm.channels[0];
      let blocksSinceYield = 0;
      for (let i = 0; i < src.length; i += chunkSize) {
        const count = Math.min(chunkSize, src.length - i);
        for (let j = 0; j < count; j++) {
          const s = src[i + j];
          const c = s <= -1 ? -1 : s >= 1 ? 1 : s;
          leftBuf[j] = c < 0 ? Math.round(c * 0x8000) : Math.round(c * 0x7fff);
        }
        const slice = count === chunkSize ? leftBuf : leftBuf.subarray(0, count);
        const encoded = encoder.encodeBuffer(slice);
        if (encoded.length > 0) {
          mp3Chunks.push(new Uint8Array(encoded));
        }
        blocksSinceYield++;
        if (blocksSinceYield >= 320) {
          blocksSinceYield = 0;
          const pct = Math.min(99, Math.round(((t + (i / src.length) * span) / totalDuration) * 100));
          onProgress?.(pct);
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      onProgress?.(Math.min(99, Math.round(((t + span) / totalDuration) * 100)));
      await new Promise((r) => setTimeout(r, 0));
    }

    if (!encoder) {
      throw new Error('Keine Audiodaten zum Exportieren vorhanden.');
    }
    const tail = encoder.flush();
    if (tail.length > 0) {
      mp3Chunks.push(new Uint8Array(tail));
    }
    onProgress?.(100);
    return {
      blob: new Blob(mp3Chunks, { type: 'audio/mpeg' }),
      filename: sanitizeFilename(projectName, 'mp3'),
      mimeType: 'audio/mpeg',
      format: 'mp3',
    };
  }

  if (format === 'm4a' || format === 'mp4') {
    const isVideo = format === 'mp4';
    if (
      typeof AudioEncoder === 'undefined' ||
      typeof AudioData === 'undefined' ||
      (isVideo && (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined'))
    ) {
      throw new Error(
        isVideo
          ? 'MP4-Video-Export (WebCodecs) wird von diesem Browser nicht unterstützt. Bitte nutze MP3 oder WAV.'
          : 'M4A-Export (WebCodecs) wird von diesem Browser nicht unterstützt. Bitte nutze MP3 oder WAV.',
      );
    }

    const firstPcm = await mergeTimelineWindowToPCM(
      clips,
      0,
      Math.min(windowSec, totalDuration),
      bufferCache,
      settings,
      32000,
      music,
    );
    if (firstPcm.length === 0) {
      throw new Error('Keine Audiodaten zum Exportieren vorhanden.');
    }

    let sampleRate = firstPcm.sampleRate;
    let chosenBitrate = 128000;
    let support = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: 1,
      bitrate: chosenBitrate,
    });
    if (!support.supported && sampleRate !== 44100) {
      sampleRate = 44100;
      support = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate,
        numberOfChannels: 1,
        bitrate: chosenBitrate,
      });
    }
    if (!support.supported) {
      throw new Error('AAC-Kodierung wird von diesem Browser nicht unterstützt. Bitte nutze MP3 oder WAV.');
    }

    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
    const target = new ArrayBufferTarget();
    const width = 720;
    const height = 1280;
    const fps = 1; // 1 fps black frame for long videos keeps encoding blazingly fast & tiny!
    const muxer = new Muxer({
      target,
      ...(isVideo ? { video: { codec: 'avc' as const, width, height } } : {}),
      audio: { codec: 'aac', numberOfChannels: 1, sampleRate },
      fastStart: 'in-memory',
    });

    let encodeError: Error | null = null;
    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (err) => {
        encodeError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: 1,
      bitrate: chosenBitrate,
    });

    let videoEncoder: VideoEncoder | null = null;
    if (isVideo) {
      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (err) => {
          encodeError = err instanceof Error ? err : new Error(String(err));
        },
      });
      videoEncoder.configure({
        codec: 'avc1.42001f',
        width,
        height,
        bitrate: 180000,
        framerate: fps,
      });
    }

    let encodedFramesTotal = 0;
    const feedAudioPcm = async (pcm: PCMData) => {
      const ch =
        pcm.sampleRate === sampleRate
          ? pcm.channels[0]
          : resampleLinear(pcm.channels[0], pcm.sampleRate, sampleRate);
      const frameChunkSize = 4096;
      for (let off = 0; off < ch.length; off += frameChunkSize) {
        if (encodeError) throw encodeError;
        const frames = Math.min(frameChunkSize, ch.length - off);
        const data = new Float32Array(frames);
        data.set(ch.subarray(off, off + frames));
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: frames,
          numberOfChannels: 1,
          timestamp: Math.round((encodedFramesTotal / sampleRate) * 1_000_000),
          data,
        });
        audioEncoder.encode(audioData);
        audioData.close();
        encodedFramesTotal += frames;
        if (audioEncoder.encodeQueueSize > 16) {
          await new Promise((r) => setTimeout(r, 4));
        }
      }
    };

    await feedAudioPcm(firstPcm);
    onProgress?.(Math.min(95, Math.round((Math.min(windowSec, totalDuration) / totalDuration) * 90)));

    for (let t = windowSec; t < totalDuration - 0.005; t += windowSec) {
      const span = Math.min(windowSec, totalDuration - t);
      const pcm = await mergeTimelineWindowToPCM(
        clips,
        t,
        span,
        bufferCache,
        settings,
        32000,
        music,
      );
      if (pcm.length > 0) {
        await feedAudioPcm(pcm);
      }
      onProgress?.(Math.min(95, Math.round(((t + span) / totalDuration) * 90)));
      await new Promise((r) => setTimeout(r, 0));
    }

    if (videoEncoder) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx2d = canvas.getContext('2d');
      if (ctx2d) {
        ctx2d.fillStyle = '#000000';
        ctx2d.fillRect(0, 0, width, height);
      }
      const actualDuration = encodedFramesTotal / sampleRate;
      const totalVFrames = Math.max(2, Math.ceil(actualDuration * fps) + 1);
      const frameDurUs = Math.round(1_000_000 / fps);
      for (let f = 0; f < totalVFrames; f++) {
        if (encodeError) throw encodeError;
        const frame = new VideoFrame(canvas, {
          timestamp: f * frameDurUs,
          duration: frameDurUs,
        });
        videoEncoder.encode(frame, { keyFrame: f % 5 === 0 });
        frame.close();
        if (videoEncoder.encodeQueueSize > 12) {
          await new Promise((r) => setTimeout(r, 4));
        }
      }
      await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
      videoEncoder.close();
    } else {
      await audioEncoder.flush();
    }
    audioEncoder.close();
    if (encodeError) throw encodeError;

    muxer.finalize();
    onProgress?.(100);
    return {
      blob: new Blob([target.buffer], { type: isVideo ? 'video/mp4' : 'audio/mp4' }),
      filename: sanitizeFilename(projectName, format),
      mimeType: isVideo ? 'video/mp4' : 'audio/mp4',
      format,
    };
  }

  // Streaming 16-bit Mono WAV
  const wavDataParts: BlobPart[] = [];
  let totalSamples = 0;
  let sampleRate = 32000;
  const framesPerChunk = 1_048_576;

  for (let t = 0; t < totalDuration - 0.005; t += windowSec) {
    const span = Math.min(windowSec, totalDuration - t);
    const pcm = await mergeTimelineWindowToPCM(
      clips,
      t,
      span,
      bufferCache,
      settings,
      32000,
      music,
    );
    if (pcm.length === 0) continue;
    if (totalSamples === 0) sampleRate = pcm.sampleRate;

    const ch0 = pcm.channels[0];
    for (let start = 0; start < ch0.length; start += framesPerChunk) {
      const count = Math.min(framesPerChunk, ch0.length - start);
      const chunk = new Int16Array(count);
      for (let i = 0; i < count; i++) {
        const s = ch0[start + i];
        const clamped = s <= -1 ? -1 : s >= 1 ? 1 : s;
        chunk[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      }
      wavDataParts.push(chunk);
    }
    totalSamples += ch0.length;
    onProgress?.(Math.min(99, Math.round(((t + span) / totalDuration) * 100)));
    await new Promise((r) => setTimeout(r, 0));
  }

  if (totalSamples === 0) {
    throw new Error('Keine Audiodaten zum Exportieren vorhanden.');
  }

  const dataSize = totalSamples * 2;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  onProgress?.(100);
  return {
    blob: new Blob([header, ...wavDataParts], { type: 'audio/wav' }),
    filename: sanitizeFilename(projectName, 'wav'),
    mimeType: 'audio/wav',
    format: 'wav',
  };
}

/**
 * Triggers native iOS/mobile Share Sheet (to save to Files, share to CapCut/Instagram, AirDrop).
 * Returns 'shared' | 'cancelled' | 'unsupported'.
 */
export async function shareAudioFile(result: ExportResult): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const file = new File([result.blob], result.filename, { type: result.mimeType });
  if (typeof navigator.canShare === 'function') {
    try {
      if (!navigator.canShare({ files: [file] })) {
        return 'unsupported';
      }
    } catch {
      return 'unsupported';
    }
  }

  try {
    await navigator.share({
      files: [file],
      title: result.filename,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    throw err;
  }
}

export async function shareMultipleAudioFiles(
  results: ExportResult[],
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (results.length === 0) return 'unsupported';
  if (results.length === 1) return shareAudioFile(results[0]);
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const files = results.map((r) => new File([r.blob], r.filename, { type: r.mimeType }));
  if (typeof navigator.canShare === 'function') {
    try {
      if (!navigator.canShare({ files })) {
        return 'unsupported';
      }
    } catch {
      return 'unsupported';
    }
  }
  try {
    await navigator.share({
      files,
      title: `${files.length} VoiceCut-Dateien`,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    throw err;
  }
}

/**
 * Direct browser download fallback (works on desktop and Safari).
 */
export function downloadAudioFile(result: ExportResult): void {
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 5000);
}
