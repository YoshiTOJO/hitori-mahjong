// The human seat: works out which moves the rules allow and asks the view.

import { Majiang } from './vendor/majiang.js';

const DIR = ['', '+', '=', '-'];

export class HumanPlayer extends Majiang.Player {
  constructor(view) {
    super();
    this.ui = view;
    this.active = true;   // set false when the game is abandoned
  }

  _reply(cb, reply) {
    if (!this.active) return;
    this.ui.clearPrompt();
    cb(reply);
  }

  action_kaiju() { this._callback(); }
  action_qipai() { this._callback(); }

  action_zimo(zimo, gangzimo) {
    const cb = this._callback;
    if (zimo.l !== this._menfeng) return cb();
    const sp = this.shoupai;
    this._turn(cb, {
      dapai: this.get_dapai(sp) || [],
      hule: this.allow_hule(sp, null, gangzimo),
      gang: this.get_gang_mianzi(sp) || [],
      lizhi: this.allow_lizhi(sp) || [],
      pingju: this.allow_pingju(sp),
      riichi: sp.lizhi,
    });
  }

  action_fulou(fulou) {
    const cb = this._callback;
    if (fulou.l !== this._menfeng) return cb();
    if (/^[mpsz]\d{4}/.test(fulou.m)) return cb();      // open kan: a replacement draw follows
    this._turn(cb, { dapai: this.get_dapai(this.shoupai) || [], hule: false, gang: [], lizhi: [], pingju: false, riichi: false });
  }

  action_dapai(dapai) {
    const cb = this._callback;
    if (dapai.l === this._menfeng) return cb();
    const sp = this.shoupai;
    const p = dapai.p.slice(0, 2) + DIR[(4 + dapai.l - this._menfeng) % 4];
    this._react(cb, {
      hule: this.allow_hule(sp, p),
      gang: this.get_gang_mianzi(sp, p) || [],
      peng: this.get_peng_mianzi(sp, p) || [],
      chi: this.get_chi_mianzi(sp, p) || [],
    });
  }

  action_gang(gang) {
    const cb = this._callback;
    if (gang.l === this._menfeng) return cb();
    if (/^[mpsz]\d{4}$/.test(gang.m)) return cb();      // concealed kan cannot be robbed
    const p = gang.m[0] + gang.m.slice(-1) + DIR[(4 + gang.l - this._menfeng) % 4];
    this._react(cb, { hule: this.allow_hule(this.shoupai, p, true), gang: [], peng: [], chi: [] });
  }

  action_hule() { const cb = this._callback; this.ui.waitNext(() => this.active && cb()); }
  action_pingju() { const cb = this._callback; this.ui.waitNext(() => this.active && cb()); }
  action_jieju() { const cb = this._callback; this.ui.waitNext(() => this.active && cb()); }

  // ---- my turn ------------------------------------------------------------

  _turn(cb, o) {
    const ui = this.ui;
    const base = () => {
      const buttons = [];
      if (o.hule) buttons.push({ label: 'ツモ', cls: 'win', run: () => this._reply(cb, { hule: '-' }) });
      if (o.lizhi.length) buttons.push({ label: 'リーチ', cls: 'riichi', run: riichiMode });
      if (o.gang.length) buttons.push({ label: 'カン', cls: 'call', run: () => this._pick('カンする牌', o.gang, m => this._reply(cb, { gang: m }), base) });
      if (o.pingju) buttons.push({ label: '九種九牌で流す', cls: 'wide', run: () => this._reply(cb, { daopai: '-' }) });
      if (o.riichi && buttons.length) {
        buttons.push({ label: 'スキップ', cls: 'ghost', run: () => this._reply(cb, { dapai: o.dapai[o.dapai.length - 1] }) });
      }
      ui.prompt({
        allowed: o.riichi ? [] : o.dapai,
        onDiscard: (key) => this._reply(cb, { dapai: key }),
        buttons,
        hint: o.riichi ? 'リーチ中' : this.ui.settings.tap === 1 ? '捨てる牌をタップ' : '捨てる牌を選んで、もう一度タップ',
      });
    };
    const riichiMode = () => {
      ui.prompt({
        allowed: o.lizhi,
        onDiscard: (key) => this._reply(cb, { dapai: key + '*' }),
        buttons: [{ label: 'やめる', cls: 'ghost', run: base }],
        hint: 'リーチして捨てる牌を選んでください',
      });
    };
    // After riichi with nothing to decide, the drawn tile is discarded automatically.
    if (o.riichi && !o.hule && !o.gang.length) {
      ui.prompt({ allowed: [], buttons: [], hint: 'リーチ中' });
      setTimeout(() => this._reply(cb, { dapai: o.dapai[o.dapai.length - 1] }), 600);
      return;
    }
    base();
  }

  // ---- someone else's discard --------------------------------------------

  _react(cb, o) {
    if (!o.hule && !o.gang.length && !o.peng.length && !o.chi.length) return cb();
    const base = () => {
      const buttons = [];
      if (o.hule) buttons.push({ label: 'ロン', cls: 'win', run: () => this._reply(cb, { hule: '-' }) });
      if (o.peng.length) buttons.push({ label: 'ポン', cls: 'call', run: () => this._pick('ポンの組み合わせ', o.peng, m => this._reply(cb, { fulou: m }), base) });
      if (o.chi.length) buttons.push({ label: 'チー', cls: 'call', run: () => this._pick('チーの組み合わせ', o.chi, m => this._reply(cb, { fulou: m }), base) });
      if (o.gang.length) buttons.push({ label: 'カン', cls: 'call', run: () => this._reply(cb, { fulou: o.gang[0] }) });
      buttons.push({ label: 'スキップ', cls: 'ghost', run: () => this._reply(cb, {}) });
      this.ui.prompt({ allowed: [], buttons, hint: '鳴きますか？' });
    };
    base();
  }

  _pick(title, list, onPick, back) {
    if (list.length === 1) return onPick(list[0]);
    this.ui.choose(title, list, onPick, back);
  }
}
