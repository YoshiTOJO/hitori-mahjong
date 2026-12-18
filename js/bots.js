// A bot seat. It always runs the lightweight heuristic AI (majiang-ai) so there is
// a legal move ready at every step. When a Mikiri engine is attached, the same game
// events are also sent to the neural network as MJAI, and its move is used instead.

import { Majiang, AI } from './vendor/majiang.js';
import { toMjai, fromMjai, tilesOf, plain, parseMeld, meldOffset, sameTiles } from './mjai.js';

const WIND = 'ESWN';
const DIR = ['', '+', '=', '-'];

export class BotPlayer extends AI {
  // opts.engine  - BotEngine or null (null = heuristic AI only)
  // opts.soften  - true: sometimes take a lower-ranked discard ("ゆるめ")
  constructor(opts = {}) {
    super();
    this.engine = opts.engine || null;
    this.soften = !!opts.soften;
    this.random = opts.random || Math.random;
    this.onEngineError = opts.onEngineError || null;
    this.timeoutMs = opts.timeoutMs || 30000;
    this.gen = this.engine ? this.engine.gen : 0;
    this.stats = { decisions: 0, engine: 0, fallback: 0, mismatch: [] };
    this._out = [];
    this._broken = false;
    this._reachPending = null;
    this._ended = false;
  }

  get usesEngine() { return !!this.engine && !this._broken; }

  // ---- plumbing ----------------------------------------------------------

  // Run the heuristic AI's handler and capture the reply it would give.
  _ai(method, ...args) {
    const cb = this._callback;
    let reply;
    this._callback = (r) => { reply = r; };
    super[method](...args);
    this._callback = cb;
    return { cb, reply };
  }

  _seat(l) { return this._model.player_id[l]; }

  _push(ev) { if (this.usesEngine) this._out.push(ev); }

  _flush(want) {
    const events = this._out;
    this._out = [];
    if (!this.usesEngine) return Promise.resolve(null);
    return this.engine.feed(this._id, events, want, this.gen).catch((err) => {
      this._broken = true;
      if (this.onEngineError && !err.stale) this.onEngineError(this._id, err);
      return null;
    });
  }

  _accept() {
    if (this._reachPending != null) {
      this._push({ type: 'reach_accepted', actor: this._reachPending });
      this._reachPending = null;
    }
  }

  // ---- game events -------------------------------------------------------

  action_kaiju(kaiju) {
    const { cb } = this._ai('action_kaiju', kaiju);
    this._push({ type: 'start_game', id: this._id });
    this._flush(false);
    cb();
  }

  action_qipai(qipai) {
    const { cb } = this._ai('action_qipai', qipai);
    this._reachPending = null;
    this._ended = false;
    const scores = [], tehais = [];
    for (let l = 0; l < 4; l++) {
      const id = this._seat(l);
      scores[id] = qipai.defen[l];
      tehais[id] = l === this._menfeng ? tilesOf(qipai.shoupai[l]).map(toMjai)
                                       : Array(13).fill('?');
    }
    this._push({
      type: 'start_kyoku',
      bakaze: WIND[qipai.zhuangfeng],
      dora_marker: toMjai(qipai.baopai),
      kyoku: qipai.jushu + 1,
      honba: qipai.changbang,
      kyotaku: qipai.lizhibang,
      oya: this._seat(0),
      scores, tehais,
    });
    this._flush(false);
    cb();
  }

  action_zimo(zimo, gangzimo) {
    const mine = zimo.l === this._menfeng;
    const options = mine ? {
      dapai: this.get_dapai(this.shoupai) || [],
      hule: this.allow_hule(this.shoupai, null, gangzimo),
      gang: this.get_gang_mianzi(this.shoupai) || [],
      lizhi: this.allow_lizhi(this.shoupai) || [],
      pingju: this.allow_pingju(this.shoupai),
    } : null;
    const { cb, reply } = this._ai('action_zimo', zimo, gangzimo);
    this._accept();
    this._push({ type: 'tsumo', actor: this._seat(zimo.l), pai: mine ? toMjai(zimo.p) : '?' });
    if (!mine) { this._flush(false); return cb(reply); }
    this._decide('turn', options, reply, cb);
  }

