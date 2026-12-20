// TalkBox for phones. Type, tap SPEAK, the phone talks. Works offline once installed.
'use strict';
const VERSION = '1.1.0';

const DEFAULT_PHRASES = [
  'Yes', 'No', 'Thank you', 'Please', 'I need help', 'I am thirsty', 'I am hungry',
  'I am in pain', 'I need the bathroom', 'Please reposition me', 'I am tired',
  'I love you', 'Give me a minute to type', 'Can you call someone for me?',
];
const BUILTIN_VOICES = [
  { id: 'piper:ryan', name: 'Ryan (male)', url: 'voices/ryan.onnx', mb: 63 },
  { id: 'piper:john', name: 'John (male)', url: 'voices/john.onnx', mb: 63 },
  { id: 'piper:lessac', name: 'Lessac (female)', url: 'voices/lessac.onnx', mb: 63 },
];
const VOICE_CACHE = 'talkbox-voices';
// Inside the Android app, Ryan ships inside the app itself and the phone's own
// voice comes from Android's text-to-speech through a small bridge.
const ANDROID = window.TalkBoxAndroid || null;
const BUNDLED = ANDROID ? ['piper:ryan'] : [];
if (ANDROID) for (let i = BUILTIN_VOICES.length - 1; i >= 0; i--) if (!BUNDLED.includes(BUILTIN_VOICES[i].id)) BUILTIN_VOICES.splice(i, 1);
const CUSTOM_PREFIX = 'custom-voices/';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('tb.' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { localStorage.setItem('tb.' + k, JSON.stringify(v)); },
};

const state = {
  voice: store.get('voice', null),
  speed: store.get('speed', 100),
  fs: store.get('fs', 22),
  clearAfter: store.get('clearAfter', false),
  phrases: store.get('phrases', DEFAULT_PHRASES.slice()),
  custom: store.get('customVoices', []),     // [{id,name,config}]
  downloaded: new Set(),                     // built-in voice ids present in cache
  downloading: {},                           // id -> percent
  last: '',
  editing: false,
};

// ---------- status ----------
function setStatus(t) { $('status').textContent = t; }

// ---------- history (today only) ----------
function todayKey() { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
function getHistory() { const h = store.get('history', null); return h && h.day === todayKey() ? h.items : []; }
function addHistory(text) {
  const items = getHistory();
  items.unshift({ t: text, at: Date.now() });
  store.set('history', { day: todayKey(), items: items.slice(0, 200) });
  renderHistory();
}
function renderHistory() {
  const ul = $('history'); ul.textContent = '';
  const items = getHistory();
  $('historyEmpty').hidden = items.length > 0;
  for (const it of items) {
    const li = document.createElement('li'); const b = document.createElement('button');
    const tm = document.createElement('time');
    tm.textContent = new Date(it.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    b.append(tm, document.createTextNode(it.t));
    b.onclick = () => speak(it.t, false);
    li.append(b); ul.append(li);
  }
}

// ---------- phrases ----------
function renderPhrases() {
  const box = $('phrases'); box.textContent = '';
  box.classList.toggle('editing', state.editing);
  state.phrases.forEach((p, i) => {
    const b = document.createElement('button'); b.className = 'phrase'; b.textContent = p;
    const x = document.createElement('span'); x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Remove');
    b.append(x);
    b.onclick = () => {
      if (state.editing) { state.phrases.splice(i, 1); store.set('phrases', state.phrases); renderPhrases(); }
      else speak(p, true);
    };
    box.append(b);
  });
  $('editPhrasesBtn').textContent = state.editing ? 'Done editing' : 'Edit phrases';
}

// ---------- speed ----------
function setSpeed(v) {
  v = Math.round(Number(v));
  if (!Number.isFinite(v)) v = state.speed;
  v = Math.max(50, Math.min(150, v));
  state.speed = v; store.set('speed', v);
  $('speed').value = v; $('speedNum').value = v;
}

// ---------- text size ----------
function applyFs() { document.documentElement.style.setProperty('--fs', state.fs + 'px'); store.set('fs', state.fs); }

// ---------- audio output ----------
// One <audio> element, unlocked on the first tap. Unlike Web Audio it still plays
// when an iPhone's silent switch is on.
const player = $('player');
let unlocked = false;
function silentWavUrl() { return URL.createObjectURL(new Blob([wav(new Float32Array(2205), 22050)], { type: 'audio/wav' })); }
function unlockAudio() {
  if (unlocked) return; unlocked = true;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
  player.src = silentWavUrl(); player.play().catch(() => {});
}
function wav(samples, rate) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0, o = 44; i < n; i++, o += 2) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return buf;
}
function playSamples(audio, rate) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([wav(audio, rate)], { type: 'audio/wav' }));
    const done = () => { player.onended = player.onerror = player.onpause = null; URL.revokeObjectURL(url); resolve(); };
    player.onended = done; player.onerror = done; player.onpause = done;
    player.src = url;
    player.play().catch(done);
  });
}

