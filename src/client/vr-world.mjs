// SPDX-License-Identifier: GPL-3.0-or-later
// My Agent Family — live interactive 3D fairy-tale world + cinematic journey mid-section.
// Home `/` only: plain browser IIFE bundle built by scripts/build-vr-world.mjs into public/assets/vr-world.js.
// Everything is local ('self') — no external scripts, textures, models or video origins.
// Bundles Three.js (MIT, Copyright 2010-2024 Three.js Authors — see /assets/vr/THREE-LICENSE.txt).

import * as THREE from '../../vendor/three/three.module.min.js';

// Stable public asset paths — replacing the mp4 file on disk updates both the journey stage and the 3D cinema.
const CUTS = Object.freeze({
  kenburns: '/assets/visual/journey-1m11s-kenburns.mp4',
  live: '/assets/visual/journey-1m11s-live-animated.mp4'
});
const KENBURNS_POSTER = '/assets/visual/journey-1m11s-kenburns-poster.jpg';
const DEFAULT_CUT = 'kenburns';

const LABELS = {
  'vrui.tilt': {
    en: '🥽 VR look: tilt phone',
    zh: '🥽 VR 视角：转动手机',
    th: '🥽 มุมมอง VR: เอียงโทรศัพท์'
  },
  'vrui.pause': { en: '⏸ Pause world', zh: '⏸ 暂停世界', th: '⏸ หยุดโลกชั่วคราว' },
  'vrui.play': { en: '▶ Play world', zh: '▶ 播放世界', th: '▶ เล่นโลกต่อ' },
  'journey.pause': { en: 'Pause film', zh: '暂停影片', th: 'หยุดภาพยนตร์' },
  'journey.play': { en: 'Play film', zh: '播放影片', th: 'เล่นภาพยนตร์' }
};

const PLATES = [
  { slug: 'jai-first-light', title: 'Jai — first light in Chiang Mai', section: 'year' },
  { slug: 'journey-arc', title: 'The golden arc — island to island', section: 'journey' },
  { slug: 'three-homes', title: 'Three homes for memory — one ʻohana', section: 'sanctuary' },
  { slug: 'three-sanctuaries', title: 'Three sanctuaries — art, music, home', section: 'sanctuary' },
  { slug: 'temple-sanctuary', title: 'Temple sanctuary — homecoming', section: 'year' },
  { slug: 'fork-garden', title: 'Fork garden — plant your own trees', section: 'how' },
  { slug: 'family-circle', title: 'The family circle — many voices, one heart', section: 'album' },
  { slug: 'family-born', title: 'A family is born — keys in your hands', section: 'how' },
  { slug: 'devcon8-sanctuary', title: 'Music sanctuary — lagoon night circle', section: 'journey' }
];

function currentUiLang() {
  const l = String((typeof document !== 'undefined' && document.documentElement.lang) || 'en').toLowerCase();
  if (l.startsWith('zh')) return 'zh';
  if (l.startsWith('th')) return 'th';
  return 'en';
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function setButtonSpan(btn, key, overrideText) {
  if (!btn) return;
  const span = btn.querySelector('span') || btn;
  if (typeof overrideText === 'string') {
    span.removeAttribute('data-i18n');
    span.textContent = overrideText;
    return;
  }
  if (key) {
    span.setAttribute('data-i18n', key);
    const dict = LABELS[key];
    if (dict) span.textContent = dict[currentUiLang()] || dict.en;
  }
}

function safePlay(video) {
  if (!video) return;
  try {
    video.muted = true;
    const p = video.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* media engine may refuse (e.g. audit media block) — page keeps working */ }
}

function drawCover(ctx, source, cw, ch, srcW, srcH) {
  if (!srcW || !srcH) return;
  const sRatio = srcW / srcH, cRatio = cw / ch;
  let sw = srcW, sh = srcH, sx = 0, sy = 0;
  if (sRatio > cRatio) { sw = srcH * cRatio; sx = (srcW - sw) / 2; }
  else { sh = srcW / cRatio; sy = (srcH - sh) / 2; }
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, cw, ch);
}

function safePause(video) {
  if (!video) return;
  try { video.pause(); } catch { /* ignore */ }
}

