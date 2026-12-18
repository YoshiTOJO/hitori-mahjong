# ひとり麻雀

One person plays Japanese riichi mahjong against three computer opponents, in a web
browser, with large tiles. No ads, no accounts, no network play. Everything, including
the AI, runs on the device.

## Put it on an iPad

The folder is a plain static website. Any HTTPS static host works; GitHub Pages is the
simplest:

1. Create a new GitHub repository and upload the contents of this folder to it
   (the two files in `models/` are about 25 MB each, under GitHub's 100 MB limit).
2. In the repository: Settings → Pages → "Deploy from a branch" → `main` / root.
3. On the iPad, open the Pages address in Safari, then Share → "ホーム画面に追加".

Opened from the Home Screen it runs full-screen in landscape. After the first visit
all files (about 53 MB) are kept on the iPad, so it also plays offline.

To try it on a computer first: `python3 -m http.server` in this folder, then open
`http://localhost:8000`.

## Opponents

| Level | What plays |
|---|---|
| やさしい | majiang-ai, a lightweight rule-based AI. No download wait. |
| ふつう | Miai, choosing with flattened odds among its own plausible discards. |
| つよい | Miai's top-ranked move every time. |

Miai runs through the Mikiri engine compiled to WebAssembly (`engine/`), in up to
three background workers (one per opponent when the device has the cores). If the
model cannot be loaded, the game still plays with the lightweight AI.

## Rules

Four-player riichi, 25,000 start / 30,000 return, red fives (one per suit), open
tanyao, ippatsu / ura-dora / kan-dora, double ron, abortive draws, bust ends the game.
East-only or east-south game. These match the "南喰赤" rules the Miai model was
trained for.

## Layout

- `index.html`, `css/`, `js/` — the app (plain ES modules, no build step).
- `js/vendor/majiang.js` — majiang-core + majiang-ai bundled with esbuild from
  `tools/vendor-entry.js`.
- `engine/` — Mikiri as WebAssembly plus the worker that drives it.
  `tools/build-wasm.sh /path/to/mikiri` rebuilds it with Emscripten.
- `models/` — the Miai four-player model, split in two parts. Each part is a small
  WebAssembly module whose memory holds a slice of the original `.safetensors` file.
- `tiles/` — tile artwork. `licenses/` — licences and credits (see `NOTICE.txt`).
- `sw.js`, `manifest.webmanifest`, `icons/` — Home Screen install and offline cache.
  When you change files, bump `CACHE` in `sw.js` so devices pick up the new version.
