export async function recordQuestion(signal) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let context;
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    const encoded = await new Promise((resolve, reject) => {
      const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onstop = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        resolve(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.onerror = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        reject(new Error('Microphone recording failed.'));
      };
      recorder.start();
      const timer = setTimeout(stop, 4800);
      signal.addEventListener('abort', stop, { once: true });
    });
    signal.throwIfAborted();
    stream.getTracks().forEach(track => track.stop());
    context = new AudioContext();
    const input = await context.decodeAudioData(await encoded.arrayBuffer());
    const frames = Math.min(80000, Math.ceil(input.duration * 16000));
    const converter = new OfflineAudioContext(1, frames, 16000);
    const source = converter.createBufferSource();
    source.buffer = input;
    source.connect(converter.destination);
    source.start();
    const samples = (await converter.startRendering()).getChannelData(0);
    signal.throwIfAborted();
    return wavClip(samples);
  } finally {
    stream.getTracks().forEach(track => track.stop());
    await context?.close().catch(() => {});
  }
}

function wavClip(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const header = new DataView(buffer);
  const label = (offset, text) => new Uint8Array(buffer, offset, text.length).set(new TextEncoder().encode(text));
  label(0, 'RIFF');
  header.setUint32(4, buffer.byteLength - 8, true);
  label(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 16000, true);
  header.setUint32(28, 32000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  label(36, 'data');
  header.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => header.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true));
  return buffer;
}