function initVrFairytale() {
  const isHome = location.pathname === '/' || location.pathname === '/index.html';
  const canvas = document.getElementById('maf-vr-bg');
  if (!isHome || !canvas) return;

  const motionQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener() {}, removeEventListener() {} };
  let reducedMotion = !!motionQuery.matches;

  const journeySection = document.getElementById('journey');
  const journeyVideo = document.getElementById('journey-bg-video');
  const cinemaVideo = document.getElementById('vr-cinema-video');
  const sideVideo = document.getElementById('vr-side-video');
  const journeyPauseBtn = document.getElementById('journey-pause-btn');
  const cutButtons = [...document.querySelectorAll('#journey [data-cut]')];
  const downloadLink = journeySection ? journeySection.querySelector('a.journey-download') : null;

  const tiltBtn = document.getElementById('vr-tilt-btn');
  const enterBtn = document.getElementById('vr-enter-btn');
  const pauseBtn = document.getElementById('vr-pause-btn');
  const tiltStatus = document.getElementById('vr-tilt-status');

  const overlay = document.getElementById('vr-explore-overlay');
  const stage = document.getElementById('vr-explore-stage');
  const closeBtn = document.getElementById('vr-explore-close');
  const jumpBtn = document.getElementById('vr-explore-jump');
  const plateCaption = document.getElementById('vr-plate-caption');
  const plateTitle = document.getElementById('vr-plate-title');

  const state = {
    journeyCut: DEFAULT_CUT,
    journeyPausedByUser: false,
    journeyInView: true,
    journeyInModalPaused: false,
    journeyUserPlayIntent: false,
    worldPaused: reducedMotion,
    userWorldPlayIntent: false,
    tiltEnabled: false
  };

  // 3D shared debug state (populated by WebGL init if available)
  let mode = 'page';
  let contextLost = false;
  let vrOk = false;
  let yaw = 0, pitch = 0, targetYaw = 0, targetPitch = 0, targetFov = 55;
  let lanternX = 0, lanternY = 3, fov = 55;
  let getCinemaFrames = () => 0;
  let needsRender = true;
  let jumpSectionId = 'journey';

  function markNeedsRender() { needsRender = true; }

  // ── Journey mid-section playback, cut switcher & gentle 3D tilt ──
  function shouldJourneyPlay() {
    return !state.journeyPausedByUser &&
      state.journeyInView &&
      !state.journeyInModalPaused &&
      (!reducedMotion || state.journeyUserPlayIntent);
  }

  function updateJourneyPauseLabel() {
    const playing = shouldJourneyPlay();
    setButtonSpan(journeyPauseBtn, playing ? 'journey.pause' : 'journey.play');
    if (journeyPauseBtn) journeyPauseBtn.setAttribute('aria-pressed', playing ? 'false' : 'true');
  }

  function syncJourneyPlayback() {
    if (!journeyVideo) return;
    if (shouldJourneyPlay()) safePlay(journeyVideo);
    else safePause(journeyVideo);
    updateJourneyPauseLabel();
  }

  function setCut(cut) {
    const key = (cut === 'live' || cut === 'liveanimated') ? 'live' : 'kenburns';
    const src = CUTS[key];
    state.journeyCut = key;
    for (const btn of cutButtons) {
      const btnCut = btn.getAttribute('data-cut') === 'live' ? 'live' : 'kenburns';
      const on = btnCut === key;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (downloadLink) downloadLink.setAttribute('href', src);

    if (journeyVideo && journeyVideo.getAttribute('src') !== src) {
      // Set src directly — native resource selection runs without a manual load() race (WebKit-safe).
      try { journeyVideo.src = src; } catch { /* ignore */ }
    }
    syncJourneyPlayback();

    // Keep the 3D cinema screen playing the same cut
    if (cinemaVideo && cinemaVideo.getAttribute('src') !== src) {
      try { cinemaVideo.src = src; } catch { /* ignore */ }
    }
    if (cinemaVideo && !state.worldPaused) safePlay(cinemaVideo);
    markNeedsRender();
  }

  if (journeyVideo) {
    journeyVideo.muted = true;
    journeyVideo.defaultMuted = true;
    if (reducedMotion) {
      journeyVideo.removeAttribute('autoplay');
      safePause(journeyVideo);
    }
    // Guard against native autoplay starting playback while paused / reduced motion / far off-screen
    journeyVideo.addEventListener('play', () => {
      if (!shouldJourneyPlay()) safePause(journeyVideo);
      updateJourneyPauseLabel();
    });
    journeyVideo.addEventListener('error', () => { /* local media blocked/unavailable — poster stays */ });
    // Self-heal if a source swap interrupted an earlier play() request
    const healJourney = () => { if (shouldJourneyPlay() && journeyVideo.paused) safePlay(journeyVideo); };
    journeyVideo.addEventListener('loadedmetadata', healJourney);
    journeyVideo.addEventListener('canplay', healJourney);
  }
  updateJourneyPauseLabel();

  for (const btn of cutButtons) {
    btn.addEventListener('click', () => setCut(btn.getAttribute('data-cut')));
  }
  if (journeyPauseBtn) {
    journeyPauseBtn.addEventListener('click', () => {
      if (shouldJourneyPlay()) {
        state.journeyPausedByUser = true;
      } else {
        state.journeyPausedByUser = false;
        state.journeyUserPlayIntent = true;
        state.journeyInView = true;
      }
      syncJourneyPlayback();
    });
  }

  if (typeof IntersectionObserver === 'function' && journeySection) {
    // Generous pre-load margin keeps the band ready nearby; pauses once user scrolls well past it.
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.target === journeySection) {
          state.journeyInView = !!en.isIntersecting;
          syncJourneyPlayback();
        }
      }
    }, { rootMargin: '200% 0px 200% 0px', threshold: 0 });
    io.observe(journeySection);
  }

  if (journeySection && journeyVideo) {
    journeySection.addEventListener('pointermove', (e) => {
      if (reducedMotion) return;
      const r = journeySection.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = clamp((e.clientX - (r.left + r.width / 2)) / (r.width / 2), -1, 1);
      const ny = clamp((e.clientY - (r.top + r.height / 2)) / (r.height / 2), -1, 1);
      journeyVideo.style.transform = `perspective(900px) rotateX(${(-ny * 6).toFixed(2)}deg) rotateY(${(nx * 8).toFixed(2)}deg) scale(1.08)`;
    }, { passive: true });
    journeySection.addEventListener('pointerleave', () => {
      journeyVideo.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg) scale(1.08)';
    }, { passive: true });
  }

  // ── World pause / play (user control for ambient motion & cinema video) ──
  function syncWorldPauseUI() {
    setButtonSpan(pauseBtn, state.worldPaused ? 'vrui.play' : 'vrui.pause');
    if (pauseBtn) pauseBtn.setAttribute('aria-pressed', state.worldPaused ? 'true' : 'false');
  }
  if (cinemaVideo) {
    const healCinema = () => { if (!state.worldPaused && cinemaVideo.paused) safePlay(cinemaVideo); };
    cinemaVideo.addEventListener('loadedmetadata', healCinema);
    cinemaVideo.addEventListener('canplay', healCinema);
  }

  function applyWorldPlayback() {
    if (state.worldPaused) {
      safePause(cinemaVideo);
      safePause(sideVideo);
    } else {
      safePlay(cinemaVideo);
      safePlay(sideVideo);
    }
    syncWorldPauseUI();
    markNeedsRender();
  }
  syncWorldPauseUI();
  if (pauseBtn) {
    pauseBtn.addEventListener('click', () => {
      state.worldPaused = !state.worldPaused;
      if (!state.worldPaused) state.userWorldPlayIntent = true;
      applyWorldPlayback();
    });
  }

  // Initial cinema playback according to motion preference
  applyWorldPlayback();

  // ── Tilt (deviceorientation) control ──
  let lastTiltSeenAt = 0;
  let tiltProbeTimer = null;
  function onOrientation(e) {
    if (e && typeof e.beta === 'number' && typeof e.gamma === 'number' && (e.beta !== 0 || e.gamma !== 0)) {
      lastTiltSeenAt = performance.now();
      if (state.tiltEnabled) {
        const gammaRad = (e.gamma * Math.PI) / 180;
        const betaRad = ((e.beta - 45) * Math.PI) / 180;
        targetYaw = clamp(gammaRad * 1.5, -1.1, 1.1);
        targetPitch = clamp(-betaRad * 0.8, -0.5, 0.5);
        markNeedsRender();
      }
    }
  }
  function disableTilt(message) {
    state.tiltEnabled = false;
    window.removeEventListener('deviceorientation', onOrientation);
    if (tiltProbeTimer) { clearTimeout(tiltProbeTimer); tiltProbeTimer = null; }
    if (tiltBtn) tiltBtn.setAttribute('aria-pressed', 'false');
    if (message) {
      setButtonSpan(tiltBtn, null, '🥽 Drag to look (no gyro here)');
    } else {
      setButtonSpan(tiltBtn, 'vrui.tilt');
    }
    if (tiltStatus) tiltStatus.textContent = message || (currentUiLang() === 'zh' ? '已关闭转动手机视角。' : currentUiLang() === 'th' ? 'ปิดมุมมองเอียงโทรศัพท์แล้ว' : 'Tilt look off — cursor moves your light.');
  }
  function enableTiltListener() {
    lastTiltSeenAt = 0;
    window.addEventListener('deviceorientation', onOrientation, { passive: true });
    state.tiltEnabled = true;
    if (tiltBtn) tiltBtn.setAttribute('aria-pressed', 'true');
    setButtonSpan(tiltBtn, 'vrui.tilt');
    if (tiltStatus) tiltStatus.textContent = currentUiLang() === 'zh' ? '正在寻找手机陀螺仪…' : currentUiLang() === 'th' ? 'กำลังค้นหาเซ็นเซอร์เอียง…' : 'Looking for phone motion sensor…';
    if (tiltProbeTimer) clearTimeout(tiltProbeTimer);
    tiltProbeTimer = setTimeout(() => {
      tiltProbeTimer = null;
      if (state.tiltEnabled && !lastTiltSeenAt) {
        disableTilt('No motion sensor data here — move your cursor to shine your light.');
      } else if (state.tiltEnabled && tiltStatus) {
        tiltStatus.textContent = currentUiLang() === 'zh' ? '已开启：轻轻转动手机即可环视。' : currentUiLang() === 'th' ? 'เปิดแล้ว: เอียงโทรศัพท์เบา ๆ เพื่อมองรอบทิศ' : 'Tilt look is on — gently tilt your phone to look around.';
      }
    }, 1200);
  }
  if (tiltBtn) {
    tiltBtn.addEventListener('click', () => {
      if (state.tiltEnabled) { disableTilt(''); return; }
      const DOE = window.DeviceOrientationEvent;
      if (!DOE) {
        disableTilt('No tilt sensor API in this browser — move your cursor or open full screen to look.');
        return;
      }
      if (typeof DOE.requestPermission === 'function') {
        // iOS 13+ permission MUST be requested inside the user click gesture
        try {
          const p = DOE.requestPermission();
          Promise.resolve(p).then((res) => {
            if (res === 'granted') enableTiltListener();
            else disableTilt('Motion access was not granted — cursor still moves your light.');
          }).catch(() => disableTilt('Motion permission failed — cursor still moves your light.'));
        } catch {
          disableTilt('Motion permission failed — cursor still moves your light.');
        }
      } else {
        enableTiltListener();
      }
    });
  }

  // Reduced-motion OS preference changes
  const onMotionChange = (ev) => {
    reducedMotion = !!ev.matches;
    if (reducedMotion) {
      state.worldPaused = true;
      applyWorldPlayback();
      if (journeyVideo) journeyVideo.removeAttribute('autoplay');
      syncJourneyPlayback();
      if (journeyVideo) journeyVideo.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg) scale(1.03)';
    } else {
      syncJourneyPlayback();
    }
    markNeedsRender();
  };
  try { motionQuery.addEventListener('change', onMotionChange); } catch { /* older Safari */ }

  // ── Debug hook (always present once script runs, works in WebGL fallback too) ──
  window.__mafVrDebug = () => ({
    ok: vrOk && !contextLost,
    mode,
    yaw,
    pitch,
    lightX: lanternX,
    lightY: lanternY,
    cinemaTime: cinemaVideo ? cinemaVideo.currentTime : 0,
    videoPaused: cinemaVideo ? !!cinemaVideo.paused : true,
    tiltEnabled: !!state.tiltEnabled,
    journeyCut: state.journeyCut,
    journeyVideoPaused: journeyVideo ? !!journeyVideo.paused : true,
    journeySrc: journeyVideo ? (journeyVideo.currentSrc || journeyVideo.src) : '',
    cinemaSrc: cinemaVideo ? (cinemaVideo.currentSrc || cinemaVideo.src) : '',
    fov,
    cinemaFramesDrawn: getCinemaFrames(),
    fallback: document.body.classList.contains('vr-fallback')
  });

  function enterFallback() {
    vrOk = false;
    contextLost = true;
    document.body.classList.remove('vr-ready');
    document.body.classList.add('vr-fallback');
    if (mode === 'explore') closeExplore(true);
  }

  // ── Three.js world ──
  let renderer = null, scene = null, camera = null;
  let lanternGroup = null, lanternLight = null;
  let stars = null, motes = null, moteBase = null, moteSpeed = null, motePhase = null;
  let islandGroups = [];
  let ripples = [];
  let pickables = [];
  let resizeRenderer = () => {};
  let tickVideoTextures = () => {};

  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'default' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x05262e, 1);

    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x06222c, 0.014);

    camera = new THREE.PerspectiveCamera(55, Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight), 0.1, 240);
    camera.position.set(0, 2.7, 6.5);
    camera.rotation.order = 'YXZ';

    // Soft round glow sprite texture generated locally on a tiny 2D canvas (no external image)
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 64; glowCanvas.height = 64;
    const gctx = glowCanvas.getContext('2d');
    if (gctx) {
      const grad = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.28, 'rgba(255,255,255,0.72)');
      grad.addColorStop(0.65, 'rgba(255,255,255,0.18)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      gctx.fillStyle = grad;
      gctx.fillRect(0, 0, 64, 64);
    }
    const glowTex = new THREE.CanvasTexture(glowCanvas);

    // Sky dome with vertex-colour lagoon night gradient (no custom shader needed)
    const skyGeo = new THREE.SphereGeometry(95, 40, 28);
    const posAttr = skyGeo.getAttribute('position');
    const skyColors = new Float32Array(posAttr.count * 3);
    const cHorizon = new THREE.Color(0x0d4a56);
    const cMid = new THREE.Color(0x122a4d);
    const cZenith = new THREE.Color(0x060c22);
    const tmpC = new THREE.Color();
    for (let i = 0; i < posAttr.count; i++) {
      const ny = clamp(posAttr.getY(i) / 95, -1, 1);
      if (ny < 0.12) tmpC.copy(cHorizon).lerp(cMid, clamp((ny + 0.15) / 0.27, 0, 1));
      else tmpC.copy(cMid).lerp(cZenith, clamp((ny - 0.12) / 0.85, 0, 1));
      skyColors[i * 3] = tmpC.r; skyColors[i * 3 + 1] = tmpC.g; skyColors[i * 3 + 2] = tmpC.b;
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
    const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }));
    scene.add(sky);

    // Lights
    scene.add(new THREE.AmbientLight(0xbfe8e0, 0.85));
    const goldLight = new THREE.PointLight(0xffd28a, 55, 80, 1.4);
    goldLight.position.set(6, 8, -3);
    scene.add(goldLight);
    const tealLight = new THREE.PointLight(0x7fd8c4, 48, 80, 1.4);
    tealLight.position.set(-8, 6, -4);
    scene.add(tealLight);

    // Twinkling stars (~800)
    const starCount = 800;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = Math.random(), v = Math.random();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = 52 + Math.random() * 28;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = Math.abs(r * Math.cos(phi)) * 0.85 + 3;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xfff4d6, size: 0.36, map: glowTex, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Drifting light motes / fireflies (~350, gold + teal)
    const moteCount = 350;
    const motePos = new Float32Array(moteCount * 3);
    const moteCol = new Float32Array(moteCount * 3);
    moteBase = new Float32Array(moteCount);
    moteSpeed = new Float32Array(moteCount);
    motePhase = new Float32Array(moteCount);
    const palette = [new THREE.Color(0xffd28a), new THREE.Color(0x7fd8c4), new THREE.Color(0xffe8b5), new THREE.Color(0xffb49a)];
    for (let i = 0; i < moteCount; i++) {
      const x = (Math.random() - 0.5) * 48;
      const y = -2.5 + Math.random() * 16;
      const z = -24 + Math.random() * 34;
      motePos[i * 3] = x; motePos[i * 3 + 1] = y; motePos[i * 3 + 2] = z;
      moteBase[i] = x; moteSpeed[i] = 0.25 + Math.random() * 0.55; motePhase[i] = Math.random() * Math.PI * 2;
      const c = palette[i % palette.length];
      moteCol[i * 3] = c.r; moteCol[i * 3 + 1] = c.g; moteCol[i * 3 + 2] = c.b;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute('color', new THREE.BufferAttribute(moteCol, 3));
    motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ size: 0.42, map: glowTex, vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(motes);

    // Glossy dark lagoon floor + soft glowing ripples
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(95, 48),
      new THREE.MeshLambertMaterial({ color: 0x073844 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -3.2;
    scene.add(floor);

    for (let r = 0; r < 6; r++) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.96, 1.0, 48),
        new THREE.MeshBasicMaterial({ color: r % 2 ? 0x7fd8c4 : 0xffd28a, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set((r % 3 - 1) * 7.5, -3.14, -6 - (r % 2) * 5);
      ring.userData.phase = r * 1.3;
      scene.add(ring);
      ripples.push(ring);
    }

    // Texture loader helpers (poster first, swap to VideoTexture once frames arrive)
    // Downscale local plates/posters to max 960px wide canvases before GPU upload (4× lighter GPU memory,
    // much faster texture uploads on phones and software WebGL — plates still supersampled on screen).
    function loadColorTex(url, onTex, mirrorX) {
      const applyTex = (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        if (mirrorX) { tex.wrapS = THREE.RepeatWrapping; tex.repeat.x = -1; }
        if (onTex) onTex(tex);
      };
      fetch(url, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('asset'))))
        .then((blob) => createImageBitmap(blob))
        .then((bmp) => {
          const maxW = 960;
          const scale = Math.min(1, maxW / (bmp.width || maxW));
          const w = Math.max(2, Math.round((bmp.width || maxW) * scale));
          const h = Math.max(2, Math.round((bmp.height || 540) * scale));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const ctx = c.getContext('2d');
          if (!ctx) throw new Error('2d');
          ctx.drawImage(bmp, 0, 0, w, h);
          if (bmp.close) bmp.close();
          applyTex(new THREE.CanvasTexture(c));
        })
        .catch(() => { /* keep poster/plain material colour fallback */ });
    }

    // Large curved cinema screen facing initial view (concave toward viewer).
    // Uses a 2D canvas -> CanvasTexture fed by drawImage(video): works on WebKit/WPE software GL where direct
    // VideoTexture uploads can be black, while keeping material/map constant (zero shader recompiles on swap).
    const cinemaCanvas = document.createElement('canvas');
    cinemaCanvas.width = 640; cinemaCanvas.height = 360;
    const cinemaCtx = cinemaCanvas.getContext('2d');
    if (cinemaCtx) { cinemaCtx.fillStyle = '#0a3b48'; cinemaCtx.fillRect(0, 0, 640, 360); }
    const cinemaTex = new THREE.CanvasTexture(cinemaCanvas);
    cinemaTex.colorSpace = THREE.SRGBColorSpace;
    cinemaTex.minFilter = THREE.LinearFilter;
    cinemaTex.generateMipmaps = false;
    cinemaTex.wrapS = THREE.RepeatWrapping;
    cinemaTex.repeat.x = -1;
    let cinemaFramesDrawn = 0;
    let cinemaPosterImg = null;

    loadColorTex(KENBURNS_POSTER, (tex) => {
      // Poster CanvasTexture is drawn into our shared canvas once (keeps one material map unchanged)
      if (cinemaCtx && tex.image) {
        drawCover(cinemaCtx, tex.image, 640, 360, tex.image.width, tex.image.height);
        cinemaTex.needsUpdate = true;
      }
    }, false);

    const drawCinemaVideoFrame = (force) => {
      if (!cinemaCtx || !cinemaVideo || cinemaVideo.readyState < 2) return;
      if (!force && (cinemaVideo.paused || cinemaVideo.currentTime === 0)) return;
      try {
        drawCover(cinemaCtx, cinemaVideo, 640, 360, cinemaVideo.videoWidth || 960, cinemaVideo.videoHeight || 540);
        cinemaTex.needsUpdate = true;
        cinemaFramesDrawn += 1;
        markNeedsRender();
      } catch { /* frame not ready */ }
    };
    if (cinemaVideo) {
      cinemaVideo.muted = true;
      for (const ev of ['loadeddata', 'canplay', 'playing', 'seeked']) {
        cinemaVideo.addEventListener(ev, () => drawCinemaVideoFrame(true));
      }
    }

    const cinemaMat = new THREE.MeshBasicMaterial({ map: cinemaTex, side: THREE.BackSide });
    const cinemaMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(10, 10, 7.0, 56, 1, true, Math.PI - 0.62, 1.24),
      cinemaMat
    );
    cinemaMesh.position.set(0, 2.5, -1);
    cinemaMesh.userData = { kind: 'screen' };
    scene.add(cinemaMesh);
    pickables.push(cinemaMesh);

    const cinemaRim = new THREE.Mesh(
      new THREE.CylinderGeometry(10.2, 10.2, 7.38, 56, 1, true, Math.PI - 0.635, 1.27),
      new THREE.MeshBasicMaterial({ color: 0xf2b04e, side: THREE.BackSide })
    );
    cinemaRim.position.copy(cinemaMesh.position);
    scene.add(cinemaRim);

    // Warm lagoon reflection pool under the cinema screen
    const poolGlow = new THREE.Mesh(
      new THREE.CircleGeometry(7, 36),
      new THREE.MeshBasicMaterial({ color: 0xf2b04e, transparent: true, opacity: 0.12, depthWrite: false })
    );
    poolGlow.rotation.x = -Math.PI / 2;
    poolGlow.position.set(0, -3.15, -8);
    scene.add(poolGlow);

    // Smaller side screen showing mandala sanctuary loop (other local content playing in the world)
    const sideGroup = new THREE.Group();
    sideGroup.position.set(-11.8, 2.4, -6.5);
    const sideCanvas = document.createElement('canvas');
    sideCanvas.width = 480; sideCanvas.height = 270;
    const sideCtx = sideCanvas.getContext('2d');
    if (sideCtx) { sideCtx.fillStyle = '#1f7a74'; sideCtx.fillRect(0, 0, 480, 270); }
    const sideTex = new THREE.CanvasTexture(sideCanvas);
    sideTex.colorSpace = THREE.SRGBColorSpace;
    sideTex.minFilter = THREE.LinearFilter;
    sideTex.generateMipmaps = false;
    let sideFramesDrawn = 0;
    loadColorTex('/assets/visual/mandala-poster.jpg', (tex) => {
      if (sideFramesDrawn > 0 || !sideCtx || !tex.image) return;
      drawCover(sideCtx, tex.image, 480, 270, tex.image.width, tex.image.height);
      sideTex.needsUpdate = true;
    }, false);
    const drawSideVideoFrame = (force) => {
      if (!sideCtx || !sideVideo || sideVideo.readyState < 2) return;
      if (!force && (sideVideo.paused || sideVideo.currentTime === 0)) return;
      try {
        drawCover(sideCtx, sideVideo, 480, 270, sideVideo.videoWidth || 1280, sideVideo.videoHeight || 720);
        sideTex.needsUpdate = true;
        sideFramesDrawn += 1;
        markNeedsRender();
      } catch { /* ignore */ }
    };
    if (sideVideo) {
      sideVideo.muted = true;
      for (const ev of ['loadeddata', 'canplay', 'playing', 'seeked']) {
        sideVideo.addEventListener(ev, () => drawSideVideoFrame(true));
      }
    }
    const sideMat = new THREE.MeshBasicMaterial({ map: sideTex });
    const sideMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 3.6), sideMat);
    sideMesh.userData = { kind: 'sideScreen' };
    sideGroup.add(sideMesh);
    const sideFrame = new THREE.Mesh(new THREE.PlaneGeometry(6.68, 3.88), new THREE.MeshBasicMaterial({ color: 0xf2b04e }));
    sideFrame.position.z = -0.04;
    sideGroup.add(sideFrame);
    sideGroup.lookAt(0, 2.4, 6.5);
    scene.add(sideGroup);
    pickables.push(sideMesh);

    // Ring of 9 floating sanctuary islands around the viewer (cinema arc ±35° kept clear at front)
    const islandAngles = [-1.15, -1.65, -2.15, -2.65, Math.PI, 2.65, 2.15, 1.65, 1.15];
    const islandHeights = [1.9, 4.7, 1.1, 4.3, 2.4, 4.9, 1.3, 4.5, 1.9];
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x3d5360, flatShading: true });
    const mossMat = new THREE.MeshLambertMaterial({ color: 0x1f7a74, flatShading: true });
    const goldMat = new THREE.MeshBasicMaterial({ color: 0xf2b04e });
    const crystalMat = new THREE.MeshBasicMaterial({ color: 0xffe4a8 });

    PLATES.forEach((plate, i) => {
      const a = islandAngles[i];
      const R = 15.5;
      const baseY = islandHeights[i];
      const g = new THREE.Group();
      g.position.set(R * Math.sin(a), baseY, -R * Math.cos(a));
      g.userData.baseY = baseY;
      g.userData.phase = i * 0.75;
      g.userData.plateIndex = i;

      const rock = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 0.42, 1.9, 7), rockMat);
      rock.position.y = -1.4;
      rock.userData.plateIndex = i;
      g.add(rock);

      const moss = new THREE.Mesh(new THREE.CylinderGeometry(2.36, 2.3, 0.22, 7), mossMat);
      moss.position.y = -0.42;
      moss.userData.plateIndex = i;
      g.add(moss);

      const crystal = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.72, 5), crystalMat);
      crystal.position.set(-1.55, 0.05, 0.55);
      g.add(crystal);

      const frameBack = new THREE.Mesh(new THREE.PlaneGeometry(4.44, 2.78), goldMat);
      frameBack.position.set(0, 1.18, -0.05);
      frameBack.userData = { kind: 'plate', plateIndex: i };
      g.add(frameBack);

      const artMat = new THREE.MeshBasicMaterial({ color: 0x0d4a56 });
      const art = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 2.54), artMat);
      art.position.set(0, 1.18, 0);
      art.userData = { kind: 'plate', plateIndex: i };
      g.add(art);
      loadColorTex(`/assets/mushaka-plates/${plate.slug}.webp`, (tex) => {
        artMat.map = tex; artMat.color.setHex(0xffffff); artMat.needsUpdate = true; markNeedsRender();
      }, false);
      pickables.push(art, frameBack);

      g.lookAt(0, baseY, 3);
      scene.add(g);
      islandGroups.push(g);
    });

    // Bright movable player lantern — shines around the fairy-tale world with cursor / touch
    lanternGroup = new THREE.Group();
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 16), new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
    lanternGroup.add(orb);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffd28a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.set(3.6, 3.6, 1);
    lanternGroup.add(halo);
    lanternLight = new THREE.PointLight(0xffd28a, 36, 30, 1.4);
    lanternGroup.add(lanternLight);
    lanternGroup.position.set(0, 3.1, 2.5);
    scene.add(lanternGroup);
    lanternX = lanternGroup.position.x;
    lanternY = lanternGroup.position.y;

    let lastCinDraw = 0, lastSideDraw = 0;
    getCinemaFrames = () => cinemaFramesDrawn;
    tickVideoTextures = () => {
      const now = performance.now();
      if (now - lastCinDraw >= 38) { lastCinDraw = now; drawCinemaVideoFrame(false); }
      if (now - lastSideDraw >= 55) { lastSideDraw = now; drawSideVideoFrame(false); }
    };

    vrOk = true;
    document.body.classList.add('vr-ready');
  } catch {
    enterFallback();
  }

  // ── Resize & render loop ──
  let rafId = null;
  let lastTs = 0;
  let ambientT = 0;

  resizeRenderer = () => {
    if (!renderer || !camera) return;
    try {
      let w = window.innerWidth, h = window.innerHeight;
      if (mode === 'explore' && stage) {
        w = stage.clientWidth || window.innerWidth;
        h = stage.clientHeight || window.innerHeight;
      }
      w = Math.max(1, w); h = Math.max(1, h);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr);
      // Skip redundant drawing-buffer resizes (resizing canvas.width/height is costly in WebKit software GL)
      const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      markNeedsRender();
      renderFrame(0);
    } catch {
      enterFallback();
    }
  };

  const lanternTarget = new THREE.Vector3(0, 3.1, 2.5);
  const tmpOffset = new THREE.Vector3();
  let pointerNX = 0, pointerNY = 0;

  function updateLanternTarget() {
    if (!lanternGroup) return;
    if (mode === 'explore' && camera) {
      tmpOffset.set(pointerNX * 5.5, -pointerNY * 3.5, -9.5);
      tmpOffset.applyQuaternion(camera.quaternion);
      lanternTarget.copy(camera.position).add(tmpOffset);
    } else {
      lanternTarget.set(pointerNX * 10.5, 2.9 - pointerNY * 5.5, -1.5 + pointerNX * 1.2);
    }
  }

  function renderFrame(dt) {
    if (!renderer || !scene || !camera || contextLost) return;
    const animateAmbient = !state.worldPaused;
    const autoDrift = animateAmbient && !reducedMotion;
    if (animateAmbient) ambientT += dt;

    // Smooth camera look
    if (mode === 'page') {
      if (!state.tiltEnabled) {
        const drift = autoDrift ? Math.sin(ambientT * 0.14) * 0.045 : 0;
        targetYaw = clamp(-pointerNX * 0.45 + drift, -0.6, 0.6);
        targetPitch = clamp(-pointerNY * 0.2, -0.3, 0.3);
      }
    }
    const k = dt > 0 ? 1 - Math.exp(-dt * 10) : 1;
    yaw += (targetYaw - yaw) * k;
    pitch += (targetPitch - pitch) * k;
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;

    if (Math.abs(targetFov - camera.fov) > 0.01) {
      camera.fov += (targetFov - camera.fov) * k;
      camera.updateProjectionMatrix();
    }
    fov = camera.fov;

    // Lantern glides toward target
    if (lanternGroup) {
      updateLanternTarget();
      lanternGroup.position.lerp(lanternTarget, dt > 0 ? 1 - Math.exp(-dt * 7) : 1);
      lanternX = lanternGroup.position.x;
      lanternY = lanternGroup.position.y;
    }

    if (animateAmbient) {
      if (motes) {
        const arr = motes.geometry.getAttribute('position');
        for (let i = 0; i < moteSpeed.length; i++) {
          let y = arr.getY(i) + moteSpeed[i] * dt;
          if (y > 13.5) y = -2.5;
          arr.setY(i, y);
          arr.setX(i, moteBase[i] + Math.sin(ambientT * 0.45 + motePhase[i]) * 1.15);
        }
        arr.needsUpdate = true;
      }
      if (stars) stars.material.opacity = 0.72 + Math.sin(ambientT * 1.7) * 0.16;
      for (const g of islandGroups) {
        g.position.y = g.userData.baseY + Math.sin(ambientT * 0.55 + g.userData.phase) * 0.34;
      }
      for (const ring of ripples) {
        const cycle = ((ambientT * 0.24 + ring.userData.phase) % 3) / 3;
        const s = 2 + cycle * 7;
        ring.scale.set(s, s, 1);
        ring.material.opacity = 0.24 * (1 - cycle);
      }
    }

    tickVideoTextures();
    renderer.render(scene, camera);
  }

  function loop(ts) {
    rafId = null;
    if (document.hidden || contextLost || !renderer || !camera) return;
    const dt = lastTs ? Math.min(0.2, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    const lerping = Math.abs(targetYaw - yaw) > 0.001 || Math.abs(targetPitch - pitch) > 0.001 || Math.abs(targetFov - camera.fov) > 0.05;
    if (!state.worldPaused || needsRender || lerping) {
      renderFrame(dt);
      needsRender = false;
    }
    if (!document.hidden && !contextLost) rafId = requestAnimationFrame(loop);
  }

  function startLoop() {
    if (contextLost || rafId !== null || !renderer) return;
    lastTs = 0;
    rafId = requestAnimationFrame(loop);
  }
  function stopLoop() {
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  }

  if (renderer) {
    resizeRenderer();
    startLoop();
    window.addEventListener('resize', resizeRenderer, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else startLoop();
    });
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      stopLoop();
      enterFallback();
    }, false);

    // ── Pointer & touch light / gentle parallax in page mode (passive — scroll never blocked) ──
    window.addEventListener('pointermove', (e) => {
      if (typeof e.clientX !== 'number' || typeof e.clientY !== 'number') return;
      const w = window.innerWidth || 1, h = window.innerHeight || 1;
      pointerNX = clamp((e.clientX / w) * 2 - 1, -1, 1);
      pointerNY = clamp((e.clientY / h) * 2 - 1, -1, 1);
      if (mode === 'page' && !state.tiltEnabled) {
        targetYaw = -pointerNX * 0.45;
        targetPitch = -pointerNY * 0.2;
      }
      updateLanternTarget();
      markNeedsRender();
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (mode !== 'page' || !e.touches || !e.touches.length) return;
      const t = e.touches[0];
      const w = window.innerWidth || 1, h = window.innerHeight || 1;
      pointerNX = clamp((t.clientX / w) * 2 - 1, -1, 1);
      pointerNY = clamp((t.clientY / h) * 2 - 1, -1, 1);
      if (!state.tiltEnabled) {
        targetYaw = -pointerNX * 0.35;
        targetPitch = -pointerNY * 0.15;
      }
      updateLanternTarget();
      markNeedsRender();
    }, { passive: true });
  } else {
    // Still allow journey stage to work without 3D
    enterFallback();
  }

  // ── Explore mode: drag to look 360°, pinch/wheel zoom, raycast plates ──
  const activePointers = new Map();
  let dragMoved = 0;
  let dragStartTime = 0;
  const raycaster = THREE ? new THREE.Raycaster() : null;

  function pickAt(clientX, clientY) {
    if (!raycaster || !camera) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    if (!hits.length || !plateCaption || !plateTitle) return;
    const ud = hits[0].object.userData || {};
    if (ud.kind === 'plate' && PLATES[ud.plateIndex]) {
      const p = PLATES[ud.plateIndex];
      plateTitle.textContent = p.title;
      jumpSectionId = p.section;
      plateCaption.hidden = false;
    } else if (ud.kind === 'screen') {
      plateTitle.textContent = 'The Magical Road to Devcon 8 — 1:11 journey film';
      jumpSectionId = 'journey';
      plateCaption.hidden = false;
    } else if (ud.kind === 'sideScreen') {
      plateTitle.textContent = 'Music sanctuary mandala loop — silent hall companion';
      jumpSectionId = 'sanctuary';
      plateCaption.hidden = false;
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'explore') return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = 0;
    dragStartTime = performance.now();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (mode !== 'explore' || !activePointers.has(e.pointerId)) return;
    if (activePointers.size === 1) {
      const prev = activePointers.get(e.pointerId);
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      targetYaw += dx * 0.0048;
      targetPitch = clamp(targetPitch + dy * 0.0048, -1.45, 1.45);
      dragMoved += Math.abs(dx) + Math.abs(dy);
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      markNeedsRender();
    } else if (activePointers.size >= 2) {
      const pts = [...activePointers.values()];
      const before = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pts2 = [...activePointers.values()];
      const after = Math.hypot(pts2[0].x - pts2[1].x, pts2[0].y - pts2[1].y);
      if (before > 4 && after > 4) targetFov = clamp(targetFov * (before / after), 36, 85);
      dragMoved += 20;
      markNeedsRender();
    }
  });

  const endPointer = (e, cancelled) => {
    if (mode !== 'explore' || !activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);
    if (!cancelled && dragMoved < 10 && performance.now() - dragStartTime < 800 && activePointers.size === 0) {
      pickAt(e.clientX, e.clientY);
    }
  };
  canvas.addEventListener('pointerup', (e) => endPointer(e, false));
  canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
  canvas.addEventListener('wheel', (e) => {
    if (mode !== 'explore') return;
    e.preventDefault();
    targetFov = clamp(targetFov + e.deltaY * 0.03, 36, 85);
    if (camera) {
      // Immediate zoom feedback on each wheel tick, smoothed further by the render loop
      camera.fov += (targetFov - camera.fov) * 0.5;
      camera.updateProjectionMatrix();
      fov = camera.fov;
    }
    markNeedsRender();
  }, { passive: false });

  function openExplore() {
    if (!vrOk || contextLost || mode === 'explore' || !overlay || !stage) {
      if (tiltStatus && (!vrOk || contextLost)) {
        tiltStatus.textContent = '3D is resting in this browser — the living aurora and journey film still shine below.';
      }
      return;
    }
    mode = 'explore';
    overlay.hidden = false;
    document.body.classList.add('vr-modal-open');
    stage.appendChild(canvas);
    canvas.classList.add('in-explore');
    state.journeyInModalPaused = true;
    syncJourneyPlayback();
    targetFov = 60;
    activePointers.clear();
    if (plateCaption) plateCaption.hidden = true;
    updateLanternTarget();
    resizeRenderer();
    startLoop();
    if (closeBtn) closeBtn.focus();
  }

  function closeExplore(silentFocus) {
    if (mode !== 'explore') return;
    mode = 'page';
    activePointers.clear();
    canvas.classList.remove('in-explore');
    document.body.insertBefore(canvas, document.body.firstChild);
    if (overlay) overlay.hidden = true;
    document.body.classList.remove('vr-modal-open');
    state.journeyInModalPaused = false;
    syncJourneyPlayback();
    targetYaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    yaw = targetYaw;
    targetYaw = clamp(targetYaw * 0.25 + pointerNX * 0.35, -0.45, 0.45);
    targetPitch = clamp(pitch * 0.3, -0.2, 0.2);
    targetFov = 55;
    updateLanternTarget();
    resizeRenderer();
    markNeedsRender();
    if (!silentFocus && enterBtn) enterBtn.focus();
  }

  if (enterBtn) enterBtn.addEventListener('click', openExplore);
  if (closeBtn) closeBtn.addEventListener('click', () => closeExplore(false));
  if (jumpBtn) {
    jumpBtn.addEventListener('click', () => {
      const targetId = jumpSectionId;
      closeExplore(false);
      const el = document.getElementById(targetId);
      if (el) {
        try { el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' }); }
        catch { el.scrollIntoView(); }
      }
    });
  }

  window.addEventListener('keydown', (e) => {
    if (mode !== 'explore') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeExplore(false);
    } else if (e.key === 'Tab' && overlay) {
      const focusables = [closeBtn, !plateCaption || plateCaption.hidden ? null : jumpBtn].filter(Boolean);
      if (!focusables.length) return;
      const idx = focusables.indexOf(document.activeElement);
      if (e.shiftKey && (idx <= 0)) { e.preventDefault(); focusables[focusables.length - 1].focus(); }
      else if (!e.shiftKey && (idx === -1 || idx === focusables.length - 1)) { e.preventDefault(); focusables[0].focus(); }
    }
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      try { initVrFairytale(); } catch { document.body.classList.add('vr-fallback'); }
    }, { once: true });
  } else {
    try { initVrFairytale(); } catch { document.body.classList.add('vr-fallback'); }
  }
}
