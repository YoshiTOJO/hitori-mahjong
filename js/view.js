// Draws the table from the game model and handles the player's taps.
// The game calls redraw() / update() / say() / summary(); the human player
// calls prompt() and choose() when a decision is needed.

import { parseMeld } from './mjai.js';

const WIND = ['東', '南', '西', '北'];
const NAMES = ['あなた', '下家', '対面', '上家'];
const SAY = { zimo: 'ツモ', rong: 'ロン', lizhi: 'リーチ', peng: 'ポン', chi: 'チー', gang: 'カン' };

const $ = (id) => document.getElementById(id);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const TILE_NAMES = {
  m: '萬', p: '筒', s: '索',
  z: ['', '東', '南', '西', '北', '白', '發', '中'],
};
function tileLabel(p) {
  if (p[0] === 'z') return TILE_NAMES.z[+p[1]];
  return (p[1] === '0' ? '赤5' : p[1]) + TILE_NAMES[p[0]];
}

export function tileEl(p, tag = 'div') {
  const e = el(tag, 'tile');
  if (!p || p === '_') e.classList.add('back');
  else {
    e.classList.add('t-' + p.slice(0, 2));
    e.setAttribute('aria-label', tileLabel(p));
  }
  return e;
}

function sideEl(...tiles) {
  const s = el('div', 'slot-side' + (tiles.length > 1 ? ' stack' : ''));
  for (const p of tiles) s.append(tileEl(p));
  return s;
}

export function meldEl(m) {
  const box = el('div', 'meld');
  const k = parseMeld(m);
  if (k.kind === 'ankan') {
    const t = k.consumed;
    box.append(tileEl('_'), tileEl(t[0]), tileEl(t[1]), tileEl('_'));
    return box;
  }
  // The tile taken from another player lies sideways, on the side it came from:
  // left = from the left-hand player, middle = from across, right = from the right.
  const own = k.consumed.map((p) => tileEl(p));
  const called = k.kind === 'kakan' ? sideEl(k.called, k.added) : sideEl(k.called);
  if (k.kind === 'kakan') own.pop();
  const at = k.dir === '-' ? 0 : k.dir === '=' ? 1 : own.length;
  own.splice(at, 0, called);
  box.append(...own);
  return box;
}

// Concealed tiles of a hand, sorted, with the drawn tile separate.
export function handTiles(shoupai) {
  const zimo = shoupai._zimo && shoupai._zimo.length <= 2 ? shoupai._zimo : null;
  const tiles = [];
  for (const s of ['m', 'p', 's', 'z']) {
    const bp = shoupai._bingpai[s];
    let red = s === 'z' ? 0 : bp[0];
    for (let n = 1; n < bp.length; n++) {
      let count = bp[n];
      if (zimo) {
        if (s + n === zimo) count--;
        if (n === 5 && s + '0' === zimo) { count--; red--; }
      }
      for (let i = 0; i < count; i++) {
        if (n === 5 && red > 0) { tiles.push(s + '0'); red--; }
        else tiles.push(s + n);
      }
    }
  }
  return { tiles, zimo };
}

function handShow(paistr, Majiang) {
  const sp = Majiang.Shoupai.fromString(paistr);
  const { tiles, zimo } = handTiles(sp);
  const row = el('div', 'row');
  const hand = el('div', 'hand-show');
  for (const p of tiles) hand.append(tileEl(p));
  if (zimo) { hand.append(el('div', 'gap'), tileEl(zimo)); }
  row.append(hand);
  if (sp._fulou.length) {
    const melds = el('div', 'melds');
    for (const m of sp._fulou) melds.append(meldEl(m));
    row.append(melds);
  }
  return row;
}

function limitName(h) {
  if (h.damanguan) return h.damanguan > 1 ? `${h.damanguan}倍役満` : '役満';
  const f = h.fanshu, fu = h.fu;
  if (f >= 13) return '数え役満';
  if (f >= 11) return '三倍満';
  if (f >= 8) return '倍満';
  if (f >= 6) return '跳満';
  if (f >= 5 || (f === 4 && fu >= 40) || (f === 3 && fu >= 70)) return '満貫';
  return '';
}

