import type { ExportFormat } from '../types';
import type { PCMData } from './processor';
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
 */
export function encodeWavBlob(pcm: PCMData): Blob {
  const numChannels = pcm.channels.length;
  const sampleRate = pcm.sampleRate;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcm.length * blockAlign;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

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

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, pcm.channels[ch][i]));
      const intVal = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
      view.setInt16(offset, intVal, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Encodes PCMData into a studio-quality MP3 Blob (256 kbps) fully client-side using @breezystack/lamejs.
 * Loaded lazily on demand to keep initial app startup instant on mobile.
 */
export async function encodeMp3Blob(pcm: PCMData, kbps = 256): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const numChannels = Math.min(2, pcm.channels.length);
  const encoder = new Mp3Encoder(numChannels, pcm.sampleRate, kbps);
  const chunkSize = 1152;
  const mp3Chunks: Uint8Array[] = [];

  const left = floatToInt16(pcm.channels[0]);
  const right = numChannels === 2 ? floatToInt16(pcm.channels[1]) : undefined;

  for (let i = 0; i < left.length; i += chunkSize) {
    const leftChunk = left.subarray(i, i + chunkSize);
    const encoded = right
      ? encoder.encodeBuffer(leftChunk, right.subarray(i, i + chunkSize))
      : encoder.encodeBuffer(leftChunk);
    if (encoded.length > 0) {
      mp3Chunks.push(new Uint8Array(encoded));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    mp3Chunks.push(new Uint8Array(tail));
  }

  return new Blob(mp3Chunks as BlobPart[], { type: 'audio/mpeg' });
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
  const sampleRate = pcm.sampleRate;

  let chosenBitrate = bitrate;
  let support = await AudioEncoder.isConfigSupported({
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels,
    bitrate: chosenBitrate,
  });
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
  for (let offset = 0; offset < pcm.length; offset += frameChunkSize) {
    if (encodeError) throw encodeError;
    const frames = Math.min(frameChunkSize, pcm.length - offset);
    const planar = new Float32Array(frames * numberOfChannels);
    for (let ch = 0; ch < numberOfChannels; ch++) {
      planar.set(pcm.channels[ch].subarray(offset, offset + frames), ch * frames);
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
  const sampleRate = pcm.sampleRate;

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

  let chosenAudioBitrate = audioBitrate;
  try {
    const check = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels,
      bitrate: audioBitrate,
    });
    if (!check.supported) chosenAudioBitrate = 128000;
  } catch {
    chosenAudioBitrate = 128000;
  }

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
  for (let offset = 0; offset < pcm.length; offset += frameChunkSize) {
    if (encodeError) throw encodeError;
    const frames = Math.min(frameChunkSize, pcm.length - offset);
    const planar = new Float32Array(frames * numberOfChannels);
    for (let ch = 0; ch < numberOfChannels; ch++) {
      planar.set(pcm.channels[ch].subarray(offset, offset + frames), ch * frames);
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
): Promise<ExportResult> {
  if (pcm.length === 0) {
    throw new Error('Keine Audiodaten zum Exportieren vorhanden.');
  }

  if (format === 'wav') {
    const blob = encodeWavBlob(pcm);
    return {
      blob,
      filename: sanitizeFilename(projectName, 'wav'),
      mimeType: 'audio/wav',
      format,
    };
  }

  if (format === 'mp3') {
    const blob = await encodeMp3Blob(pcm);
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