// ---------- Piper engine (in a worker) ----------
let worker = null, reqId = 0; const pending = new Map();
function engine() {
  if (worker) return worker;
  worker = new Worker('worker.js');
  worker.onmessage = (e) => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); e.data.ok ? p.resolve(e.data) : p.reject(new Error(e.data.error)); };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'engine error')); pending.clear(); worker = null; };
  return worker;
}
function call(msg, transfer) {
  return new Promise((resolve, reject) => { const id = ++reqId; pending.set(id, { resolve, reject }); engine().postMessage({ ...msg, id }, transfer || []); });
}
let loadedVoice = null;
async function ensurePiperVoice(id) {
  if (loadedVoice === id) return;
  const files = await getVoiceFiles(id);
  if (!files) throw new Error('Voice not on this phone yet');
  setStatus('Loading voice…');
  await call({ type: 'load', key: id, model: files.model, config: files.config }, [files.model]);
  loadedVoice = id;
}
async function getVoiceFiles(id) {
  const cache = await caches.open(VOICE_CACHE);
  if (id.startsWith('piper:')) {
    const v = BUILTIN_VOICES.find((x) => x.id === id);
    if (BUNDLED.includes(id)) {
      const [m, c] = await Promise.all([fetch(v.url), fetch(v.url + '.json')]);
      return { model: await m.arrayBuffer(), config: await c.json() };
    }
    const m = await cache.match(v.url), c = await cache.match(v.url + '.json');
    if (!m || !c) return null;
    return { model: await m.arrayBuffer(), config: await c.json() };
  }
  if (id.startsWith('custom:')) {
    const cv = state.custom.find((x) => x.id === id); if (!cv) return null;
    const m = await cache.match(CUSTOM_PREFIX + cv.id.slice(7) + '.onnx');
    if (!m) return null;
    return { model: await m.arrayBuffer(), config: cv.config };
  }
  return null;
}

// ---------- download built-in voices once ----------
async function refreshDownloaded() {
  const cache = await caches.open(VOICE_CACHE);
  state.downloaded.clear();
  for (const id of BUNDLED) state.downloaded.add(id);
  for (const v of BUILTIN_VOICES) if (await cache.match(v.url) && await cache.match(v.url + '.json')) state.downloaded.add(v.id);
}
async function downloadVoice(id) {
  const v = BUILTIN_VOICES.find((x) => x.id === id); if (!v || state.downloading[id] != null) return;
  state.downloading[id] = 0; renderVoices(); renderBanner();
  try {
    const cache = await caches.open(VOICE_CACHE);
    const cj = await fetch(v.url + '.json', { cache: 'no-cache' }); if (!cj.ok) throw new Error('HTTP ' + cj.status);
    const res = await fetch(v.url, { cache: 'no-cache' }); if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = +res.headers.get('Content-Length') || v.mb * 1048576;
    const reader = res.body.getReader(); const parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      parts.push(value); got += value.length;
      const pct = Math.min(99, Math.floor(got * 100 / total));
      if (pct !== state.downloading[id]) { state.downloading[id] = pct; setStatus(`Downloading ${v.name}… ${pct}%`); renderVoices(); renderBanner(); }
    }
    await cache.put(v.url + '.json', new Response(await cj.blob(), { headers: { 'Content-Type': 'application/json' } }));
    await cache.put(v.url, new Response(new Blob(parts), { headers: { 'Content-Type': 'application/octet-stream' } }));
    state.downloaded.add(id);
    setStatus(`${v.name} is saved on this phone. Works offline now.`);
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (_) {}
    if (!state.voice || !isUsable(state.voice) || state.voice.startsWith('system:')) selectVoice(id);
  } catch (e) {
    setStatus(`Could not download ${v.name}: ${e.message}. Check the internet and try again.`);
  } finally {
    delete state.downloading[id]; renderVoices(); renderBanner();
  }
}