  action_dapai(dapai) {
    const mine = dapai.l === this._menfeng;
    let options = null;
    if (!mine) {
      const p = dapai.p.slice(0, 2) + DIR[(4 + dapai.l - this._menfeng) % 4];
      options = {
        hule: this.allow_hule(this.shoupai, p),
        gang: this.get_gang_mianzi(this.shoupai, p) || [],
        peng: this.get_peng_mianzi(this.shoupai, p) || [],
        chi: this.get_chi_mianzi(this.shoupai, p) || [],
      };
    }
    const { cb, reply } = this._ai('action_dapai', dapai);
    const actor = this._seat(dapai.l);
    if (dapai.p.slice(-1) === '*') {
      if (!mine) this._push({ type: 'reach', actor });   // our own was echoed already
      this._reachPending = actor;
    }
    this._push({ type: 'dahai', actor, pai: toMjai(dapai.p), tsumogiri: dapai.p.includes('_') });
    if (mine) { this._flush(false); return cb(reply); }
    const any = options.hule || options.gang.length || options.peng.length || options.chi.length;
    if (!any) { this._flush(false); return cb(reply); }
    this._decide('react', options, reply, cb);
  }

  action_fulou(fulou) {
    const mine = fulou.l === this._menfeng;
    const m = parseMeld(fulou.m);
    const options = mine && m.kind !== 'daiminkan'
      ? { dapai: this.get_dapai(this.shoupai) || [], hule: false, gang: [], lizhi: [], pingju: false }
      : null;
    const { cb, reply } = this._ai('action_fulou', fulou);
    this._accept();
    this._push({
      type: m.kind,
      actor: this._seat(fulou.l),
      target: this._seat((fulou.l + meldOffset(m.dir)) % 4),
      pai: toMjai(m.called),
      consumed: m.consumed.map(toMjai),
    });
    if (!options) { this._flush(false); return cb(reply); }
    this._decide('turn', options, reply, cb);
  }

  action_gang(gang) {
    const mine = gang.l === this._menfeng;
    const m = parseMeld(gang.m);
    let options = null;
    if (!mine && m.kind === 'kakan') {
      const p = gang.m[0] + gang.m.slice(-1) + DIR[(4 + gang.l - this._menfeng) % 4];
      if (this.allow_hule(this.shoupai, p, true)) {
        options = { hule: true, gang: [], peng: [], chi: [] };
      }
    }
    const { cb, reply } = this._ai('action_gang', gang);
    const actor = this._seat(gang.l);
    if (m.kind === 'ankan') {
      this._push({ type: 'ankan', actor, consumed: m.consumed.map(toMjai) });
    } else {
      this._push({ type: 'kakan', actor, pai: toMjai(m.added), consumed: m.consumed.map(toMjai) });
    }
    if (!options) { this._flush(false); return cb(reply); }
    this._decide('react', options, reply, cb);
  }

  kaigang(kaigang) {
    super.kaigang(kaigang);
    this._push({ type: 'dora', dora_marker: toMjai(kaigang.baopai) });
    this._flush(false);
  }

  action_hule(hule) {
    const { cb } = this._ai('action_hule', hule);
    this._endHand();
    cb();
  }

  action_pingju(pingju) {
    const { cb } = this._ai('action_pingju', pingju);
    if (!/^三家和/.test(pingju.name)) this._accept();
    this._endHand();
    cb();
  }

  action_jieju(jieju) {
    const { cb } = this._ai('action_jieju', jieju);
    this._push({ type: 'end_game' });
    this._flush(false);
    cb();
  }

  _endHand() {
    if (this._ended) return;
    this._ended = true;
    this._reachPending = null;
    this._push({ type: 'end_kyoku' });
    this._flush(false);
  }

  // ---- decisions ---------------------------------------------------------

