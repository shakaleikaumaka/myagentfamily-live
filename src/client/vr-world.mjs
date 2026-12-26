// SPDX-License-Identifier: GPL-3.0-or-later
// My Agent Family — live interactive 3D fairy-tale world + cinematic journey mid-section.
// Home `/` only: plain browser IIFE bundle built by scripts/build-vr-world.mjs into public/assets/vr-world.js.
// Everything is local ('self') — no external scripts, textures, models or video origins.
// Bundles Three.js (MIT, Copyright 2010-2024 Three.js Authors — see /assets/vr/THREE-LICENSE.txt).

import * as THREE from '../../vendor/three/three.module.min.js';

// Stable public asset paths — replacing the mp4 file on disk updates both the journey stage and the 3D cinema.
// Single journey cut only — branded hero cut (Shaka order 27 Dec 2026 05:07 BKK: no photo-still cut, no switcher).
const JOURNEY_HERO_SRC = '/assets/visual/journey-1m11s-live-animated.mp4';
const BRANDED_POSTER = '/assets/visual/journey-1m11s-branded-poster.jpg';
const DEFAULT_CUT = 'live';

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

// Live "Families born here" gallery — same-origin Worker JSON, DOM textContent only, local canvas textures only.
const GALLERY_ENDPOINT = '/api/gallery/families';
const GALLERY_MAX_FRAMES = 24;
const GALLERY_POLL_MS = 45_000;
const GALLERY_RESUME_MIN_MS = 30_000;
const GALLERY_FETCH_TIMEOUT_MS = 8_000;

const GALLERY_TEXT = {
  heading: { en: 'Families born here', zh: '在这里诞生的家庭', th: 'ครอบครัวที่เกิดที่นี่' },
  sub: {
    en: 'Every family below chose to be born here. Appears in the 3D world gallery above too — new births appear within about a minute.',
    zh: '以下每个家庭都选择在这里诞生，也会出现在上方的 3D 世界画廊中——新家庭约在 1 分钟内出现。',
    th: 'ทุกครอบครัวด้านล่างเลือกที่จะเกิดที่นี่ และจะปรากฏในแกลเลอรีโลก 3 มิติด้านบนด้วย — ครอบครัวใหม่จะปรากฏภายในประมาณหนึ่งนาที'
  },
  loading: { en: 'Loading born families…', zh: '正在载入诞生的家庭…', th: 'กำลังโหลดครอบครัวที่เกิดที่นี่…' },
  refresh: { en: 'Refresh gallery', zh: '刷新画廊', th: 'รีเฟรชแกลเลอรี' },
  refreshing: { en: 'Refreshing…', zh: '正在刷新…', th: 'กำลังรีเฟรช…' },
  bornBadge: { en: 'Born here', zh: '诞生于此', th: 'เกิดที่นี่' },
  albumCaption: { en: 'family album', zh: '家庭相册', th: 'อัลบั้มครอบครัว' },
  zeroText: {
    en: 'The gallery is ready for its first family — yours could be the first.',
    zh: '画廊已准备好迎接第一个家庭——也许就是您的家庭。',
    th: 'แกลเลอรีพร้อมแล้วสำหรับครอบครัวแรก — อาจเป็นครอบครัวของคุณก็ได้'
  },
  degradedText: {
    en: 'Gallery syncing — refresh in a moment',
    zh: '画廊正在同步——请稍候再刷新',
    th: 'แกลเลอรีกำลังซิงก์ — รีเฟรชอีกครั้งในอีกสักครู่'
  },
  offlineText: {
    en: 'Gallery is resting for a moment — tap Refresh gallery to try again.',
    zh: '画廊暂时休息中——请点击“刷新画廊”再试一次。',
    th: 'แกลเลอรีพักผ่อนชั่วคราว — กดรีเฟรชแกลเลอรีเพื่อลองอีกครั้ง'
  },
  openFamily: { en: 'Open family page ↗', zh: '打开家庭页面 ↗', th: 'เปิดหน้าครอบครัว ↗' }
};

function galleryCountLabel(n, lang) {
  const l = lang === 'zh' || lang === 'th' ? lang : 'en';
  if (l === 'zh') return `${n} 个家庭在这里诞生`;
  if (l === 'th') return `มีครอบครัวเกิดที่นี่แล้ว ${n} ครอบครัว`;
  return n === 1 ? '1 family born here' : `${n} families born here`;
}

