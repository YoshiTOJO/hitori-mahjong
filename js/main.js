// Start screen, engine loading and game set-up.

import { Majiang, BotPlayer } from './bots.js';
import { BotEngine } from './engine.js';
import { TableView } from './view.js';
import { HumanPlayer } from './human.js';

// The Miai model (51 MB), split in two and wrapped as WebAssembly data modules.
const MODEL_PARTS = [
  { path: 'models/riichi-4p-2612.part0.wasm', bytes: 26000000 },
  { path: 'models/riichi-4p-2612.part1.wasm', bytes: 25487700 },
];
const MODEL_BYTES = MODEL_PARTS.reduce((n, p) => n + p.bytes, 0);
const BOT_IDS = ['A', 'B', 'C'];          // Miai's three placement styles, one per opponent
const STORE_KEY = 'hitori-mahjong.settings.v1';

const $ = (id) => document.getElementById(id);

const LEVEL_NOTE = {
  easy: '軽いAI（電脳麻将）。読み込みなしですぐに打てます。',
  soft: 'Miai を少しゆるめた打ち方。ときどき最善でない牌を切ります。',
  strong: 'Miai が毎回いちばん良いと判断した手を打ちます。かなり強い相手です。',
};

// ---- settings ---------------------------------------------------------------

const settings = { length: 1, level: 'soft', speed: 2, tap: 2, tedashi: 'off' };
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (saved && typeof saved === 'object') {
    if ([1, 2].includes(saved.length)) settings.length = saved.length;
    if (['easy', 'soft', 'strong'].includes(saved.level)) settings.level = saved.level;
    if ([1, 2, 4].includes(saved.speed)) settings.speed = saved.speed;
    if ([1, 2].includes(saved.tap)) settings.tap = saved.tap;
    if (['off', 'on'].includes(saved.tedashi)) settings.tedashi = saved.tedashi;
  }
} catch (e) { /* storage unavailable: defaults */ }

function saveSettings() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

function bindSeg(id, key, parse) {
  const seg = $(id);
  const paint = () => {
    for (const b of seg.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(parse(b.dataset.v) === settings[key]));
    }
  };
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    settings[key] = parse(b.dataset.v);
    saveSettings();
    paint();
    refreshStart();
  });
  paint();
  return paint;
}

// ---- screen fitting -----------------------------------------------------------

// Two table layouts: the iPad one (1180×820), and a wide one (1660×768) for
// phones held sideways, whose screens are about twice as wide as they are tall.
// The whole table is then scaled as one piece to fit the screen.
function fit() {
  const w = window.innerWidth, h = window.innerHeight;
  const wide = w / h >= 1.75;
  const W = wide ? 1660 : 1180, H = wide ? 768 : 820;
  const changed = document.body.classList.contains('wide') !== wide;
  document.body.classList.toggle('wide', wide);
  const s = Math.min(w / W, h / H);
  const stage = $('stage');
  stage.style.transformOrigin = '50% 50%';
  stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  $('rotate').hidden = !(h > w * 1.15);
  if (changed && typeof onLayoutChange === 'function') onLayoutChange();
}
let onLayoutChange = null;
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', fit);
fit();

// ---- engine -------------------------------------------------------------------

let engine = null;
let engineState = 'loading';   // loading | ready | failed
let engineError = '';

function paintEngine(loaded) {
  const box = $('engine-status');
  const text = $('engine-text');
  if (engineState === 'loading') {
    const pct = loaded ? Math.min(100, Math.round(loaded / MODEL_BYTES * 100)) : 0;
    $('engine-bar').style.width = pct + '%';
    text.textContent = `強いAI（Miai）を読み込んでいます… ${pct}%（約51MB、初回のみ時間がかかります）`;
  } else if (engineState === 'ready') {
    box.classList.add('done');
    text.textContent = '強いAI（Miai）の準備ができました。';
  } else {
    box.classList.add('done');
    text.textContent = `強いAI（Miai）を読み込めませんでした。「やさしい」で対局できます。（${engineError}）`;
  }
}

function loadEngine() {
  try {
    // One worker per bot when the device has the cores for it.
    const cores = navigator.hardwareConcurrency || 4;
    const count = Math.min(3, Math.max(1, cores - 1));
    engine = new BotEngine(() => new Worker(new URL('../engine/worker.js', import.meta.url)), count);
    engine.onProgress = (loaded) => paintEngine(loaded);
    const abs = (p) => new URL('../' + p, import.meta.url).href;
    engine.init({
      wasmUrl: abs('engine/mikiri.wasm'),
      jsonUrl: abs('engine/mikiri.json'),
      modelParts: MODEL_PARTS.map(p => ({ url: abs(p.path), bytes: p.bytes })),
    }).then(() => {
      engineState = 'ready';
      paintEngine();
      refreshStart();
    }).catch((err) => {
      engineState = 'failed';
      engineError = String((err && err.message) || err);
      paintEngine();
      refreshStart();
    });
  } catch (err) {
    engineState = 'failed';
    engineError = String((err && err.message) || err);
  }
  paintEngine();
}

// ---- start screen ---------------------------------------------------------------

let paintLevel = () => {};

