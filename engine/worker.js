// Web Worker that owns the Mikiri engine (WebAssembly) and the model weights.
// One model, one session per bot seat. All inference stays off the page's main thread.
//
// Messages in:
//   { type:'init', wasmUrl, jsonUrl, modelParts:[{url, bytes}, ...] }
//   { type:'open', id, seat, bot, eastOnly, topK }
//   { type:'feed', id, seat, events:[...], want:bool }
//   { type:'closeAll', id }
// Messages out:
//   { type:'progress', loaded, total }
//   { type:'ready' } | { type:'fatal', error }
//   { type:'result', id, seat, result, error }

/* global MikiriModule, importScripts */
importScripts('mikiri.js');

let M = null;
let model = 0;
const sessions = [0, 0, 0, 0];
const dead = [null, null, null, null];
const queues = [[], [], [], []];
let pumping = false;

function cstr(s) {
  const n = M.lengthBytesUTF8(s) + 1;
  const p = M._malloc(n);
  M.stringToUTF8(s, p, n);
  return p;
}

function lastError() {
  const p = M._mikiri_last_error();
  return p ? M.UTF8ToString(p) : 'mikiri: call failed';
}

async function fetchBytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('cannot load ' + url + ' (' + r.status + ')');
  return new Uint8Array(await r.arrayBuffer());
}

async function init(msg) {
  const [wasmBinary, json] = await Promise.all([
    fetchBytes(msg.wasmUrl),
    fetch(msg.jsonUrl).then(r => {
      if (!r.ok) throw new Error('cannot load ' + msg.jsonUrl);
      return r.text();
    }),
  ]);
  M = await MikiriModule({ wasmBinary, mikiriJson: json });

  // The weights are shipped as WebAssembly "data modules": each part is a tiny module
  // whose memory holds one slice of the weight file. Each slice is written into the
  // engine's virtual file system as it arrives; the engine then reads the file straight
  // into its own storage, so the WebAssembly heap never holds a second copy.
  const total = msg.modelParts.reduce((n, p) => n + p.bytes, 0);
  const path = '/model.safetensors';
  M.FS.writeFile(path, new Uint8Array(0));
  M.FS.truncate(path, total);
  const stream = M.FS.open(path, 'r+');
  let loaded = 0, offset = 0;
  for (const part of msg.modelParts) {
    const r = await fetch(part.url);
    if (!r.ok) throw new Error('cannot load ' + part.url + ' (' + r.status + ')');
    let bytes;
    if (r.body && r.body.getReader) {
      const reader = r.body.getReader();
      const chunks = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        n += value.length;
        postMessage({ type: 'progress', loaded: Math.min(total, loaded + n), total });
      }
      bytes = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) { bytes.set(c, o); o += c.length; }
    } else {
      bytes = new Uint8Array(await r.arrayBuffer());
    }
    const { instance } = await WebAssembly.instantiate(bytes);
    const slice = new Uint8Array(instance.exports.memory.buffer, 0, part.bytes);
    M.FS.write(stream, slice, 0, part.bytes, offset);
    offset += part.bytes;
    loaded += part.bytes;
    postMessage({ type: 'progress', loaded, total });
  }
  M.FS.close(stream);
  const cpath = cstr(path);
  model = M._mikiri_model_load_file(cpath);
  M._free(cpath);
  M.FS.unlink(path);
  if (!model) throw new Error(lastError());
}

function openSession(seat, bot, eastOnly, topK) {
  if (sessions[seat]) M._mikiri_session_destroy(sessions[seat]);
  const b = cstr(bot);
  sessions[seat] = M._mikiri_session_create_v2(model, seat, eastOnly ? 1 : 0, b, topK || 8);
  M._free(b);
  dead[seat] = null;
  queues[seat].length = 0;
  if (!sessions[seat]) throw new Error(lastError());
}

function feed(seat, events) {
  if (dead[seat]) throw new Error(dead[seat]);
  if (!sessions[seat]) throw new Error('no session for seat ' + seat);
  const p = cstr(JSON.stringify(events));
  const r = M._mikiri_session_feed_json(sessions[seat], p, 0);
  M._free(p);
  if (!r) {
    dead[seat] = lastError();
    throw new Error(dead[seat]);
  }
  return JSON.parse(M.UTF8ToString(r));
}

// A seat that is waiting for a decision goes first; background catch-up
// for the other seats is done in small batches in between.
function pickSeat() {
  let best = -1, bestId = Infinity;
  for (let s = 0; s < 4; s++) {
    const j = queues[s].find(x => x.want);
    if (j && j.id < bestId) { best = s; bestId = j.id; }
  }
  if (best >= 0) return best;
  for (let s = 0; s < 4; s++) {
    if (queues[s].length && queues[s][0].id < bestId) { best = s; bestId = queues[s][0].id; }
  }
  return best;
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const s = pickSeat();
      if (s < 0) break;
      const q = queues[s];
      const w = q.findIndex(x => x.want);
      const jobs = q.splice(0, w >= 0 ? w + 1 : Math.min(q.length, 2));
      const events = [];
      for (const j of jobs) events.push(...j.events);
      let result = null, error = null;
      const t0 = Date.now();
      try {
        result = events.length ? feed(s, events) : null;
      } catch (e) {
        error = String((e && e.message) || e);
      }
      const last = jobs[jobs.length - 1];
      for (const j of jobs) {
        if (j.want || error) {
          postMessage({ type: 'result', id: j.id, seat: s, error,
                        result: j === last ? result : null, ms: Date.now() - t0 });
        }
      }
      // Let newly arrived messages in before the next batch.
      await new Promise(r => setTimeout(r, 0));
    }
  } finally {
    pumping = false;
  }
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      await init(msg);
      postMessage({ type: 'ready' });
    } else if (msg.type === 'open') {
      openSession(msg.seat, msg.bot, msg.eastOnly, msg.topK);
      postMessage({ type: 'result', id: msg.id, seat: msg.seat, result: true, error: null });
    } else if (msg.type === 'feed') {
      queues[msg.seat].push(msg);
      pump();
    } else if (msg.type === 'closeAll') {
      for (let s = 0; s < 4; s++) {
        queues[s].length = 0;
        if (sessions[s]) { M._mikiri_session_destroy(sessions[s]); sessions[s] = 0; }
      }
      postMessage({ type: 'result', id: msg.id, result: true, error: null });
    }
  } catch (err) {
    const error = String((err && err.message) || err);
    if (msg.type === 'init') postMessage({ type: 'fatal', error });
    else postMessage({ type: 'result', id: msg.id, seat: msg.seat, result: null, error });
  }
};