// ---------- phone (system) voices ----------
function systemVoices() {
  if (ANDROID || !('speechSynthesis' in window)) return [];
  const all = speechSynthesis.getVoices();
  const en = all.filter((v) => /^en/i.test(v.lang));
  return (en.length ? en : all).slice(0, 12);
}
let ttsSeq = 0; const ttsWaiters = new Map();
window.__ttsDone = (id) => { const r = ttsWaiters.get(id); if (r) { ttsWaiters.delete(id); r(); } };
function speakSystem(text, rate) {
  if (ANDROID) return new Promise((resolve) => {
    const id = ++ttsSeq; ttsWaiters.set(id, resolve);
    ANDROID.speak(text, rate, id);
    setTimeout(() => window.__ttsDone(id), 4000 + text.length * 150);   // never hang
  });
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const id = state.voice && state.voice.startsWith('system:') ? state.voice.slice(7) : null;
    const v = speechSynthesis.getVoices().find((x) => x.voiceURI === id);
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = rate; u.onend = u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

// ---------- voice choice ----------
function isUsable(id) {
  if (!id) return false;
  if (id.startsWith('piper:')) return state.downloaded.has(id);
  if (id.startsWith('custom:')) return state.custom.some((c) => c.id === id);
  if (id === 'system:default') return !!ANDROID || 'speechSynthesis' in window;
  if (id.startsWith('system:')) return 'speechSynthesis' in window;   // list may load late
  return false;
}
function voiceLabel(id) {
  if (!id || id === 'system:default') return 'Phone voice';
  if (id.startsWith('piper:')) return BUILTIN_VOICES.find((v) => v.id === id).name;
  if (id.startsWith('custom:')) { const c = state.custom.find((x) => x.id === id); return c ? c.name : 'Custom voice'; }
  const v = systemVoices().find((x) => 'system:' + x.voiceURI === id); return v ? v.name + ' (phone)' : 'Phone voice';
}
function selectVoice(id) {
  state.voice = id; store.set('voice', id);
  $('voiceName').textContent = voiceLabel(id);
  renderVoices(); renderBanner();
  if (id.startsWith('piper:') || id.startsWith('custom:')) ensurePiperVoice(id).then(() => setStatus('Ready'), () => {});
}

function renderVoices() {
  const box = $('voiceList'); box.textContent = '';
  const add = (id, name, sub, action) => {
    const row = document.createElement('div'); row.className = 'voice' + (state.voice === id ? ' sel' : '');
    const nb = document.createElement('button'); nb.type = 'button'; nb.className = 'name';
    nb.textContent = (state.voice === id ? '✓ ' : '') + name;
    const s = document.createElement('span'); s.className = 'sub'; s.textContent = sub; nb.append(s);
    nb.onclick = () => { if (isUsable(id)) selectVoice(id); else if (id.startsWith('piper:')) downloadVoice(id); };
    row.append(nb);
    if (action) { const ab = document.createElement('button'); ab.type = 'button'; ab.className = 'act'; ab.textContent = action.label; ab.onclick = action.fn; row.append(ab); }
    box.append(row);
  };
  for (const c of state.custom) add(c.id, c.name, 'Added from files · natural voice', { label: 'Remove', fn: () => removeCustom(c.id) });
  for (const v of BUILTIN_VOICES) {
    const dl = state.downloading[v.id];
    if (state.downloaded.has(v.id)) add(v.id, v.name, 'Natural voice · saved on phone', null);
    else if (dl != null) add(v.id, v.name, `Downloading… ${dl}%`, null);
    else add(v.id, v.name, `Natural voice · ${v.mb} MB one-time download`, { label: 'Download', fn: () => downloadVoice(v.id) });
  }
  add('system:default', 'Phone voice', 'Built into the phone · no download', null);
  for (const v of systemVoices()) add('system:' + v.voiceURI, v.name, (v.localService ? 'Phone voice · offline' : 'Phone voice · may need internet') + ' · ' + v.lang, null);
}

function renderBanner() {
  const b = $('banner');
  const hasNatural = state.custom.length || state.downloaded.size;
  const dl = state.downloading['piper:ryan'] ?? state.downloading['piper:john'] ?? state.downloading['piper:lessac'];
  if (hasNatural && dl == null) { b.hidden = true; return; }
  b.hidden = false; b.textContent = '';
  if (dl != null) { b.textContent = `Downloading a natural voice… ${dl}%. You can keep using the phone voice meanwhile.`; return; }
  const p = document.createElement('div');
  p.textContent = 'Using the phone\'s own voice. For the same natural voices as the computer TalkBox, download one once (63 MB, best on Wi-Fi).';
  const go = document.createElement('button'); go.className = 'chip'; go.textContent = 'Download Ryan (male)';
  go.onclick = () => { unlockAudio(); downloadVoice('piper:ryan'); };
  const more = document.createElement('button'); more.className = 'link'; more.textContent = 'Other voices';
  more.onclick = openSettings;
  b.append(p, go, more);
}

// ---------- adding his own voice ----------
async function addVoiceFiles(files) {
  const list = Array.from(files);
  const json = list.find((f) => /\.json$/i.test(f.name));
  const onnx = list.find((f) => /\.onnx$/i.test(f.name));
  if (!json || !onnx) { setStatus('Pick both files: the .onnx and the .onnx.json.'); return; }
  let config;
  try { config = JSON.parse(await json.text()); } catch (_) { setStatus('That .json file could not be read.'); return; }
  if (!config.phoneme_id_map) { setStatus('That .json is not a Piper voice file.'); return; }
  const name = onnx.name.replace(/\.onnx$/i, '').replace(/[-_]+/g, ' ').trim() || 'My voice';
  const key = Date.now().toString(36);
  setStatus('Saving voice on this phone…');
  try {
    const cache = await caches.open(VOICE_CACHE);
    await cache.put(CUSTOM_PREFIX + key + '.onnx', new Response(onnx, { headers: { 'Content-Type': 'application/octet-stream' } }));
    const id = 'custom:' + key;
    state.custom.unshift({ id, name, config });
    store.set('customVoices', state.custom);
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (_) {}
    state.voice = id; store.set('voice', id); $('voiceName').textContent = name; renderVoices(); renderBanner();
    await ensurePiperVoice(id);
    setStatus(`Added "${name}". Tap Test voice to hear it.`);
  } catch (e) { setStatus('Could not save the voice: ' + e.message); }
}
async function removeCustom(id) {
  const cache = await caches.open(VOICE_CACHE);
  await cache.delete(CUSTOM_PREFIX + id.slice(7) + '.onnx');
  state.custom = state.custom.filter((c) => c.id !== id); store.set('customVoices', state.custom);
  if (loadedVoice === id) loadedVoice = null;
  if (state.voice === id) selectVoice(bestVoice());
  renderVoices();
}

function bestVoice() {
  if (state.custom[0]) return state.custom[0].id;
  for (const v of BUILTIN_VOICES) if (state.downloaded.has(v.id)) return v.id;
  return 'system:default';
}

// ---------- speaking ----------
let speakToken = 0;
function splitSentences(text) {
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?;\n]+[.!?;]*|[.!?;]+/g) || [text];
  return parts.map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
}
async function speak(text, fromBox) {
  text = (text || '').trim(); if (!text) return;
  unlockAudio();
  stopSpeaking();
  const token = ++speakToken;
  state.last = text; addHistory(text);
  if (fromBox && state.clearAfter) $('text').value = '';
  $('speakBtn').classList.add('busy');
  const rate = state.speed / 100;
  const id = isUsable(state.voice) ? state.voice : bestVoice();
  try {
    if (id.startsWith('piper:') || id.startsWith('custom:')) {
      try {
        await ensurePiperVoice(id);
        setStatus('Speaking…');
        // make the next sentence while the current one plays
        const sentences = splitSentences(text);
        let next = call({ type: 'speak', text: sentences[0], lengthScale: 1 / rate });
        for (let i = 0; i < sentences.length; i++) {
          const res = await next;
          if (token !== speakToken) return;
          next = i + 1 < sentences.length ? call({ type: 'speak', text: sentences[i + 1], lengthScale: 1 / rate }) : null;
          await playSamples(res.audio, res.sampleRate);
          if (token !== speakToken) return;
        }
      } catch (e) {
        if (token !== speakToken) return;
        console.warn(e);
        setStatus('Natural voice failed, using the phone voice.');
        await speakSystem(text, rate);
      }
    } else {
      setStatus('Speaking…');
      await speakSystem(text, rate);
    }
    if (token === speakToken) setStatus('Ready');
  } finally {
    if (token === speakToken) $('speakBtn').classList.remove('busy');
  }
}
function stopSpeaking() {
  speakToken++;
  try { player.pause(); } catch (_) {}
  try { speechSynthesis.cancel(); } catch (_) {}
  try { if (ANDROID) ANDROID.stop(); } catch (_) {}
  $('speakBtn').classList.remove('busy');
}

