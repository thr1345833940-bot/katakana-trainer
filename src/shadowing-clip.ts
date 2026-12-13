import type { Clip } from './shadowing-data';

// A local import can contain many passages in one MP3. Keep only the most
// recently decoded batch in memory and give the media element a bounded file.
export function localStudyClipper() {
  let source: Blob | undefined;
  let decoded: Promise<AudioBuffer> | undefined;
  return {
    clear() {
      source = undefined;
      decoded = undefined;
    },
    async slice(audio: Blob, clip: Clip) {
      if (source !== audio || !decoded) {
        source = audio;
        const context = new OfflineAudioContext(1, 1, 24000);
        decoded = audio.arrayBuffer().then(bytes => context.decodeAudioData(bytes));
      }
      const buffer = await decoded;
      const start = Math.round(clip.startSec * buffer.sampleRate);
      const end = Math.min(buffer.length, Math.round(clip.endSec * buffer.sampleRate));
      if (end <= start) throw new Error('Audio range is outside the imported recording');
      return wave(buffer, start, end);
    },
  };
}

function wave(buffer: AudioBuffer, start: number, end: number) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const bytes = (end - start) * 2;
  const data = new DataView(new ArrayBuffer(44 + bytes));
  data.setUint32(0, 0x52494646); // RIFF
  data.setUint32(4, 36 + bytes, true);
  data.setUint32(8, 0x57415645); // WAVE
  data.setUint32(12, 0x666d7420); // fmt
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, buffer.sampleRate, true);
  data.setUint32(28, buffer.sampleRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  data.setUint32(36, 0x64617461); // data
  data.setUint32(40, bytes, true);
  for (let sample = start; sample < end; sample++) {
    let sum = 0;
    for (const channel of channels) sum += channel[sample];
    const value = Math.max(-1, Math.min(1, sum / channels.length));
    data.setInt16(44 + (sample - start) * 2, value * (value < 0 ? 32768 : 32767), true);
  }
  return new Blob([data.buffer], { type: 'audio/wav' });
}