export class TableView {
  constructor(Majiang, settings) {
    this.Majiang = Majiang;
    this.settings = settings;
    this.game = null;
    this.me = 0;               // player id of the human
    this.promptState = null;   // current hand prompt
    this.picked = null;
    this.onNext = null;        // continuation for the result dialog
    this.nextArmed = false;
    this.lastDiscard = null;   // seat wind index of the latest discard
    this.botLabel = '';
    this.handBefore = [null, null, null, null]; // concealed tiles (sorted) when each seat last drew or called
    this.lastSlot = [null, null, null, null];   // index in that hand of the last 手出し
  }

  get tedashiOn() { return this.settings.tedashi === 'on'; }

  attach(game) {
    this.game = game;
    game.view = this;
  }

  get model() { return this.game.model; }

  // screen position (0 bottom, 1 right, 2 top, 3 left) -> seat wind index
  _l(pos) { return this.model.player_id.indexOf((this.me + pos) % 4); }

  // ---- hooks called by the game ----------------------------------------

  kaiju() { this.closeDialog(); this.clearSay(); }

  // Hide the big ポン/チー/ロン call-outs. A call-out left with its animation class
  // would replay when the table is shown again, e.g. at the start of the next game.
  clearSay() {
    for (let pos = 0; pos < 4; pos++) {
      const box = $('say-' + pos);
      box.classList.remove('show');
      box.textContent = '';
    }
  }

  redraw() {
    this.clearSay();
    this.lastDiscard = null;
    this.handBefore = [null, null, null, null];
    this.lastSlot = [null, null, null, null];
    this.clearPrompt();
    this.closeDialog();
    this.render();
  }

  update(paipu) {
    if (!paipu) { this.render(); return; }
    if (paipu.dapai) {
      this.lastDiscard = paipu.dapai.l;
      this._noteDiscard(paipu.dapai);
    }
    const drew = paipu.zimo || paipu.gangzimo || paipu.fulou;
    if (drew) this.handBefore[drew.l] = handTiles(this.model.shoupai[drew.l]).tiles;
    if (paipu.fulou) this.lastDiscard = null;
    this.render();
    if (paipu.hule) this.showHule(paipu.hule);
    if (paipu.pingju) this.showPingju(paipu.pingju);
  }

  // Where in the (sorted) hand did a 手出し come from? A player at a real table
  // sees this too: the gap the tile leaves in a sorted hand.
  _noteDiscard(d) {
    if (d.p.includes('_')) return;               // ツモ切り: hand untouched
    const before = this.handBefore[d.l];
    if (!before) return;
    const p = d.p.slice(0, 2);
    let i = before.indexOf(p);
    if (i < 0) {
      const plainP = p[0] + (p[1] === '0' ? '5' : p[1]);
      i = before.findIndex(t => t[0] + (t[1] === '0' ? '5' : t[1]) === plainP);
    }
    if (i >= 0) this.lastSlot[d.l] = i;
  }

  say(name, l) {
    const pos = (this.model.player_id[l] - this.me + 4) % 4;
    const box = $('say-' + pos);
    box.textContent = SAY[name] || name;
    box.classList.remove('show');
    void box.offsetWidth;
    box.classList.add('show');
    box.addEventListener('animationend', () => box.classList.remove('show'), { once: true });
  }

  summary(paipu) { this.showSummary(paipu); }

  // ---- drawing ----------------------------------------------------------

  render() {
    const model = this.model;
    if (!model.shoupai.length) return;
    for (let pos = 0; pos < 4; pos++) {
      const l = this._l(pos);
      this._plate(pos, l);
      this._river(pos, l);
      if (pos !== 0) { this._melds(pos, l); this._backs(pos, l); }
    }
    this._info();
    this._hand();
  }

  _plate(pos, l) {
    const model = this.model;
    const id = model.player_id[l];
    const plate = $('plate-' + pos);
    plate.replaceChildren();
    plate.classList.toggle('turn', model.lunban === l);
    const wind = el('div', 'wind' + (l === 0 ? ' east' : ''), WIND[l]);
    plate.append(wind, el('div', 'name', NAMES[pos]));
    if (model.shoupai[l].lizhi) plate.append(el('div', 'tag', 'リーチ'));
    plate.append(el('div', 'score', String(model.defen[id])));
  }