// ---------- settings sheet ----------
function openSettings() {
  renderVoices();
  if (ANDROID) { $('installTip').textContent = 'This is the Android app. It works without internet.'; $('settings').showModal(); return; }
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('installTip').textContent = standalone
    ? 'Installed. TalkBox opens from the home screen and works without internet.'
    : ios ? 'In Safari, tap the Share button, then "Add to Home Screen". After that, open TalkBox from its icon.'
          : 'In Chrome, tap the ⋮ menu, then "Add to Home screen" or "Install app". After that, open TalkBox from its icon.';
  $('settings').showModal();
}

// ---------- wire up ----------
function init() {
  $('ver').textContent = VERSION;
  applyFs();
  setSpeed(state.speed);
  $('clearAfter').checked = state.clearAfter;

  $('speakBtn').onclick = () => speak($('text').value, true);
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); speak($('text').value, true); }
    if (e.key === 'Escape') stopSpeaking();
  });
  $('againBtn').onclick = () => speak(state.last || $('text').value, false);
  $('stopBtn').onclick = () => { stopSpeaking(); setStatus('Stopped'); };
  $('clearBtn').onclick = () => { $('text').value = ''; $('text').focus(); };
  $('saveBtn').onclick = () => {
    const t = $('text').value.trim(); if (!t) { setStatus('Type something first, then tap Save phrase.'); return; }
    if (!state.phrases.includes(t)) { state.phrases.unshift(t); store.set('phrases', state.phrases); renderPhrases(); }
    setStatus('Saved as a quick phrase.');
  };
  $('editPhrasesBtn').onclick = () => { state.editing = !state.editing; renderPhrases(); };
  const tab = (phr) => {
    $('tabPhrases').setAttribute('aria-selected', phr); $('tabHistory').setAttribute('aria-selected', !phr);
    $('phrasesPane').hidden = !phr; $('historyPane').hidden = phr;
  };
  $('tabPhrases').onclick = () => tab(true); $('tabHistory').onclick = () => tab(false);

  $('voiceBtn').onclick = openSettings;
  $('settings').addEventListener('click', (e) => { if (e.target === $('settings')) $('settings').close(); });
  $('testBtn').onclick = () => speak('Hello, this is my voice. How does it sound?', false);
  $('speed').oninput = () => setSpeed($('speed').value);
  $('slowerBtn').onclick = () => setSpeed(state.speed - 1);
  $('fasterBtn').onclick = () => setSpeed(state.speed + 1);
  $('speedNum').onchange = () => setSpeed($('speedNum').value);
  $('speedNum').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setSpeed($('speedNum').value); $('speedNum').blur(); } });
  $('smallerBtn').onclick = () => { state.fs = Math.max(16, state.fs - 2); applyFs(); };
  $('biggerBtn').onclick = () => { state.fs = Math.min(40, state.fs + 2); applyFs(); };
  $('clearAfter').onchange = () => { state.clearAfter = $('clearAfter').checked; store.set('clearAfter', state.clearAfter); };
  $('addVoiceBtn').onclick = () => $('voiceFiles').click();
  $('voiceFiles').onchange = (e) => { addVoiceFiles(e.target.files); e.target.value = ''; };

  document.addEventListener('pointerdown', unlockAudio, { once: true });
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { renderVoices(); $('voiceName').textContent = voiceLabel(state.voice); };

  renderPhrases(); renderHistory();
  refreshDownloaded().catch(() => {}).then(() => {
    if (!isUsable(state.voice)) state.voice = bestVoice();
    selectVoice(state.voice);
    call({ type: 'warmup' }).catch(() => {});
  });

  if (!ANDROID && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('sw', e));
}
init();