  _decide(kind, options, aiReply, cb) {
    this.stats.decisions++;
    if (!this.usesEngine) {
      this.stats.fallback++;
      return cb(aiReply);
    }
    // If the engine does not answer in time, play the heuristic AI's move
    // and stop using the engine for this seat, so the game never hangs.
    const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), this.timeoutMs));
    Promise.race([this._flush(true), timeout]).then((res) => {
      if (res === 'timeout') {
        this._broken = true;
        if (this.onEngineError && this.gen === this.engine.gen) this.onEngineError(this._id, new Error('engine timed out'));
        res = null;
      }
      let reply = res ? this._pick(kind, options, res) : null;
      if (reply) {
        this.stats.engine++;
      } else {
        this.stats.fallback++;
        if (res) this.stats.mismatch.push({ kind, options, top: (res.top_k || []).slice(0, 3) });
        reply = aiReply;
      }
      // Our own riichi: tell the engine the declaration went out.
      if (reply && reply.dapai && reply.dapai.slice(-1) === '*') {
        this._push({ type: 'reach', actor: this._id });
      }
      cb(reply);
    });
  }

  // Take the engine's best-ranked move that the table rules accept.
  _pick(kind, options, res) {
    if (!res.acted || !res.top_k || !res.top_k.length) {
      return kind === 'react' ? {} : null;
    }
    const cands = res.top_k.filter(c => c.mjai);
    const order = this.soften && kind === 'turn' ? this._softened(cands) : cands;
    for (const c of order) {
      const r = kind === 'turn' ? this._turnReply(c.mjai, options)
                                : this._reactReply(c.mjai, options);
      if (r) return r;
    }
    return null;
  }

  // "ゆるめ": when the best move is an ordinary discard, choose among the plausible
  // discards (at least 2% likely) with flattened odds instead of always the best.
  _softened(cands) {
    if (cands[0].mjai.type !== 'dahai') return cands;
    const pool = cands.filter(c => c.mjai.type === 'dahai' && c.prob >= 0.02);
    if (pool.length < 2) return cands;
    const w = pool.map(c => Math.pow(c.prob, 1 / 2.5));
    let x = this.random() * w.reduce((a, b) => a + b, 0);
    let chosen = pool[pool.length - 1];
    for (let i = 0; i < pool.length; i++) {
      x -= w[i];
      if (x <= 0) { chosen = pool[i]; break; }
    }
    return [chosen, ...cands.filter(c => c !== chosen)];
  }

  _discardOf(ev, list) {
    const p = fromMjai(ev.pai);
    const first = ev.tsumogiri ? p + '_' : p;
    const second = ev.tsumogiri ? p : p + '_';
    if (list.includes(first)) return first;
    if (list.includes(second)) return second;
    return null;
  }

  _turnReply(ev, o) {
    switch (ev.type) {
      case 'dahai': {
        const p = this._discardOf(ev, o.dapai);
        return p ? { dapai: p } : null;
      }
      case 'reach_dahai': {
        const p = this._discardOf(ev, o.lizhi);
        return p ? { dapai: p + '*' } : null;
      }
      case 'hora':
        return o.hule ? { hule: '-' } : null;
      case 'ankan': {
        const t = plain(fromMjai(ev.consumed[0]));
        const m = o.gang.find(g => /^[mpsz]\d{4}$/.test(g) && plain(g.slice(0, 2)) === t);
        return m ? { gang: m } : null;
      }
      case 'kakan': {
        const t = plain(fromMjai(ev.pai));
        const m = o.gang.find(g => !/^[mpsz]\d{4}$/.test(g) && plain(g.slice(0, 2)) === t);
        return m ? { gang: m } : null;
      }
      case 'ryukyoku':
        return o.pingju ? { daopai: '-' } : null;
      default:
        return null;
    }
  }

  _reactReply(ev, o) {
    const match = (list) => {
      const want = ev.consumed.map(fromMjai);
      return list.find(m => sameTiles(parseMeld(m).consumed, want));
    };
    switch (ev.type) {
      case 'none':
        return {};
      case 'hora':
        return o.hule ? { hule: '-' } : null;
      case 'pon': {
        const m = match(o.peng);
        return m ? { fulou: m } : null;
      }
      case 'chi': {
        const m = match(o.chi);
        return m ? { fulou: m } : null;
      }
      case 'daiminkan':
        return o.gang.length ? { fulou: o.gang[0] } : null;
      default:
        return null;
    }
  }
}

export { Majiang };