  _backs(pos, l) {
    const box = $('backs-' + pos);
    box.replaceChildren();
    if (!this.tedashiOn) return;
    const sp = this.model.shoupai[l];
    const { tiles, zimo } = handTiles(sp);
    const n = tiles.length;
    const slot = this.lastSlot[l];
    for (let i = 0; i < n; i++) {
      box.append(el('div', 'bk' + (i === Math.min(slot ?? -1, n - 1) && slot != null ? ' hit' : '')));
    }
    if (zimo) {
      const d = el('div', 'bk');
      d.style.marginLeft = '6px';
      box.append(d);
    }
    box.setAttribute('aria-label', `${NAMES[pos]}の手牌 ${n + (zimo ? 1 : 0)}枚`);
  }

  _river(pos, l) {
    const box = $('river-' + pos);
    box.replaceChildren();
    const pai = this.model.he[l]._pai;
    let sideways = false;
    let lastNode = null;
    for (const raw of pai) {
      if (raw.includes('*')) sideways = true;
      if (/[+=-]$/.test(raw)) continue;          // taken by another player
      const p = raw.slice(0, 2);
      const node = sideways ? sideEl(p) : tileEl(p);
      sideways = false;
      if (this.tedashiOn && raw.includes('_')) {
        (node.classList.contains('tile') ? node : node.firstChild).append(el('span', 'bd', 'ツ'));
      }
      box.append(node);
      lastNode = node;
    }
    if (lastNode && this.lastDiscard === l) lastNode.classList.add('last');
  }

  _melds(pos, l) {
    const box = $('melds-' + pos);
    box.replaceChildren();
    for (const m of this.model.shoupai[l]._fulou) box.append(meldEl(m));
    // Draw opponents' melds large, and shrink them only if they would not fit
    // (four melds, or several kans).
    let tw = pos === 2 ? 38 : 46;
    box.style.setProperty('--tw', tw + 'px');
    while (tw > 22 && (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1)) {
      tw -= 2;
      box.style.setProperty('--tw', tw + 'px');
    }
  }

  _info() {
    const model = this.model;
    $('info-ju').textContent = `${WIND[model.zhuangfeng]}${model.jushu + 1}局`;
    $('info-sub').replaceChildren(
      el('div', null, `${model.changbang}本場`),
      el('div', null, `供託 ${model.lizhibang}本`));
    const dora = $('info-dora');
    dora.replaceChildren();
    const shown = model.shan.baopai;
    for (let i = 0; i < 5; i++) dora.append(tileEl(shown[i] || '_'));
    const left = $('info-left');
    left.replaceChildren(document.createTextNode(String(model.shan.paishu)), el('small', null, '枚'));
  }

  _hand() {
    const l = this._l(0);
    const shoupai = this.model.shoupai[l];
    const box = $('hand');
    box.replaceChildren();
    const { tiles, zimo } = handTiles(shoupai);
    const ps = this.promptState;
    let idx = 0;
    // Identical tiles share a key (what gets discarded), so the selection is
    // tracked by position: only the tile actually tapped slides up.
    const add = (p, drawn) => {
      const key = drawn ? p + '_' : p;
      const b = tileEl(p, 'button');
      b.type = 'button';
      b.dataset.idx = String(idx++);
      if (drawn) b.classList.add('drawn');
      if (ps) {
        if (ps.allowed.includes(key)) b.dataset.key = key;
        else b.classList.add('off');
        if (this.picked === b.dataset.idx && ps.allowed.includes(key)) b.classList.add('picked');
      }
      box.append(b);
    };
    for (const p of tiles) add(p, false);
    if (zimo) add(zimo, true);
    box.classList.toggle('locked', !ps);

    const melds = $('melds-0');
    melds.replaceChildren();
    for (const m of shoupai._fulou) melds.append(meldEl(m));
    this._fitMyMelds(box, melds);
  }