function refreshStart() {
  const needsEngine = settings.level !== 'easy';
  if (engineState === 'failed' && needsEngine) {
    settings.level = 'easy';
    paintLevel();
  }
  for (const b of $('opt-level').querySelectorAll('button')) {
    b.disabled = engineState === 'failed' && b.dataset.v !== 'easy';
  }
  $('level-note').textContent = LEVEL_NOTE[settings.level];
  $('tedashi-note').textContent = settings.tedashi === 'on'
    ? '河の「ツ」はツモ切り。相手の手牌の金色は、直前に手出しした位置です。'
    : '';
  const waiting = settings.level !== 'easy' && engineState === 'loading';
  const btn = $('btn-start');
  btn.disabled = waiting;
  btn.textContent = waiting ? 'AIを準備中…' : '対局開始';
}

// ---- game -------------------------------------------------------------------------

const view = new TableView(Majiang, settings);
view.bindHand();
onLayoutChange = () => { if (current) view.render(); };
let current = null;   // { game, human }

function show(screen) {
  $('start').hidden = screen !== 'start';
  $('table').hidden = screen !== 'table';
}

async function startGame() {
  const useEngine = settings.level !== 'easy' && engineState === 'ready';
  const rule = Majiang.rule({ '場数': settings.length, 'ダブル役満あり': false });
  $('btn-start').disabled = true;

  let live = useEngine;
  if (useEngine) {
    try {
      await engine.closeAll();
      for (let seat = 1; seat <= 3; seat++) {
        await engine.open(seat, BOT_IDS[seat - 1], settings.length === 1);
      }
    } catch (err) {
      live = false;
    }
  }

  const human = new HumanPlayer(view);
  const players = [human];
  for (let seat = 1; seat <= 3; seat++) {
    players.push(new BotPlayer({
      engine: live ? engine : null,
      soften: settings.level === 'soft',
      onEngineError: () => {
        if (!current || current.players !== players) return;   // an abandoned game
        $('hint').textContent = 'Miai の計算でエラーが起きたため、この相手は軽いAIに切り替えました。';
      },
    }));
  }

  const game = new Majiang.Game(players, () => endGame(game), rule, 'ひとり麻雀');
  game.speed = settings.speed;
  view.attach(game);
  view.botLabel = !live ? '軽いAI（電脳麻将）' : settings.level === 'soft' ? 'Miai（ゆるめ）' : 'Miai';
  current = { game, human, players };
  window.__mahjong = current;   // for testing in the browser console
  $('table').classList.toggle('tedashi-on', settings.tedashi === 'on');
  show('table');
  game.kaiju();
}

function endGame(game) {
  if (!current || current.game !== game) return;
  current = null;
  view.clearSay();
  view.closeDialog();
  show('start');
  refreshStart();
}

function abandon() {
  if (!current) return;
  const { game, human } = current;
  human.active = false;
  game.view = null;
  game.stop(() => {});
  clearTimeout(game._timeout_id);   // don't wait for the turn timer
  view.clearSay();
  current = null;
  if (engine && engineState === 'ready') engine.closeAll().catch(() => {});
  view.onNext = null;
  view.clearPrompt();
  view.closeDialog();
  show('start');
  refreshStart();
}

// ---- credits ------------------------------------------------------------------------

function showCredits() {
  const card = view._openDialog();
  card.innerHTML = `
    <h2>ルール・クレジット</h2>
    <div class="credits">
      <h3>ルール</h3>
      <ul>
        <li>四人打ちリーチ麻雀。喰いタンあり・赤ドラ3枚（各色1枚）・一発/裏ドラ/槓ドラあり。</li>
        <li>25000点持ち、30000点返し。ダブロンあり、途中流局あり、トビ終了あり。</li>
      </ul>
      <h3>使用しているもの</h3>
      <ul>
        <li>AIモデル: Miai Mahjong by nanomena（<a target="_blank" rel="noopener" href="https://riichi.miai.moe/">https://riichi.miai.moe/</a>）。
            モデルの重みは <a target="_blank" rel="noopener" href="licenses/MODEL-LICENSE.txt">Miai Model License 1.0</a> で配布されています（改変なし）。</li>
        <li>推論エンジン: Mikiri（nanomena、<a target="_blank" rel="noopener" href="licenses/Mikiri-MIT.txt">MIT License</a>）</li>
        <li>ルール処理と軽いAI: 電脳麻将 majiang-core / majiang-ai（Satoshi Kobayashi、<a target="_blank" rel="noopener" href="licenses/majiang-MIT.txt">MIT License</a>）</li>
        <li>牌の絵柄: FluffyStuff riichi-mahjong-tiles（CC0）</li>
      </ul>
      <p>くわしくは <a target="_blank" rel="noopener" href="licenses/NOTICE.txt">licenses/NOTICE.txt</a> をご覧ください。</p>
    </div>
    <div class="foot"><button type="button" class="btn big primary" id="credits-close">とじる</button></div>`;
  $('credits-close').addEventListener('click', () => view.closeDialog());
}

// ---- wiring ---------------------------------------------------------------------------

bindSeg('opt-length', 'length', Number);
paintLevel = bindSeg('opt-level', 'level', String);
bindSeg('opt-speed', 'speed', Number);
bindSeg('opt-tap', 'tap', Number);
bindSeg('opt-tedashi', 'tedashi', String);
$('btn-start').addEventListener('click', startGame);
$('btn-credits').addEventListener('click', showCredits);
$('btn-menu').addEventListener('click', () => {
  view.confirm('メニュー', 'この対局をやめて、はじめの画面にもどりますか？', '対局をやめる', abandon);
});

// Offline use once installed to the Home Screen (not available inside an embedded frame).
if ('serviceWorker' in navigator && window.top === window && location.protocol === 'https:') {
  navigator.serviceWorker.register(new URL('../sw.js', import.meta.url)).catch(() => {});
}

show('start');
loadEngine();
refreshStart();
