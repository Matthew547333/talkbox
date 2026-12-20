// TalkBox speech worker: turns text into audio with Piper, fully on the phone.
// Runs off the main thread so typing never freezes while a sentence is made.
importScripts('lib/ort.wasm.min.js', 'lib/piper_phonemize.js');

ort.env.wasm.numThreads = 1;          // works without special server headers
ort.env.wasm.wasmPaths = new URL('lib/', self.location.href).href;

let phonemizer = null;                // emscripten module, reused for every sentence
let onLine = null;
let current = { key: null, session: null, config: null };

async function getPhonemizer() {
  if (phonemizer) return phonemizer;
  phonemizer = await createPiperPhonemize({
    print: (line) => { if (onLine) onLine(line); },
    printErr: (e) => console.warn('phonemize:', e),
    locateFile: (f) => 'lib/' + f,
  });
  return phonemizer;
}

async function phonemeIds(text, espeakVoice) {
  const m = await getPhonemizer();
  return new Promise((resolve, reject) => {
    onLine = (line) => {
      onLine = null;
      try { resolve(JSON.parse(line).phoneme_ids); } catch (e) { reject(e); }
    };
    try {
      m.callMain(['-l', espeakVoice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
    } catch (e) { onLine = null; reject(e); }
  });
}

async function loadVoice(key, model, config) {
  if (current.key === key && current.session) return;
  if (current.session) { try { await current.session.release(); } catch (_) {} }
  current = { key: null, session: null, config: null };
  const session = await ort.InferenceSession.create(new Uint8Array(model), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  current = { key, session, config };
}

async function synth(text, lengthScaleFactor) {
  const { session, config } = current;
  if (!session) throw new Error('No voice loaded');
  const espeakVoice = (config.espeak && config.espeak.voice) || 'en-us';
  const ids = await phonemeIds(text, espeakVoice);
  const inf = config.inference || {};
  const scales = [
    inf.noise_scale ?? 0.667,
    (inf.length_scale ?? 1) * lengthScaleFactor,
    inf.noise_w ?? 0.8,
  ];
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from(scales), [3]),
  };
  if (config.num_speakers > 1 || (config.speaker_id_map && Object.keys(config.speaker_id_map).length)) {
    feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  }
  const out = await session.run(feeds);
  const audio = new Float32Array(out.output.data);   // own copy, safe to transfer
  return { audio, sampleRate: (config.audio && config.audio.sample_rate) || 22050 };
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === 'warmup') {
      await getPhonemizer();
      self.postMessage({ id: msg.id, ok: true });
    } else if (msg.type === 'load') {
      await loadVoice(msg.key, msg.model, msg.config);
      self.postMessage({ id: msg.id, ok: true });
    } else if (msg.type === 'speak') {
      const { audio, sampleRate } = await synth(msg.text, msg.lengthScale || 1);
      self.postMessage({ id: msg.id, ok: true, audio, sampleRate }, [audio.buffer]);
    }
  } catch (e) {
    self.postMessage({ id: msg.id, ok: false, error: String(e && e.message || e) });
  }
};
