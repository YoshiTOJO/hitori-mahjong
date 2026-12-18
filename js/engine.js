// Main-thread handle on the engine workers.
//
// Each worker holds its own copy of the model (about 100 MB of memory) and runs on
// its own CPU core, so with three workers the three bots think in parallel.
// The first worker makes the engine usable; the others load afterwards in the
// background and are used from the next game on.

export class BotEngine {
  // makeWorker: () => Worker (or anything with postMessage / onmessage)
  // count: how many workers to aim for (1..3)
  constructor(makeWorker, count = 1) {
    this.makeWorker = makeWorker;
    this.count = Math.max(1, Math.min(3, count));
    this.workers = [];          // { worker, ready }
    this.seatWorker = {};       // seat -> worker entry
    this.nextId = 1;
    this.pending = new Map();
    this.onProgress = null;     // (loadedBytes, totalBytes) for the first worker
    this.onWorkers = null;      // (readyCount, wantedCount)
    this.gen = 0;               // game generation: raised by closeAll()
  }

  get readyCount() { return this.workers.filter(w => w.ready).length; }

  // Resolves when the first worker is ready. Further workers are started one at
  // a time afterwards (their downloads come from the browser cache).
  init(opts) {
    this.opts = opts;
    return this._spawn(true).then(() => {
      this._spawnRest();
    });
  }

  async _spawnRest() {
    while (this.workers.length < this.count) {
      try {
        await this._spawn(false);
      } catch (e) {
        break;   // not enough memory or similar: stay with what we have
      }
    }
  }

  _spawn(first) {
    return new Promise((resolve, reject) => {
      let entry;
      try {
        entry = { worker: this.makeWorker(), ready: false };
      } catch (e) {
        reject(e);
        return;
      }
      const fail = (err) => {
        entry.dead = true;
        const i = this.workers.indexOf(entry);
        if (i >= 0) this.workers.splice(i, 1);
        for (const [id, p] of this.pending) {
          if (p.entry === entry) { this.pending.delete(id); p.reject(err); }
        }
        reject(err);
      };
      entry.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') {
          if (first && this.onProgress) this.onProgress(m.loaded, m.total);
        } else if (m.type === 'ready') {
          entry.ready = true;
          if (this.onWorkers) this.onWorkers(this.readyCount, this.count);
          resolve();
        } else if (m.type === 'fatal') {
          fail(new Error(m.error));
        } else if (m.type === 'result') {
          const p = this.pending.get(m.id);
          if (!p) return;
          this.pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error));
          else p.resolve(m.result);
        }
      };
      entry.worker.onerror = (e) => {
        fail(new Error('engine worker failed: ' + ((e && e.message) || 'unknown error')));
      };
      this.workers.push(entry);
      entry.worker.postMessage(Object.assign({ type: 'init' }, this.opts));
    });
  }

  _call(entry, msg, expectReply) {
    const id = this.nextId++;
    msg.id = id;
    let promise = null;
    if (expectReply) {
      promise = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, entry }));
    }
    entry.worker.postMessage(msg);
    return promise;
  }

  // Open a session for a bot seat. Seats are spread over the workers that are ready.
  open(seat, bot, eastOnly, topK = 12) {
    const ready = this.workers.filter(w => w.ready);
    if (!ready.length) return Promise.reject(new Error('engine not ready'));
    const entry = ready[Object.keys(this.seatWorker).length % ready.length];
    this.seatWorker[seat] = entry;
    return this._call(entry, { type: 'open', seat, bot, eastOnly, topK }, true);
  }

  // Send game events for one seat. With want=true the promise resolves with the
  // engine's decision after the last event; otherwise the events are processed in
  // the background and nothing is awaited.
  feed(seat, events, want, gen = this.gen) {
    // Bots of a game that has been abandoned must not reach the new game's sessions.
    if (gen !== this.gen) {
      const err = new Error('stale game');
      err.stale = true;
      return Promise.reject(err);
    }
    const entry = this.seatWorker[seat];
    if (!entry) return Promise.reject(new Error('no session for seat ' + seat));
    if (entry.dead) return Promise.reject(new Error('engine worker stopped'));
    if (!events.length && !want) return Promise.resolve(null);
    const p = this._call(entry, { type: 'feed', seat, events, want: !!want }, !!want);
    return p || Promise.resolve(null);
  }

  closeAll() {
    this.gen++;
    this.seatWorker = {};
    return Promise.all(this.workers.filter(w => w.ready)
      .map(w => this._call(w, { type: 'closeAll' }, true)));
  }
}