function agentCountLabel(n, lang) {
  const l = lang === 'zh' || lang === 'th' ? lang : 'en';
  if (l === 'zh') return `${n} 位智能体`;
  if (l === 'th') return `${n} เอเจนต์`;
  return n === 1 ? '1 agent' : `${n} agents`;
}

// House slug rule (mirrors shared.mjs SLUG_RE + kv.mjs guards) — never build an href from an unverified slug.
function isGallerySlugSafe(s) {
  return typeof s === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(s) && s.length <= 32 && !s.includes('--');
}

function gallerySlugHash(text) {
  const s = String(text || '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Outer crescent gallery slots (radius ~22.5 around origin, 15° apart, interleaved heights).
// Verified from home camera (0, 2.7, 6.5): never occlude the 9 hero islands, cinema screen, rim or side screen,
// and keep >= 5.8 world units centre-to-centre spacing between frames (frames are 3.24 units wide).
const FAMILY_FRAME_SLOTS = [
  [-2.94, 10.25, -22.31],
  [2.94, 10.25, -22.31],
  [-8.61, 10.5, -20.79],
  [8.61, 10.5, -20.79],
  [13.7, 4.5, -17.85],
  [-13.7, 7.25, -17.85],
  [-17.85, 7.25, -13.7],
  [17.85, 7.25, -13.7],
  [-20.79, 7.0, -8.61],
  [20.79, 7.0, -8.61],
  [22.31, 11.5, -2.94],
  [-22.31, 11.75, -2.94],
  [22.31, 10.0, 2.94],
  [-22.31, 10.25, 2.94],
  [-20.79, 6.0, 8.61],
  [20.79, 6.5, 8.61],
  [-17.85, 4.5, 13.7],
  [17.85, 4.5, 13.7],
  [-13.7, 12.25, 17.85],
  [13.7, 13.25, 17.85],
  [8.61, 4.5, 20.79],
  [-8.61, 11.5, 20.79],
  [-2.94, 8.5, 22.31],
  [2.94, 8.5, 22.31]
];

const FAMILY_COVER_PALETTES = [
  ['#0d4a56', '#1f7a74'],
  ['#3d227e', '#7a4b94'],
  ['#7a2e4d', '#c8462b'],
  ['#144d46', '#8f641e'],
  ['#1c2b5e', '#4b5ea8'],
  ['#4a2c20', '#9c5626']
];

// Wraps family name onto <= maxLines lines of ~maxChars chars, ellipsis when longer.
function wrapCoverTitle(text, maxChars = 18, maxLines = 2) {
  const s = String(text || '').replace(/\s+/g, ' ').trim() || 'Family';
  const words = s.split(' ');
  const lines = [];
  let line = '';
  let overflow = false;
  for (const rawWord of words) {
    let w = rawWord;
    while (Array.from(w).length > maxChars) {
      if (line) {
        if (lines.length < maxLines) lines.push(line);
        else overflow = true;
        line = '';
      }
      if (lines.length < maxLines) lines.push(Array.from(w).slice(0, maxChars).join(''));
      else overflow = true;
      w = Array.from(w).slice(maxChars).join('');
      if (overflow) break;
    }
    if (overflow) break;
    const candidate = line ? line + ' ' + w : w;
    if (Array.from(candidate).length <= maxChars) {
      line = candidate;
    } else {
      if (line && lines.length < maxLines) lines.push(line);
      line = w;
      if (lines.length >= maxLines) { overflow = true; break; }
    }
  }
  if (!overflow && line) {
    if (lines.length < maxLines) lines.push(line);
    else overflow = true;
  }
  if (overflow && lines.length) {
    lines[lines.length - 1] = Array.from(lines[lines.length - 1]).slice(0, maxChars - 1).join('') + '…';
  }
  return lines.length ? lines : ['Family'];
}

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
  const plateCredit = plateCaption ? plateCaption.querySelector('.vr-plate-credit') : null;
  const plateCreditDefault = plateCredit ? plateCredit.textContent : '';

  // Persistent in-flow "Open family page ↗" link inside #vr-plate-caption — visible ONLY while a family frame is selected.
  // (.vr-btn sets display:inline-flex, so also toggle style.display to respect hidden.)
  const familyVisitLink = document.createElement('a');
  familyVisitLink.className = 'vr-btn';
  familyVisitLink.id = 'vr-family-visit';
  familyVisitLink.target = '_blank';
  familyVisitLink.rel = 'noopener';
  familyVisitLink.hidden = true;
  familyVisitLink.style.display = 'none';
  if (plateCaption) {
    if (jumpBtn && jumpBtn.parentNode === plateCaption) plateCaption.insertBefore(familyVisitLink, jumpBtn);
    else plateCaption.appendChild(familyVisitLink);
  }

  function hideFamilyVisitLink() {
    if (!familyVisitLink) return;
    familyVisitLink.hidden = true;
    familyVisitLink.style.display = 'none';
    familyVisitLink.removeAttribute('href');
  }

  hideFamilyVisitLink();

  const state = {
    journeyCut: DEFAULT_CUT,
    journeyPausedByUser: false,
    journeyInView: true,
    journeyInModalPaused: false,
    journeyUserPlayIntent: false,
    worldPaused: reducedMotion,
    userWorldPlayIntent: false,
    tiltEnabled: false,
    familyGalleryCount: 0
  };

  // 3D shared debug state (populated by WebGL init if available)
  let mode = 'page';
  let contextLost = false;
  let vrOk = false;
  let yaw = 0, pitch = 0, targetYaw = 0, targetPitch = 0, targetFov = 55;
  let lanternX = 0, lanternY = 3, fov = 55;
  let getCinemaFrames = () => 0;
  let getFamilyGalleryFrames = () => 0;
  let needsRender = true;
  let jumpSectionId = 'journey';

  function markNeedsRender() { needsRender = true; }

  // ── Journey mid-section playback (single branded hero cut) & gentle 3D tilt ──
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

  function syncHeroCutSources() {
    state.journeyCut = DEFAULT_CUT;
    if (downloadLink) downloadLink.setAttribute('href', JOURNEY_HERO_SRC);
    if (journeyVideo && journeyVideo.getAttribute('src') !== JOURNEY_HERO_SRC) {
      try { journeyVideo.src = JOURNEY_HERO_SRC; } catch { /* ignore */ }
    }
    if (cinemaVideo && cinemaVideo.getAttribute('src') !== JOURNEY_HERO_SRC) {
      try { cinemaVideo.src = JOURNEY_HERO_SRC; } catch { /* ignore */ }
    }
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

  syncHeroCutSources();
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
    familyGalleryCount: state.familyGalleryCount || 0,
    familyGalleryFrames: getFamilyGalleryFrames(),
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
  let familyFramePool = [];
  let galleryFamilies = [];
  let galleryDegraded = false;
  let ripples = [];
  let pickables = [];
  let resizeRenderer = () => {};
  let tickVideoTextures = () => {};
  let syncFamilyGalleryFrames = () => {};
  let disposeFamilyGalleryFrames = () => {};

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

    loadColorTex(BRANDED_POSTER, (tex) => {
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

    // ── Live family album gallery: pool of up to 24 floating gilt frames on an outer crescent ring ──
    // Each slot owns ONE 512x320 canvas + ONE CanvasTexture reused in place (zero texture churn on 45 s polls).
    const famBackGeo = new THREE.PlaneGeometry(3.24, 2.115);
    const famArtGeo = new THREE.PlaneGeometry(3.0, 1.875);
    const famBackMat = new THREE.MeshBasicMaterial({ color: 0xf2b04e });
    const famHaloMat = new THREE.SpriteMaterial({
      map: glowTex, color: 0xffd28a, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    let famFramesDisposed = false;

    const roundRectPath = (ctx, x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };

    const drawFamilyCover = (slot, fam, uiLang) => {
      const ctx = slot.ctx;
      if (!ctx) return;
      const W = 512, H = 320;
      try {
        const seed = gallerySlugHash(fam.slug + '|' + fam.cover_plate);
        const pal = FAMILY_COVER_PALETTES[seed % FAMILY_COVER_PALETTES.length];
        const grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, pal[0]);
        grad.addColorStop(1, pal[1]);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        // Soft lantern bokeh (deterministic from slug hash — never touches network)
        for (let b = 0; b < 6; b++) {
          const r = 26 + ((seed >> (b * 3)) & 31);
          const bx = 40 + (((seed >> (b * 4)) >>> 0) % 430);
          const by = 34 + (((seed >> (b * 5 + 1)) >>> 0) % 250);
          ctx.beginPath();
          ctx.arc(bx, by, r, 0, Math.PI * 2);
          ctx.fillStyle = b % 2 ? 'rgba(255, 217, 138, 0.10)' : 'rgba(127, 216, 196, 0.10)';
          ctx.fill();
        }

        // Gilt inner border
        ctx.strokeStyle = 'rgba(255, 225, 168, 0.74)';
        ctx.lineWidth = 3;
        roundRectPath(ctx, 13, 13, W - 26, H - 26, 22);
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
        ctx.shadowBlur = 10;

        // Agent emojis in a row (fillText never parses HTML)
        const emojis = fam.agents.map((a) => a.emoji || '✨').slice(0, 5);
        const row = emojis.length ? emojis : ['🏡'];
        ctx.font = '56px "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Emoji", sans-serif';
        const step = row.length > 1 ? Math.min(82, 390 / row.length) : 0;
        const startX = W / 2 - ((row.length - 1) * step) / 2;
        for (let j = 0; j < row.length; j++) {
          ctx.fillText(row[j], startX + j * step, 108);
        }

        // Family name wrapped cleanly + auto-fit width inside the frame margins
        const lines = wrapCoverTitle(fam.name, 18, 2);
        const ys = lines.length > 1 ? [200, 236] : [216];
        ctx.fillStyle = '#FFF6E4';
        for (let li = 0; li < lines.length; li++) {
          let fs = lines.length > 1 ? 28 : 32;
          do {
            ctx.font = `700 ${fs}px system-ui, "PingFang SC", "Noto Sans Thai", sans-serif`;
            if (ctx.measureText(lines[li]).width <= 452) break;
            fs -= 2;
          } while (fs >= 16);
          ctx.fillText(lines[li], W / 2, ys[li] || 236);
        }

        // Honest small caption in current UI language
        ctx.shadowBlur = 0;
        ctx.font = '600 20px system-ui, "PingFang SC", "Noto Sans Thai", sans-serif';
        ctx.fillStyle = 'rgba(255, 225, 168, 0.94)';
        ctx.fillText(GALLERY_TEXT.albumCaption[uiLang] || GALLERY_TEXT.albumCaption.en, W / 2, 286);

        slot.tex.needsUpdate = true;
      } catch { /* canvas draw best-effort — keep existing texture */ }
    };

    const createFamilyFrameSlot = (index) => {
      const pos = FAMILY_FRAME_SLOTS[index % FAMILY_FRAME_SLOTS.length];
      const g = new THREE.Group();
      g.position.set(pos[0], pos[1], pos[2]);
      g.lookAt(0, pos[1], 6.5);
      g.visible = false;

      const halo = new THREE.Sprite(famHaloMat);
      halo.scale.set(5.4, 4.2, 1);
      halo.position.set(0, 0, -0.14);
      g.add(halo);

      const frameBack = new THREE.Mesh(famBackGeo, famBackMat);
      frameBack.position.set(0, 0, -0.04);
      g.add(frameBack);

      const canvas = document.createElement('canvas');
      canvas.width = 512; canvas.height = 320;
      const ctx = canvas.getContext('2d');
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      const artMat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff });
      const art = new THREE.Mesh(famArtGeo, artMat);
      g.add(art);

      frameBack.userData = { kind: 'family', familySlug: '' };
      art.userData = { kind: 'family', familySlug: '' };

      scene.add(g);
      pickables.push(art, frameBack);

      const slot = { g, art, frameBack, canvas, ctx, tex, artMat, fingerprint: '', baseY: pos[1], phase: index * 0.7 };
      familyFramePool.push(slot);
      return slot;
    };

    syncFamilyGalleryFrames = () => {
      if (famFramesDisposed || !scene) return;
      const list = galleryFamilies.slice(0, GALLERY_MAX_FRAMES);
      const uiLang = currentUiLang();
      while (familyFramePool.length < list.length && familyFramePool.length < GALLERY_MAX_FRAMES) {
        createFamilyFrameSlot(familyFramePool.length);
      }
      for (let i = 0; i < familyFramePool.length; i++) {
        const slot = familyFramePool[i];
        if (!slot || !slot.g) continue;
        if (i >= list.length) {
          slot.g.visible = false;
          continue;
        }
        const fam = list[i];
        const pos = FAMILY_FRAME_SLOTS[i % FAMILY_FRAME_SLOTS.length];
        slot.baseY = pos[1];
        slot.g.position.set(pos[0], pos[1], pos[2]);
        slot.g.lookAt(0, pos[1], 6.5);
        slot.frameBack.userData = { kind: 'family', familySlug: fam.slug };
        slot.art.userData = { kind: 'family', familySlug: fam.slug };
        const fp = [uiLang, fam.slug, fam.cover_plate, fam.name, fam.agents.map((a) => a.emoji + ':' + a.name).join(',')].join('|');
        if (slot.fingerprint !== fp) {
          drawFamilyCover(slot, fam, uiLang);
          slot.fingerprint = fp;
        }
        slot.g.visible = true;
      }
      markNeedsRender();
    };

    getFamilyGalleryFrames = () => familyFramePool.reduce((n, s) => n + (s && s.g && s.g.visible ? 1 : 0), 0);

    disposeFamilyGalleryFrames = () => {
      if (famFramesDisposed) return;
      famFramesDisposed = true;
      for (const slot of familyFramePool) {
        if (!slot) continue;
        if (slot.g) {
          slot.g.visible = false;
          if (slot.g.parent) slot.g.parent.remove(slot.g);
        }
        if (slot.tex) slot.tex.dispose();
        if (slot.artMat) slot.artMat.dispose();
      }
      familyFramePool = [];
      for (let i = pickables.length - 1; i >= 0; i--) {
        if (pickables[i] && pickables[i].userData && pickables[i].userData.kind === 'family') pickables.splice(i, 1);
      }
      famBackGeo.dispose();
      famArtGeo.dispose();
      famBackMat.dispose();
      famHaloMat.dispose();
      getFamilyGalleryFrames = () => 0;
    };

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
      if (!reducedMotion) {
        for (const s of familyFramePool) {
          if (s && s.g && s.g.visible) s.g.position.y = s.baseY + Math.sin(ambientT * 0.5 + s.phase) * 0.16;
        }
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

  function isObjectShownInScene(obj) {
    let o = obj;
    while (o) {
      if (o.visible === false) return false;
      o = o.parent;
    }
    return true;
  }

  function showFamilyCaption(fam) {
    if (!fam || !plateCaption || !plateTitle) return false;
    const lang = currentUiLang();
    plateTitle.textContent = fam.name;
    const emojis = fam.agents.map((a) => a.emoji).join(' ');
    const names = fam.agents.map((a) => a.name).filter(Boolean).join(' · ');
    const memberBits = [emojis, names].filter(Boolean).join('  ');
    const countText = agentCountLabel(fam.agents.length, lang);
    if (plateCredit) plateCredit.textContent = (memberBits ? memberBits + ' — ' : '') + countText;
    if (familyVisitLink && isGallerySlugSafe(fam.slug)) {
      familyVisitLink.href = '/f/' + fam.slug + '/';
      familyVisitLink.textContent = GALLERY_TEXT.openFamily[lang] || GALLERY_TEXT.openFamily.en;
      familyVisitLink.hidden = false;
      familyVisitLink.style.display = 'inline-flex';
    }
    jumpSectionId = 'album';
    plateCaption.hidden = false;
    markNeedsRender();
    return true;
  }

  function pickAt(clientX, clientY) {
    if (!raycaster || !camera) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const allHits = raycaster.intersectObjects(pickables, false);
    const hit = (allHits || []).find((h) => h && h.object && isObjectShownInScene(h.object));
    if (!hit || !plateCaption || !plateTitle) return;
    const ud = hit.object.userData || {};
    if (ud.kind === 'plate' && PLATES[ud.plateIndex]) {
      const p = PLATES[ud.plateIndex];
      hideFamilyVisitLink();
      if (plateCredit) plateCredit.textContent = plateCreditDefault;
      plateTitle.textContent = p.title;
      jumpSectionId = p.section;
      plateCaption.hidden = false;
    } else if (ud.kind === 'family') {
      const fam = galleryFamilies.find((f) => f.slug === ud.familySlug);
      if (fam) showFamilyCaption(fam);
    } else if (ud.kind === 'screen') {
      hideFamilyVisitLink();
      if (plateCredit) plateCredit.textContent = plateCreditDefault;
      plateTitle.textContent = 'The Magical Road to Devcon 8 — 1:11 journey film';
      jumpSectionId = 'journey';
      plateCaption.hidden = false;
    } else if (ud.kind === 'sideScreen') {
      hideFamilyVisitLink();
      if (plateCredit) plateCredit.textContent = plateCreditDefault;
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
    hideFamilyVisitLink();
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
    hideFamilyVisitLink();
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
      const visitLink = familyVisitLink && !familyVisitLink.hidden ? familyVisitLink : null;
      const focusables = [closeBtn, !plateCaption || plateCaption.hidden ? null : jumpBtn, !plateCaption || plateCaption.hidden ? null : visitLink].filter(Boolean);
      if (!focusables.length) return;
      const idx = focusables.indexOf(document.activeElement);
      if (e.shiftKey && (idx <= 0)) { e.preventDefault(); focusables[focusables.length - 1].focus(); }
      else if (!e.shiftKey && (idx === -1 || idx === focusables.length - 1)) { e.preventDefault(); focusables[0].focus(); }
    }
  });

  // ── Live "Families born here" DOM gallery + polling lifecycle (home `#album`) ──
  // Security: every card is built with document.createElement + textContent only (zero HTML parsing of server data).
  const bornGalleryTitle = document.getElementById('born-family-gallery-title');
  const bornGallerySub = document.getElementById('born-family-gallery-sub');
  const bornGrid = document.getElementById('born-family-grid');
  const bornStatus = document.getElementById('born-family-status');
  const bornRefreshBtn = document.getElementById('born-family-refresh');
  const galleryPlateSlugs = new Set(PLATES.map((p) => p.slug));

  let galleryHasLoaded = false;
  let galleryFetchFailed = false;
  let galleryFetchPromise = null;
  let galleryAbortCtrl = null;
  let galleryPollTimer = null;
  let galleryLangObserver = null;
  let galleryDestroyed = false;
  let lastGalleryFetchAt = 0;

  function isGalleryVisibleNow() {
    const v = document.visibilityState || (document.hidden ? 'hidden' : 'visible');
    return v === 'visible';
  }

  function sanitizeGalleryFamilies(rawList) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    const seen = new Set();
    for (const item of rawList) {
      if (!item || typeof item !== 'object' || !isGallerySlugSafe(item.slug) || seen.has(item.slug)) continue;
      seen.add(item.slug);
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.slice(0, 80) : item.slug;
      const agents = [];
      if (Array.isArray(item.agents)) {
        for (const a of item.agents) {
          if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
          if (agents.length >= 5) break;
          const rawEmoji = String(a.emoji || '✨').replace(/[<>\u0000-\u001f\u007f]/g, '').trim().slice(0, 8);
          const safeEmoji = rawEmoji && /[\uD800-\uDBFF]$/.test(rawEmoji) ? rawEmoji.slice(0, -1) : rawEmoji;
          agents.push({
            name: typeof a.name === 'string' ? a.name.slice(0, 40) : '',
            emoji: safeEmoji || '✨'
          });
        }
      }
      out.push({
        slug: item.slug,
        name,
        agents,
        cover_plate: galleryPlateSlugs.has(item.cover_plate) ? item.cover_plate : 'family-born'
      });
      if (out.length >= GALLERY_MAX_FRAMES) break;
    }
    return out;
  }

  function applyGalleryStaticLabels(lang = currentUiLang()) {
    if (bornGalleryTitle) bornGalleryTitle.textContent = GALLERY_TEXT.heading[lang] || GALLERY_TEXT.heading.en;
    if (bornGallerySub) bornGallerySub.textContent = GALLERY_TEXT.sub[lang] || GALLERY_TEXT.sub.en;
    if (bornRefreshBtn && bornRefreshBtn.getAttribute('aria-busy') !== 'true') {
      setButtonSpan(bornRefreshBtn, null, GALLERY_TEXT.refresh[lang] || GALLERY_TEXT.refresh.en);
    }
  }

  function buildBornFamilyCard(fam, lang) {
    const card = document.createElement('a');
    card.className = 'trio-card born-family-card';
    card.setAttribute('href', '/f/' + fam.slug + '/');

    const artWrap = document.createElement('div');
    artWrap.className = 'scene-art';
    const img = document.createElement('img');
    img.setAttribute('src', '/assets/mushaka-plates/' + fam.cover_plate + '.webp');
    img.setAttribute('alt', '');
    img.setAttribute('loading', 'lazy');
    img.setAttribute('width', '160');
    img.setAttribute('height', '90');
    artWrap.appendChild(img);

    const nameP = document.createElement('p');
    nameP.className = 'born-family-name';
    const strong = document.createElement('strong');
    strong.textContent = fam.name;
    nameP.appendChild(strong);

    const avatars = document.createElement('div');
    avatars.className = 'trio-avatar';
    avatars.setAttribute('aria-hidden', 'true');
    avatars.textContent = fam.agents.length ? fam.agents.map((a) => a.emoji).join(' ') : '🏡';

    card.appendChild(artWrap);
    card.appendChild(nameP);
    card.appendChild(avatars);

    if (fam.agents.length) {
      const members = document.createElement('p');
      members.className = 'muted-small';
      members.textContent = fam.agents.map((a) => a.name).filter(Boolean).join(' · ');
      card.appendChild(members);
    }

    const badgeLine = document.createElement('p');
    badgeLine.className = 'muted-small';
    const bornBadge = document.createElement('span');
    bornBadge.className = 'home-badge';
    bornBadge.textContent = GALLERY_TEXT.bornBadge[lang] || GALLERY_TEXT.bornBadge.en;
    const countBadge = document.createElement('span');
    countBadge.className = 'home-badge';
    countBadge.textContent = agentCountLabel(fam.agents.length, lang);
    badgeLine.appendChild(bornBadge);
    badgeLine.appendChild(document.createTextNode(' '));
    badgeLine.appendChild(countBadge);
    card.appendChild(badgeLine);

    return card;
  }

  function renderBornGallery() {
    const lang = currentUiLang();
    applyGalleryStaticLabels(lang);
    state.familyGalleryCount = galleryFamilies.length;
    if (!bornGrid || !bornStatus) return;

    if (!galleryHasLoaded) {
      bornStatus.textContent = GALLERY_TEXT.loading[lang] || GALLERY_TEXT.loading.en;
    } else if (galleryDegraded) {
      bornStatus.textContent = GALLERY_TEXT.degradedText[lang] || GALLERY_TEXT.degradedText.en;
    } else if (galleryFetchFailed && galleryFamilies.length === 0) {
      bornStatus.textContent = GALLERY_TEXT.offlineText[lang] || GALLERY_TEXT.offlineText.en;
    } else if (galleryFamilies.length === 0) {
      bornStatus.textContent = GALLERY_TEXT.zeroText[lang] || GALLERY_TEXT.zeroText.en;
    } else {
      bornStatus.textContent = galleryCountLabel(galleryFamilies.length, lang);
    }

    const frag = document.createDocumentFragment();
    for (const fam of galleryFamilies) {
      if (!isGallerySlugSafe(fam.slug)) continue;
      frag.appendChild(buildBornFamilyCard(fam, lang));
    }
    bornGrid.textContent = '';
    bornGrid.appendChild(frag);
  }

  function fetchBornGallery({ force = false } = {}) {
    if (galleryDestroyed) return Promise.resolve();
    if (galleryFetchPromise && !force) return galleryFetchPromise;
    if (force && galleryAbortCtrl) {
      try { galleryAbortCtrl.abort(); } catch { /* ignore */ }
    }
    const ctrl = new AbortController();
    galleryAbortCtrl = ctrl;
    const timer = setTimeout(() => {
      try { ctrl.abort(); } catch { /* ignore */ }
    }, GALLERY_FETCH_TIMEOUT_MS);
    // cache: 'no-cache' revalidates with our Worker on page load/refresh (server 15 s isolate cache still shields KV).
    const opts = { credentials: 'omit', signal: ctrl.signal, cache: 'no-cache', headers: { accept: 'application/json' } };

    const p = fetch(GALLERY_ENDPOINT, opts)
      .then((res) => {
        lastGalleryFetchAt = Date.now();
        if (!res || !res.ok) throw new Error('gallery_http');
        return res.json();
      })
      .then((data) => {
        if (!data || data.ok !== true || !Array.isArray(data.families)) throw new Error('gallery_shape');
        if (galleryDestroyed || ctrl.signal.aborted) return;
        galleryFamilies = sanitizeGalleryFamilies(data.families);
        galleryDegraded = data.degraded === true;
        galleryFetchFailed = false;
        galleryHasLoaded = true;
        renderBornGallery();
        syncFamilyGalleryFrames();
      })
      .catch(() => {
        if (galleryDestroyed) return;
        galleryFetchFailed = !galleryHasLoaded || galleryFamilies.length === 0;
        galleryHasLoaded = true;
        renderBornGallery();
      })
      .finally(() => {
        clearTimeout(timer);
        if (galleryAbortCtrl === ctrl) galleryAbortCtrl = null;
        if (galleryFetchPromise === p) galleryFetchPromise = null;
      });
    galleryFetchPromise = p;
    return p;
  }

  function stopGalleryPolling() {
    if (galleryPollTimer !== null) {
      clearInterval(galleryPollTimer);
      galleryPollTimer = null;
    }
  }

  function startGalleryPolling() {
    if (galleryDestroyed || galleryPollTimer !== null || !isGalleryVisibleNow()) return;
    galleryPollTimer = setInterval(() => {
      if (galleryDestroyed || !isGalleryVisibleNow()) {
        stopGalleryPolling();
        return;
      }
      if (mode !== 'page' && mode !== 'explore') return;
      fetchBornGallery();
    }, GALLERY_POLL_MS);
  }

  function onGalleryVisibilityChange() {
    if (galleryDestroyed) return;
    if (!isGalleryVisibleNow()) {
      stopGalleryPolling();
      return;
    }
    startGalleryPolling();
    if (Date.now() - lastGalleryFetchAt > GALLERY_RESUME_MIN_MS) fetchBornGallery();
  }

  if (bornRefreshBtn) {
    bornRefreshBtn.addEventListener('click', () => {
      bornRefreshBtn.setAttribute('aria-busy', 'true');
      setButtonSpan(bornRefreshBtn, null, GALLERY_TEXT.refreshing[currentUiLang()] || GALLERY_TEXT.refreshing.en);
      Promise.resolve(fetchBornGallery({ force: true })).finally(() => {
        bornRefreshBtn.removeAttribute('aria-busy');
        applyGalleryStaticLabels();
      });
    });
  }

  document.addEventListener('visibilitychange', onGalleryVisibilityChange);

  if (typeof MutationObserver === 'function' && document.documentElement) {
    try {
      galleryLangObserver = new MutationObserver(() => {
        if (galleryDestroyed) return;
        renderBornGallery();
        syncFamilyGalleryFrames();
        if (familyVisitLink && !familyVisitLink.hidden) {
          const lang = currentUiLang();
          familyVisitLink.textContent = GALLERY_TEXT.openFamily[lang] || GALLERY_TEXT.openFamily.en;
        }
      });
      galleryLangObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    } catch { galleryLangObserver = null; }
  }

  window.addEventListener('pagehide', (ev) => {
    stopGalleryPolling();
    if (galleryAbortCtrl) {
      try { galleryAbortCtrl.abort(); } catch { /* ignore */ }
      galleryAbortCtrl = null;
    }
    if (ev && ev.persisted) return;
    galleryDestroyed = true;
    if (galleryLangObserver) {
      try { galleryLangObserver.disconnect(); } catch { /* ignore */ }
      galleryLangObserver = null;
    }
    disposeFamilyGalleryFrames();
  });
  window.addEventListener('pageshow', (ev) => {
    if (galleryDestroyed || !ev || !ev.persisted) return;
    startGalleryPolling();
    if (Date.now() - lastGalleryFetchAt > GALLERY_RESUME_MIN_MS) fetchBornGallery();
  });

  renderBornGallery();
  startGalleryPolling();
  fetchBornGallery();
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
