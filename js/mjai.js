// Conversion between majiang-core notation ("m1", "p0", "z5", melds like "p45-6")
// and the MJAI notation the Mikiri engine speaks ("1m", "5pr", "P").

const HONOR = ['', 'E', 'S', 'W', 'N', 'P', 'F', 'C'];

export function toMjai(p) {
  if (!p || p[0] === '_') return '?';
  const s = p[0], n = p[1];
  if (s === 'z') return HONOR[+n];
  return n === '0' ? '5' + s + 'r' : n + s;
}

export function fromMjai(t) {
  const i = HONOR.indexOf(t);
  if (i > 0) return 'z' + i;
  if (t.length === 3) return t[1] + '0';
  return t[1] + t[0];
}

// "m123p406z11" -> ["m1","m2","m3","p4","p0","p6","z1","z1"]
export function tilesOf(paistr) {
  const out = [];
  let s = null;
  for (const c of paistr.split(',')[0]) {
    if (/[mpsz]/.test(c)) s = c;
    else if (/\d/.test(c) && s) out.push(s + c);
  }
  return out;
}

// Tile type ignoring red fives: "p0" -> "p5"
export function plain(p) {
  return p[0] + (p[1] === '0' ? '5' : p[1]);
}

const OFFSET = { '+': 1, '=': 2, '-': 3 };

// Parse a meld string.
//   chi   "p45-6"   pon "z111=" / "p550-"   daiminkan "p5505="
//   ankan "p5550"   kakan "p505=5"
// Returns { kind, suit, dir, called, consumed[], added }
//   called   - the tile taken from another player (null for ankan)
//   consumed - tiles that came from the caller's own hand
//              (for kakan: the three tiles of the existing pon)
//   added    - kakan only: the tile added from the hand
export function parseMeld(m) {
  const suit = m[0];
  const body = m.slice(1);
  const k = body.search(/[+=-]/);
  if (k < 0) {
    return { kind: 'ankan', suit, dir: null, called: null,
             consumed: body.split('').map(n => suit + n), added: null };
  }
  const dir = body[k];
  const pre = body.slice(0, k), post = body.slice(k + 1);
  const nums = (pre + post).replace(/0/g, '5');
  const same = nums.split('').every(n => n === nums[0]);
  if (same && pre.length === 3 && post.length === 1) {
    return { kind: 'kakan', suit, dir, called: suit + pre[2],
             consumed: pre.split('').map(n => suit + n), added: suit + post };
  }
  const called = suit + pre[pre.length - 1];
  const consumed = (pre.slice(0, -1) + post).split('').map(n => suit + n);
  const kind = !same ? 'chi' : nums.length === 4 ? 'daiminkan' : 'pon';
  return { kind, suit, dir, called, consumed, added: null };
}

// Seat offset of the player a meld was called from, relative to the caller.
export function meldOffset(dir) {
  return OFFSET[dir] || 0;
}

// Do two tile lists hold the same tiles (red fives distinguished)?
export function sameTiles(a, b) {
  if (a.length !== b.length) return false;
  const x = [...a].sort(), y = [...b].sort();
  return x.every((t, i) => t === y[i]);
}