  // Wide (phone) layout: your melds are drawn nearly as large as your hand, and
  // shrink only as far as needed for hand + melds to fit side by side (four
  // melds, kans) and for an added kan's stacked tiles to fit the row's height.
  _fitMyMelds(hand, melds) {
    melds.style.removeProperty('--tw');
    if (!document.body.classList.contains('wide') || !melds.children.length) return;
    const row = $('handrow');
    const gap = 28, maxH = row.clientHeight - 4;
    let tw = 80;
    const fits = () => hand.offsetWidth + gap + melds.offsetWidth <= row.clientWidth
                    && melds.scrollHeight <= maxH;
    melds.style.setProperty('--tw', tw + 'px');
    while (tw > 44 && !fits()) {
      tw -= 2;
      melds.style.setProperty('--tw', tw + 'px');
    }
  }

  // ---- the player's decisions -------------------------------------------

  // spec: { allowed: [discard keys], onDiscard(key), buttons: [{label, cls, run}], hint }
  prompt(spec) {
    this.promptState = { allowed: spec.allowed || [], onDiscard: spec.onDiscard || null };
    this.picked = null;
    $('hint').textContent = spec.hint || '';
    const bar = $('actions');
    bar.replaceChildren();
    for (const b of spec.buttons || []) {
      const btn = el('button', 'btn ' + (b.cls || ''), b.label);
      btn.type = 'button';
      btn.addEventListener('click', () => b.run());
      bar.append(btn);
    }
    this._hand();
  }

  clearPrompt() {
    this.promptState = null;
    this.picked = null;
    $('hint').textContent = '';
    $('actions').replaceChildren();
    if (this.game && this.model.shoupai.length) this._hand();
  }

  _tapHand(target) {
    const ps = this.promptState;
    const tile = target.closest('.tile');
    if (!ps || !ps.onDiscard || !tile || !tile.dataset.key) return;
    const key = tile.dataset.key;
    const idx = tile.dataset.idx;
    if (this.settings.tap === 1 || this.picked === idx) {
      const run = ps.onDiscard;
      this.clearPrompt();
      run(key);
    } else {
      this.picked = idx;
      this._hand();
    }
  }

  bindHand() {
    $('hand').addEventListener('click', (e) => this._tapHand(e.target));
  }

  // Let the player pick one of several melds (e.g. two ways to chi).
  choose(title, melds, onPick, onCancel) {
    const card = this._openDialog();
    card.append(el('h2', null, title));
    const row = el('div', 'choices');
    for (const m of melds) {
      const b = el('button', 'choice');
      b.type = 'button';
      b.append(meldEl(m));
      b.addEventListener('click', () => { this.closeDialog(); onPick(m); });
      row.append(b);
    }
    card.append(row);
    const foot = el('div', 'foot');
    const cancel = el('button', 'btn big ghost', 'もどる');
    cancel.type = 'button';
    cancel.addEventListener('click', () => { this.closeDialog(); onCancel(); });
    foot.append(cancel);
    card.append(foot);
  }

  confirm(title, text, yesLabel, onYes) {
    const card = this._openDialog();
    card.append(el('h2', null, title), el('p', null, text));
    const foot = el('div', 'foot');
    const no = el('button', 'btn big ghost', 'つづける');
    const yes = el('button', 'btn big win', yesLabel);
    no.type = yes.type = 'button';
    no.addEventListener('click', () => this.closeDialog());
    yes.addEventListener('click', () => { this.closeDialog(); onYes(); });
    foot.append(no, yes);
    card.append(foot);
  }

  // ---- result dialogs ---------------------------------------------------

  _openDialog() {
    const card = $('dialog-card');
    card.replaceChildren();
    $('dialog').hidden = false;
    return card;
  }

  closeDialog() { $('dialog').hidden = true; }

  // The game continues when the player presses the button; the human player
  // hands us the continuation through waitNext().
  _nextButton(label) {
    const foot = el('div', 'foot');
    const btn = el('button', 'btn big primary', label);
    btn.type = 'button';
    this.nextArmed = false;
    btn.addEventListener('click', () => {
      if (this.onNext) {
        const go = this.onNext;
        this.onNext = null;
        this.closeDialog();
        go();
      } else {
        this.nextArmed = true;   // pressed before the game was ready: continue as soon as it is
        btn.disabled = true;
      }
    });
    foot.append(btn);
    return foot;
  }

  waitNext(cb) {
    if (this.nextArmed) {
      this.nextArmed = false;
      this.closeDialog();
      cb();
    } else {
      this.onNext = cb;
    }
  }

