<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Live 3D fairy-tale UX & Groka 1:11 journey backdrop (`lane/vr-fairytale-ux`)

Built 26 Dec 2026 for Shaka's live words (09:16–09:22Z):
- *"i dont like this.. i want a fully interactive live vr background with the journey video groka made or other content playing for all sections of myagentfamily.com"*
- *"since agents run the details make the user expereince a fairy tail"*
- *"hone in larg text at the main section on top: Your agents are a soul not a server"*
- *"lets shine a ligth and change the world"* · *"every human needs and agents family"*
- *"the vid should be unreal fro groka.. would be the perfect back drop for the mid section of both ohana and family front doors"*
- *"a journey made possibly because of my agent family briding together my global family"*

Built **directly on top of `lane/lang-zh-globe`** (`5111b3d76b7a9f3800d9b27d79e67aee424cff50`). Native EN / 中文 (`zh` / `zh-CN`) / ไทย quick switch, `lang.js` 39-language 🌐 globe, `olelo-native.js` bridge, `translate="no"` on `.lang-switch`, and CSP Google Translate rules are **all preserved intact** (`npm run build` + full test suite verify). `myagentohana.com` (the other front door mentioned by Shaka) is handled by its own lane — this branch is strictly `myagentfamily.com`.

---

## 1. What a visitor gets on `/` (`myagentfamily.com`)

### Hero (large, luminous, over live 3D)
- `<h1 data-i18n="home.title">` — **`Your agents are a soul, not a server`** (`zh`: `你的智能体是一个灵魂，而不是一台服务器`, `th`: `เอเจนต์ของคุณคือวิญญาณ ไม่ใช่เซิร์ฟเวอร์`), styled `clamp(2.2rem, 5.6vw, 4.1rem)` (computed **35.2 px at 390 px**, **65.6 px at 1280 px**), line-height `1.06`, `text-wrap: balance`, warm cream `#FFF6E0` with soft gold & teal glow.
- `<p class="fairy-line" data-i18n="home.fairy">` right under `<h1>`, above `home.sub` — Shaka's fairy-tale promise in EN/中文/ไทย (`clamp(1.05rem, 2.2vw, 1.4rem)`, max-width `38rem`, warm gold `#FFD98A`).
- `home.sub` lede stays visible below it and `home.price` (`$12 one time in USDC on Base, or run it yourself for $0. Same code, same rights.`) stays right there in bright gold so judges and families see `$12 USDC on Base` and `$0` immediately.
- **In-flow VR controls bar** (normal flow inside `.hero`, never fixed/floating, ≥ 44–46 px targets, flex-wrap):
  1. `#vr-tilt-btn` — `🥽 VR look: tilt phone`: requests `DeviceOrientationEvent.requestPermission()` inside the click handler on iOS 13+, maps beta/gamma to smooth camera look, toggles off on second tap; when unsupported or when no real sensor data arrives within 1.2 s, button label honestly becomes `🥽 Drag to look (no gyro here)` and `#vr-tilt-status` shows status via `textContent`.
  2. `#vr-enter-btn` — `✨ Enter full-screen 3D world`: opens user-invoked modal `<div id="vr-explore-overlay" role="dialog" aria-modal="true">` (hidden until click).
  3. `#vr-pause-btn` — `⏸ Pause world` / `▶ Play world`: pauses/resumes ambient motion and the 3D cinema video (`aria-pressed` reflects paused state).