  _deltas(fenpei) {
    const model = this.model;
    const grid = el('div', 'deltas');
    for (let pos = 0; pos < 4; pos++) {
      const l = this._l(pos);
      const id = model.player_id[l];
      const d = fenpei ? fenpei[l] : 0;
      const box = el('div', 'delta');
      box.append(el('div', 'who', `${WIND[l]}　${NAMES[pos]}`));
      box.append(el('div', 'pts', String(model.defen[id])));
      const chg = el('div', 'chg' + (d > 0 ? ' plus' : d < 0 ? ' minus' : ''),
                     d > 0 ? `+${d}` : d < 0 ? String(d) : '');
      box.append(chg);
      grid.append(box);
    }
    return grid;
  }

  _doraRow(ura) {
    const row = el('div', 'dora-row');
    const mk = (label, list) => {
      const box = el('div');
      box.append(el('span', null, label));
      const tiles = el('div', 'dora-tiles');
      for (const p of list) tiles.append(tileEl(p));
      box.append(tiles);
      return box;
    };
    row.append(mk('ドラ表示牌', this.model.shan.baopai));
    if (ura && ura.length) row.append(mk('裏ドラ表示牌', ura));
    return row;
  }

  showHule(h) {
    const model = this.model;
    const pos = (model.player_id[h.l] - this.me + 4) % 4;
    const card = this._openDialog();
    const tsumo = h.baojia == null;
    const title = el('h2', null, tsumo ? 'ツモ' : 'ロン');
    const from = tsumo ? '' : `（${NAMES[(model.player_id[h.baojia] - this.me + 4) % 4]}から）`;
    title.append(el('small', null, `${WIND[h.l]}家 ${NAMES[pos]}${from}`));
    card.append(title);
    card.append(handShow(h.shoupai, this.Majiang));
    card.append(this._doraRow(h.fubaopai));

    const yaku = el('div', 'yaku');
    for (const y of h.hupai || []) {
      const row = el('div');
      const han = typeof y.fanshu === 'number' ? `${y.fanshu}翻` : '役満';
      row.append(el('span', null, y.name), el('span', 'han', han));
      yaku.append(row);
    }
    card.append(yaku);

    const total = el('div', 'total');
    const limit = limitName(h);
    if (!h.damanguan) total.append(el('span', null, `${h.fu}符 ${h.fanshu}翻`));
    if (limit) total.append(el('span', null, limit));
    total.append(el('span', 'pts', `${h.defen}点`));
    card.append(total);

    card.append(this._deltas(h.fenpei));
    card.append(this._nextButton('次へ'));
  }

  showPingju(pj) {
    const model = this.model;
    const card = this._openDialog();
    const exhaustive = pj.name === '荒牌平局';
    const title = el('h2', null, '流局');
    if (!exhaustive) title.append(el('small', null, pj.name));
    card.append(title);
    const list = el('div', 'tenpai-list');
    for (let pos = 0; pos < 4; pos++) {
      const l = this._l(pos);
      const row = el('div', 'row');
      row.append(el('div', 'who', `${WIND[l]}　${NAMES[pos]}`));
      if (pj.shoupai[l]) row.append(handShow(pj.shoupai[l], this.Majiang));
      else if (exhaustive) row.append(el('p', null, 'ノーテン'));
      list.append(row);
    }
    card.append(list);
    card.append(this._deltas(pj.fenpei));
    card.append(this._nextButton('次へ'));
  }

  showSummary(paipu) {
    const card = this._openDialog();
    card.append(el('h2', null, '終局'));
    const grid = el('div', 'rank');
    const order = [0, 1, 2, 3].sort((a, b) => paipu.rank[a] - paipu.rank[b]);
    for (const id of order) {
      const pos = (id - this.me + 4) % 4;
      const me = pos === 0 ? ' me' : '';
      grid.append(
        el('div', 'n' + me, `${paipu.rank[id]}位`),
        el('div', me.trim(), NAMES[pos]),
        el('div', 'sc' + me, `${paipu.defen[id]}点`),
        el('div', 'pt' + me, (paipu.point[id] > 0 ? '+' : '') + paipu.point[id]));
    }
    card.append(grid);
    if (this.botLabel) card.append(el('p', null, `相手: ${this.botLabel}`));
    card.append(this._nextButton('はじめの画面へ'));
  }
}