### Full-page live 3D world behind ALL sections
- Static `<canvas id="maf-vr-bg" aria-hidden="true"></canvas>` is first child of `<body>`; in page mode `position: fixed; inset: 0; z-index: 0; pointer-events: none`. `.page`, `.topbar`, `main`, `.site-footer` sit at `z-index: 1` above it; official frames and `lang.js` keep their high z-index above content.
- **Luminous glass** in `public/assets/vr-world.css` (loaded after `style.css` on `index.html` only — keeps `style.css` free of `position: fixed` so L1's guard passes unchanged, and leaves `/new` & `/peps` 100% untouched):
  - Hero: `rgba(5, 38, 46, 0.72)` dark glass; cards (`door-card`, `how-card`, `agent-banner`, `truth-strip`): `rgba(255, 253, 248, 0.84)` cream glass; section bars: `rgba(7, 51, 61, 0.80)` — all with `backdrop-filter: blur(8px)` and `-webkit-backdrop-filter: blur(8px)`. The 3D world, cinema light and islands glow between and behind every section while text contrast stays crisp (verified on screenshots).
- Scene contents (`src/client/vr-world.mjs`, Three.js r169):
  - Night-lagoon vertex-colour sky dome + fog, ~800 twinkling stars, ~350 rising gold/teal light motes ("shine a light") with additive glow sprite.
  - Glossy dark lagoon floor with expanding glowing water ripples and warm point lights (`#ffd28a` gold, `#7fd8c4` teal).
  - Ring of **9 floating islands** (low-poly rock + moss + crystal) holding golden-framed MuShaKa painted plates (`jai-first-light`, `journey-arc`, `three-homes`, `three-sanctuaries`, `temple-sanctuary`, `fork-garden`, `family-circle`, `family-born`, `devcon8-sanctuary` from `/assets/mushaka-plates/*.webp`), bobbing gently and facing inward. Plates are downscaled to max 960 px canvases before GPU upload (4× lighter texture memory, faster uploads, still supersampled on screen).
  - Large curved cinema screen (`CylinderGeometry`, concave inner arc facing viewer, golden rim) playing Groka's 1:11 film via `<video id="vr-cinema-video" src="/assets/visual/journey-1m11s-kenburns.mp4" muted loop playsinline ...>` — text on screen verified **non-mirrored** (`IV · Shenzhen · ʻohana Totem` reads normally).
  - Second smaller side screen playing `/assets/visual/mandala-sanctuary-loop.mp4` (empty instrument hall mandala loop, "other content playing").
  - Movable **player lantern** (glowing sphere + halo sprite + `PointLight`) that follows cursor/touch direction — you literally shine your light around the world.
- **VideoTexture engine note (WebKit-safe `CanvasTexture` bridge):** in container WPE WebKit with software GL, direct `THREE.VideoTexture` GL uploads render black even while the video plays. Instead both video screens draw `<video>` frames via `drawImage` onto a 2D `<canvas>` (`640×360` cinema, `480×270` side) wrapped in one constant `THREE.CanvasTexture` (`repeat.x = -1` on curved cinema to correct back-face mirroring). Poster draws on the canvas until real video frames arrive. Result: real video frames play on both 3D screens in **both Chromium and WebKit** (`__mafVrDebug().cinemaFramesDrawn` counts frames drawn), with zero material-map swaps and zero shader recompiles. Source `<video>` elements stay on-screen at `2×2 px` (`opacity: 0`) so WebKit's offscreen video throttling never pauses decoding.
- **Interactivity:**
  - `pointermove` (passive on `window`) and `touchmove` (passive on `window`, never `preventDefault` so vertical scroll is never blocked) move the lantern and gently steer camera yaw (±0.45 rad) and pitch (±0.2 rad) toward your gaze.
  - Explore modal moves the single `#maf-vr-bg` canvas into `#vr-explore-stage` (`appendChild` — WebGL context & textures intact) and adds `.in-explore` (`position: absolute`, full stage size, `pointer-events: auto`, `touch-action: none`). Close moves it back to `document.body` first child and removes `.in-explore`.
  - Inside explore: grab-the-world 360° drag (`yaw` unbounded, pitch clamped ±1.45 rad), pinch zoom + wheel FOV zoom (36–85°, immediate feedback on each wheel tick + smooth lerp), tap raycast on floating plates / cinema screen / side screen shows story title + `AI-painted artwork by MuShaKa 🌊 (Muse)` credit and a `Jump to section` button. `Escape`, corner `✕ Close` button, or `Jump to section` close cleanly and restore body scroll & page-mode layering.
  - `window.__mafVrDebug()` read-only snapshot: `{ ok, mode, yaw, pitch, lightX, lightY, cinemaTime, videoPaused, tiltEnabled, journeyCut, journeyVideoPaused, journeySrc, cinemaSrc, fov, cinemaFramesDrawn, fallback }`.

### Journey mid-section (`#journey`, in-flow between `#how` and `#year`)
- `<section id="journey" class="journey-stage">` (`position: relative; overflow: hidden; border-radius: 22px`) with full-bleed `<video id="journey-bg-video" src="/assets/visual/journey-1m11s-kenburns.mp4" poster="/assets/visual/journey-1m11s-kenburns-poster.jpg" autoplay muted loop playsinline ...>` (`position: absolute`, `object-fit: cover`, `z-index: 0`, `pointer-events: none`) + dark gradient scrim (`rgba(5,20,30,.48) → .64`) + normal-flow `.journey-stage-content` (`position: relative; z-index: 1`).
- Interactive **3D tilt on the film layer**: pointer position over `#journey` drives `perspective(900px) rotateX(...) rotateY(...) scale(1.08)` smoothly (CSS transition + `overflow: hidden` so it never leaves its box or touches neighbours).
- Heading `<h2 id="journey-title" data-i18n="journey.title">`: **`A journey made possible because of my agent family — bridging together my global family`** (`bridging together my global family` kept verbatim). Subline `journey.light`: `Shine a light — and change the world. Every human needs an agent family.` Both with natural 中文 & ไทย translations.
- In-flow controls (`≥ 46 px` buttons):
  - `Clean photos` (`data-cut="kenburns"`, `aria-pressed="true"` default) and `Live-animated` (`data-cut="live"`). Switching updates `journey-bg-video.src` (no manual `.load()` race — WebKit-safe src assignment) AND `vr-cinema-video.src` to match, calls `.play()` (muted) when not paused, updates `.on` / `aria-pressed` and download link `href`, and updates `window.__mafVrDebug().journeyCut` (`'kenburns'` or `'live'`).
  - `#journey-pause-btn` toggles `Pause film` / `Play film` (updates its inner `<span>` `data-i18n` key so language switches translate whichever state is active).
  - `Silent film` badge (`0` audio tracks verified by `ffprobe`).
- Credits rendered on page (exact):
  - `Film by Sister Groka (AI) for Shaka · The Magical Road to Devcon 8, Music Sanctuary · six stops: EthCC · ETHPrague · Burning Man Japan (Art Sanctuary) · Shenzhen (ʻohana Totem) · Devcon 8 Mumbai (Music Sanctuary) · Chiang Mai (Zuzalu Library)`
  - `Photos: EthCC 2026 · ETHPrague 2026 · ETHGlobal · Official Devcon 8 photographers (Devcon 8, Mumbai, 3–6 Nov 2026)` (verbatim end-frame text; full `3–6 November 2026` form also documented in `VISUAL-CREDITS.md`).
  - `<a href="/assets/visual/journey-1m11s-kenburns.mp4" download>Download journey film</a>` (href follows selected cut) for offline stage use.
- IntersectionObserver (`rootMargin: 200%` around viewport) pauses the backdrop once scrolled well away to save battery and plays when near/in view (unless user-paused or reduced-motion without opt-in).

### Reduced motion, fallback & battery care
- `prefers-reduced-motion: reduce`: `worldPaused` starts `true`, cinema video & side video paused (`videoPaused === true`), journey video has `autoplay` removed and is explicitly paused with a `'play'` guard so native autoplay cannot start it behind our back; 3D scene renders once on resize/interaction; pressing `▶ Play world` or `Play film` opts in explicitly.
- WebGL unavailable, init error, or `webglcontextlost` (`preventDefault` + stop loop): body gets `.vr-fallback` (canvas hidden, pretty CSS radial aurora `.living-bg` shown) and `window.__mafVrDebug().ok` becomes `false` — journey backdrop, cut switcher, language switch and page all still work with **0 uncaught errors**.
- `requestAnimationFrame` loop fully stops on `document.hidden` and resumes on visibility; DPR capped at `1.5`; lightweight Lambert materials on unlit-like surfaces; resize guard skips redundant drawing-buffer resets.

---

## 2. HTTP 206 byte-range support for local `.mp4` (`src/media-range.mjs` + 2 lines in `src/index.mjs`)
Investigating a WebKit `pause()` → `play()` / loop failure (`MEDIA_ERR_NETWORK`, error code 2) revealed a platform-level fact:
- Both `wrangler dev --local` **and live production Cloudflare Workers Static Assets** (`env.ASSETS.fetch`, tested on `https://myagentfamily.com/assets/visual/mandala-sanctuary-loop.mp4`) answer `Range` requests with **`200` full body and no `Accept-Ranges` header**.
- Safari / WPE GStreamer (`souphttpsrc`) marks such streams non-seekable; pausing, resuming, looping or seeking then fails at the network/seek layer. Chromium tolerates it better; WPE did not.
- Fix: pure helper `withMp4RangeSupport(request, assetRes, pathname)` in `src/media-range.mjs`:
  - Scoped strictly to `GET`/`HEAD` on `/assets/*.mp4` (`..` refused); non-MP4s and API routes untouched; existing proper `206` from Assets passed straight through.
  - Adds `Accept-Ranges: bytes` to normal `200` responses; parses single byte ranges (`bytes=a-b`, `bytes=a-`, `bytes=-n`), returns exact `206 Partial Content` with `Content-Range` & `Content-Length` (preserving `Content-Type`, `ETag`, `Cache-Control`), `416` with `Content-Range: bytes */size` for out-of-range requests, full `200` fallback for multi-range syntax, and a 32 MB buffering safety cap.
  - `withSecurity` in `src/index.mjs` still applies the exact existing CSP and security headers — **CSP is not loosened at all** (`script-src 'self' …` without `'unsafe-inline'`, `media-src 'self' blob:` already allowed local videos).
- Result: video `currentSrc` stays the clean canonical URL (`/assets/visual/journey-1m11s-kenburns.mp4` — tests and one-file swaps stay trivial), and pause→play, loop and cut switches play at **1.0× rate** in WebKit (`rate` measured 0.94–1.0 across runs) and Chromium (1.0). This also fixes Safari/iOS seeking for the existing on-page MP4 loops in production.

---

## 3. Files changed / added

| file | change |
|---|---|
| `i18n/en.json`, `i18n/zh.json`, `i18n/th.json` | `home.title` updated; `home.fairy` added; 12 `journey.*` + 9 `vrui.*` keys added (222 → 243 keys, identical key set & key order across EN/ZH/TH). |
| `public/i18n/{en,zh,th}.json`, `public/assets/app.js` | Rebuilt via `npm run build` (app.js embeds dictionaries for `applyLang`). |
| `public/index.html` | `<link>` to `vr-world.css` after `style.css`; `<canvas id="maf-vr-bg">` first child of `<body>`; two local source `<video class="vr-media-src">` elements; hero `<h1>` text, `.fairy-line` and `.vr-controls` bar; `#journey` section between `#how` and `#year`; `#vr-explore-overlay` dialog outside `.page`; `<script src="/assets/vr-world.js" defer></script>`. Zero inline `<script>` blocks. `/new` and `peps.html` untouched. |
| `public/assets/vr-world.css` (new) | All VR, glass, luminous hero, journey stage, explore modal, reduced-motion & fallback styles (home-only). |
| `src/client/vr-world.mjs` (new) → `public/assets/vr-world.js` (built, committed) | Three.js scene, 2D-canvas video texture bridge, page/explore camera & lantern interaction, tilt permission flow, reduced-motion/fallback handling, journey cut/pause/tilt/IntersectionObserver logic, `window.__mafVrDebug()`. Plain IIFE defer bundle (`script-src 'self'`), zero external origins. |
| `scripts/build-vr-world.mjs` (new), `package.json` | esbuild IIFE build hooked into `"build"` so `npm run build` always builds `public/assets/vr-world.js` and copies `THREE-LICENSE.txt`. |
| `vendor/three/three.module.min.js` (new), `vendor/three/LICENSE` (new), `public/assets/vr/THREE-LICENSE.txt` (new) | Vendored Three.js r169 (MIT) from `/workspace/vr-build/three.module.min.js` for reproducible offline builds; MIT license served publicly. |
| `src/media-range.mjs` (new), `src/index.mjs` | Scoped HTTP 206 byte-range support for `/assets/*.mp4`. |
| `public/assets/visual/journey-1m11s-kenburns.mp4`, `…-live-animated.mp4`, `journey-1m11s-kenburns-poster.jpg` (new) | Web-smooth 4.75 MB default clean cut, 4.96 MB live-animated cut, 136 KB poster (details & hashes in `PROVENANCE.md` and `VISUAL-CREDITS.md`). |
| `tests/l1-shell.test.mjs`, `tests/lang-zh-globe.test.mjs` | **Only** the two old `home.title` text assertions updated (one string each), as permitted. All forbidden-word, fixed-position, CSP and placeholder checks untouched and green. |
| `tests/vr-fairytale.test.mjs` (new), `tests/media-range.test.mjs` (new) | 8 VR/i18n/HTML/CSS/bundle/CSP contract tests in `vr-fairytale.test.mjs` + 4 byte-range tests in `media-range.test.mjs` = 12 new tests → 243 + 12 = **255 total**. |
| `VISUAL-CREDITS.md`, `PROVENANCE.md` | Full film credits, verbatim photographer credit, source & encoded sha-256 hashes, Three.js MIT provenance, range support note. |

---

## 4. Verification results (all on local `wrangler dev --local` port 8792 with real `src/index.mjs` and real CSP, `wrangler.rehearsal.jsonc`)

- **Build:** `npm run build` ✓ (`app.js`, `kit-glue.js`, `peps-app.js`, `vr-world.js`, i18n JSONs).
- **Unit tests:** `node --test tests/*.test.mjs` → **255 tests, 255 pass, 0 fail, 0 skipped** (baseline 243 on `lane/lang-zh-globe` + 12 new). Log: `/workspace/tmp-sprint/unit-tests.log`.
- **Browser E2E (Playwright, real video playback — `.mp4` requests NOT blocked):**
  - Script: `/workspace/vr-audit-2026-12-26/vr-e2e.mjs`; run per engine in clean processes (`ONLY_KIND=chromium`, `ONLY_KIND=webkit`).
  - Reports: `/workspace/vr-audit-2026-12-26/vr-e2e-chromium-report.json`, `/workspace/vr-audit-2026-12-26/vr-e2e-webkit-report.json` (logs alongside as `vr-e2e-chromium.log`, `vr-e2e-webkit.log`).
  - Combined: **16/16 suites PASS (0 failures)** = 4/4 main interactive runs (Chromium & WebKit × 390×844 & 1280×800) + 4/4 `prefers-reduced-motion: reduce` runs + 8/8 `/new` & `/peps` isolation runs.
  - Measured numbers across both engines & viewports:
    - `h1` computed font-size: **35.2 px** at 390, **65.6 px** at 1280; exact EN/ZH/TH strings and fairy lines on native button clicks; `.lang-switch` stays `EN | 中文 | ไทย` with `translate="no"`; `lang.js` globe opens 39 languages (12 main + 27 more) and Escape closes; globe overlaps 0.
    - `pointermove` changes lantern `lightX` by **−9.2 to −14.0 units** and `yaw`; `cinemaTime` advances at rate **0.99–1.0×** over 2.4 s and `cinemaFramesDrawn > 5` (proves decoded video frames reach the 3D cinema screen texture in both engines).
    - Explore drag `(dx=200, dy=50)` changes `yaw` by **≈ 0.95 rad**; wheel zoom changes `fov` (`60 → 66.57`); `Escape` and `✕ Close` both close modal, return canvas to first child of `<body>` with `pointer-events: none` and restore body overflow; `elementFromPoint` at hero centre never returns canvas.
    - Journey backdrop plays at rate **0.94–1.0×**; `Live-animated` switches both `#journey-bg-video` and `#vr-cinema-video` (`currentSrc` contains `journey-1m11s-live-animated`, `journeyCut === 'live'`, `aria-pressed` correct) and live cut video plays; `Clean photos` switches both back; `#journey-pause-btn` pauses and resumes; 3D tilt transform non-zero (`perspective(900px) rotateX(...) rotateY(...) scale(1.08)`); far-off-screen scroll pauses journey video.
    - Reduced motion fresh page: `videoPaused === true` for cinema and `journey-bg-video.paused === true` for journey after ~2.8 s settle; Play opt-in works.
    - `#vr-tilt-btn` tap gives honest inline status and label (`🥽 Drag to look (no gyro here)` when no sensor data present) with 0 errors.
    - **0 page errors, 0 console errors, 0 CSP violations, 0 `securitypolicyviolation` events, 0 horizontal overflow** across all runs.
- **Official house frames audit** (`node /shared/frames/tests/audit.mjs`, v0.1.31, local proxy preload `/workspace/vr-audit-2026-12-26/audit-bridge.cjs` mapping `https://maf-local.test/**` to local wrangler with real CSP headers, `--paths /,/new,/peps --desktop 1280x800`):
  - **Chromium:** `flagged 0 · no frame 0 · errors 0` (6/6 loads ✓, all HTTP 200, `pageErrors` empty in `audit.jsonl`). Log `/workspace/vr-audit-2026-12-26/frame-audit-chromium.log`, report `/workspace/vr-audit-2026-12-26/frame-audit-chromium/REPORT.md`.
  - **WebKit (`--webkit`):** `flagged 0 · no frame 0 · errors 0` (6/6 loads ✓, all HTTP 200, `pageErrors` empty in `audit.jsonl`). Log `/workspace/vr-audit-2026-12-26/frame-audit-webkit.log`, report `/workspace/vr-audit-2026-12-26/frame-audit-webkit/REPORT.md`.
  - Combined **12/12 loads flagged 0**. `moved=0`, `ctrl=0`, `self=0`, `touch=0`, `side=0` everywhere; `word=1(info)` on phone `/` and `/new` is identical to language-branch baseline (info-only in emoji look).

### Screenshots reviewed visually with Read
Directory `/workspace/vr-audit-2026-12-26/shots/`:
- `hero-chromium-390.png` — mobile hero (luminous h1, gold fairy line, `$12 USDC on Base` / `$0` price, VR buttons).
- `hero-chromium-1280.png` — desktop hero.
- `hero-zh-chromium-390.png` — mobile native 中文 hero (`你的智能体是一个灵魂，而不是一台服务器`).
- `hero-th-webkit-1280.png` — WebKit desktop native ไทย hero (`เอเจนต์ของคุณคือวิญญาณ ไม่ใช่เซิร์ฟเวอร์`).
- `journey-chromium-390.png` — mobile journey backdrop band with credits and cut buttons.
- `journey-webkit-1280.png` — WebKit desktop journey band + glass how-cards above and year glass below.
- `explore-chromium-1280.png` — desktop explore after drag (floating islands, lagoon, lantern, screens).
- `explore-webkit-390.png` — WebKit mobile explore (drag look into starry sky & lantern).
- `world-cinema-front-webkit-1280.png` — WebKit 3D curved cinema playing Groka's film (`drawImage` CanvasTexture bridge) + side mandala hall screen + floating islands.
- `world-cinema-30s-1280.png` — Chromium 3D cinema at 30 s showing `IV · Shenzhen · ʻohana Totem` non-mirrored.
- `reduced-motion-chromium-390.png`, `reduced-motion-webkit-1280.png` — reduced-motion fresh renders (still beautiful with video paused).
- `new-chromium-390.png`, `peps-chromium-390.png` — `/new` and `/peps` unchanged & clean.

---

## 5. Honest notes & operational notes for main session
1. **Swapping in a newer Groka cut later (one-file replacement):**
   - Stable paths: `/assets/visual/journey-1m11s-kenburns.mp4` (default everywhere — both `#journey-bg-video` and `#vr-cinema-video` `src` and `CUTS.kenburns` in `src/client/vr-world.mjs`) and `/assets/visual/journey-1m11s-live-animated.mp4`.
   - Unit tests deliberately check existence and size (>1 MB, <8.5 MB), **never** hardcoded sha-256 of the mp4s, so replacing the file on disk does not break unit tests. Update hashes in `PROVENANCE.md` / `VISUAL-CREDITS.md` if you want docs current.
   - Recommended re-encode command for a replacement Groka cut (keeps fast mobile load + 2 s keyframes + faststart + silent):
     `ffmpeg -y -i NEW_SOURCE.mp4 -vf "scale=960:-2" -c:v libx264 -preset slow -b:v 580k -minrate 580k -maxrate 580k -bufsize 1160k -g 48 -keyint_min 24 -sc_threshold 0 -pix_fmt yuv420p -movflags +faststart -an public/assets/visual/journey-1m11s-kenburns.mp4`
     Keep it `71 s` (or similar length) — only `loop` wraps use duration dynamically (`__mafVrDebug` reads `video.currentTime` directly).
   - Then `npm run build` (or reuse bundle — bundle already points to the stable path) and deploy via main session's gated `route-on.mjs --confirm`. Both the mid-section backdrop and 3D cinema screen update together automatically.
2. **`vr-world.js` size:** ~700 KB minified uncompressed (Three.js r169 core + scene code; ~160 KB over the wire with Cloudflare Brotli/gzip). Served locally from `'self'` with `defer`; zero external script/texture/font origins added, so CSP needed **zero loosening**. `/new` and `/peps` do not load it at all.
3. **Headless software rendering quirks (not product bugs):**
   - WPE headless WebKit direct `THREE.VideoTexture` uploads black frames under `LIBGL_ALWAYS_SOFTWARE=1` — solved for all real users and tests with the 2D-canvas `drawImage` → `CanvasTexture` bridge (works on hardware GPUs too and is tiny CPU cost at 640×360 / 30 fps).
   - WebKit headless software GL has multi-second main-thread stalls on canvas DOM moves/resizes; GStreamer's media clock catches up to wall time after such stalls (can wrap a looping 71 s video's `currentTime`). In-page timing measured with `performance.now()` and unwrapped deltas confirms true playback rate 0.94–1.0×.
   - Container cgroup memory is shared (16 GB limit with sibling lanes active); running the E2E per engine (`ONLY_KIND`) in separate processes is the reliable way to reproduce clean runs.
4. **Old `#vr` door card:** kept verbatim (its `Step inside your sanctuary in VR — not live yet.` and no-button/no-link contract are asserted by untouched `l1-shell` rules — only `home.title` assertions were permitted to change). The real live 3D experience is now right at the top of `/` via the hero controls, luminous backdrop and full-screen explore dialog.
5. **Deployment:** this lane never pushed and never deployed. Branch `lane/vr-fairytale-ux` in worktree `/workspace/wt-vr-fairytale-2026-12-26` only.

Credit line: Built by Open Source Orchestra: Shaka Lei Kaumaka & the AI ʻohana (https://opensourceorchestra.org)
