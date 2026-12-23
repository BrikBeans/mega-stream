// Runs in ISOLATED world at document_idle.
// Mega Stream:
// Coordinates Monitor-3 detection, 33-pt pure-black-anchored SVG/CSS picture enhancer
// (with a preset for gray projector screens), Cinema ambient dimmer, FastStream windowed fullscreen (W),
// speed shortcuts + sleek optional corner speed pill (V), cursor auto-hide, and popup bridge.
(() => {
  if (window.__ultronProjContentInstalled) return;
  if (document.contentType && !document.contentType.toLowerCase().includes('html')) return;
  window.__ultronProjContentInstalled = true;

  const IS_TOP = window.self === window.top;

  const PRESETS = {
    // Tuned for a 120" gray light-rejecting screen (~0.85 gain):
    // gentle pure-black-anchored toe lift so dark scenes don't crush on gray fabric,
    // crisp subtle sharpen, natural saturation, and neutral D65 white balance.
    'gray-alr':    { label: 'Gray ALR screen', brightness: 1.04, contrast: 1.03, saturation: 1.06, shadowLift: 0.045, sharpness: 0.18, greenTrim: 0.992, warmBlueTrim: 0.965 },
    'cinema-warm': { label: 'Cinema Warm',            brightness: 1.03, contrast: 1.06, saturation: 1.08, shadowLift: 0.04,  sharpness: 0.22, greenTrim: 0.985, warmBlueTrim: 0.930 },
    'vivid':       { label: 'Vivid',                  brightness: 1.06, contrast: 1.12, saturation: 1.16, shadowLift: 0.02,  sharpness: 0.30, greenTrim: 1.000, warmBlueTrim: 0.970 },
    'crisp':       { label: 'Crisp',                  brightness: 1.01, contrast: 1.03, saturation: 1.02, shadowLift: 0.01,  sharpness: 0.15, greenTrim: 1.000, warmBlueTrim: 1.000 },
    'off':         { label: 'Bypass',                 brightness: 1.00, contrast: 1.00, saturation: 1.00, shadowLift: 0.00,  sharpness: 0.00, greenTrim: 1.000, warmBlueTrim: 1.000 }
  };

  let settings = {
    activationMode: 'auto',
    qualityLockEnabled: true,
    maxQualityTarget: 'hd2160',
    videoFilterMode: 'light', // 'off' | 'light' | 'full'
    liveLatencyCatchup: true,
    aggressivePreload: true,
    enhancerEnabled: true,
    streamEnhancer: true,
    enhancerPreset: 'gray-alr',
    brightness: 1.04,
    contrast: 1.03,
    saturation: 1.06,
    shadowLift: 0.045,
    sharpness: 0.18,
    cinemaBackdrop: true,
    autoHideCursor: true,
    playbackSpeed: 1.0,
    fastSpeed: 1.8,
    rememberSpeed: true,
    showSpeedBox: true,
    showOsd: true,
    hotkeys: { slower: 's', faster: 'd' }, showLatency: true, // action -> key; anything missing is off (chosen in the popup)
    // Main-monitor lite mode: off Monitor 3, keep ONLY the speed keys/pill and a
    // 1440p quality lock (replaces the separate Video Speed Controller + Enhancer extensions).
    // No picture filters, preload, cinema backdrop, cursor hide or live catch-up off Monitor 3.
    mainMonitorLite: true
  };

  const LITE_QUALITY_CAP = 'hd1440';

  function isLite() {
    return !isActive && settings.activationMode !== 'force_off' && settings.mainMonitorLite !== false;
  }

  function speedOn() {
    return isActive || isLite();
  }

  let isMonitor3 = false;
  let isActive = false;
  let osdEl = null;
  let osdHideTimer = null;
  const speedBoxes = new Map(); // video -> { el, speed }
  let cursorHideTimer = null;
  let pollIntervalId = null;
  let windowedFsVideo = null;
  let windowedFsAncestors = [];
  let telemetryCache = null;
  let liveCatchupState = { active: false, rate: 1.0, lagSec: 0 };

  function isRuntimeAlive() {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function safeStorageSet(patch) {
    if (!isRuntimeAlive()) return;
    try {
      const p = chrome.storage.local.set(patch);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  }

  async function safeSendMessage(msg) {
    if (!isRuntimeAlive()) return null;
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch {
      return null;
    }
  }

  function detectMonitor3Local() {
    try {
      const availTop = window.screen?.availTop ?? 0;
      const screenTop = typeof window.screenTop === 'number' ? window.screenTop : window.screenY || 0;
      const outerH = window.outerHeight || 0;
      // Monitor 3 sits above desk monitors (y < 0). Ignore -8px border of maximized windows on primary (0,0).
      if (availTop < -20) return true;
      if (outerH > 0 && screenTop + outerH * 0.5 < -20) return true;
      if (outerH === 0 && screenTop < -24) return true;
    } catch {}
    return false;
  }

  async function refreshMonitor3State() {
    if (!isRuntimeAlive()) {
      if (pollIntervalId !== null) {
        clearInterval(pollIntervalId);
        pollIntervalId = null;
      }
      return;
    }
    let detected = detectMonitor3Local();
    if (!detected && (IS_TOP || Boolean(findBestVideo()))) {
      const res = await safeSendMessage({ type: 'ULTRON_GET_WINDOW_GEOMETRY' });
      if (res?.ok && typeof res.isMonitor3 === 'boolean') {
        detected = res.isMonitor3;
      }
    }
    if (windowedFsVideo && !windowedFsVideo.isConnected) {
      exitWindowedFullscreen();
    }
    const prevActive = isActive;
    isMonitor3 = detected;
    isActive =
      settings.activationMode === 'force_on' ||
      (settings.activationMode === 'auto' && isMonitor3);

    if (prevActive !== isActive) {
      applyAllState(true);
      if (IS_TOP) {
        safeSendMessage({ type: 'ULTRON_UPDATE_BADGE', active: isActive });
        if (isActive) {
          showOsd('Mega Stream: big-screen mode on', 2400);
        }
      }
    } else if (IS_TOP) {
      updateSpeedBox();
    }
  }

  function buildToeLiftTable(shadowLift, gain = 1.0) {
    // 33-point transfer curve: keeps true 0% black anchored (so letterbox bars never glow)
    // while smoothly lifting crushed 2-18% near-black detail on LCD + Gray ALR screens.
    const steps = 32;
    const lift = Math.max(0, Math.min(0.15, Number(shadowLift) || 0));
    const vals = [];
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      const toe = x <= 0 ? 0 : lift * (1 - Math.exp(-x * 26.0)) * Math.exp(-x * 4.2);
      const y = Math.min(1.0, Math.max(0.0, (x + toe) * gain));
      vals.push(y.toFixed(4));
    }
    return vals.join(' ');
  }

  function ensureSvgFilterElement() {
    const rootHost = document.body || document.documentElement;
    if (!rootHost) return;
    let svg = document.getElementById('ultron-proj-svg-filters');
    if (!svg) {
      try {
        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('id', 'ultron-proj-svg-filters');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;opacity:0;';
        svg.innerHTML = `
          <defs>
            <filter id="ultron-proj-enhance" color-interpolation-filters="sRGB">
              <feComponentTransfer>
                <feFuncR type="table" tableValues="0 1"/>
                <feFuncG type="table" tableValues="0 1"/>
                <feFuncB type="table" tableValues="0 1"/>
              </feComponentTransfer>
              <feConvolveMatrix order="3" kernelMatrix="0 0 0 0 1 0 0 0 0" preserveAlpha="true"/>
            </filter>
          </defs>`;
        rootHost.appendChild(svg);
      } catch {
        return;
      }
    }

    const preset = PRESETS[settings.enhancerPreset];
    const greenTrim = preset ? preset.greenTrim : 0.992;
    const blueTrim = preset ? preset.warmBlueTrim : 0.965;

    const funcR = svg.querySelector('feFuncR');
    const funcG = svg.querySelector('feFuncG');
    const funcB = svg.querySelector('feFuncB');
    if (funcR && funcG && funcB) {
      funcR.setAttribute('tableValues', buildToeLiftTable(settings.shadowLift, 1.0));
      funcG.setAttribute('tableValues', buildToeLiftTable(settings.shadowLift, greenTrim));
      funcB.setAttribute('tableValues', buildToeLiftTable(settings.shadowLift, blueTrim));
    }

    const conv = svg.querySelector('feConvolveMatrix');
    if (conv) {
      const s = Math.max(0, Math.min(1, Number(settings.sharpness) || 0)) * 0.42;
      const center = (1 + 4 * s).toFixed(4);
      const edge = (-s).toFixed(4);
      conv.setAttribute('kernelMatrix', `0 ${edge} 0 ${edge} ${center} ${edge} 0 ${edge} 0`);
    }
  }

  function applyVideoEnhancer() {
    const root = document.documentElement;
    if (!root) return;
    let mode = ['off', 'light', 'full'].includes(settings.videoFilterMode) ? settings.videoFilterMode : 'light';
    // DRM sites (Brave = Widevine L3 = 720p): no real upscaler can read protected frames, so use the
    // stronger SVG sharpen ('full') there automatically unless the user picked 'off'.
    if (mode === 'light' && /(^|\.)(netflix|disneyplus|primevideo|hulu|max|hbomax|peacocktv|paramountplus|crunchyroll)\.com$/i.test(location.hostname)) mode = 'full';
    const wantEnhance = isActive && settings.enhancerEnabled && settings.enhancerPreset !== 'off' && mode !== 'off';
    // Without graphics acceleration the CPU draws every filtered frame and all video crawls (seen 2026-12-22,
    // Disney+ on Monitor 3), so no picture filters then.
    if (wantEnhance && gpuOk === null) {
      safeSendMessage({ type: 'ULTRON_HAS_GPU' }).then((r) => {
        if (r?.ok) { gpuOk = r.gpu; applyVideoEnhancer(); pushConfigToMainWorld(); }
      });
    }
    const shouldEnhance = wantEnhance && gpuOk === true && !overloaded;

    if (shouldEnhance) {
      const b = Number.isFinite(Number(settings.brightness)) ? Number(settings.brightness) : 1.0;
      const c = Number.isFinite(Number(settings.contrast)) ? Number(settings.contrast) : 1.0;
      const s = Number.isFinite(Number(settings.saturation)) ? Number(settings.saturation) : 1.0;
      let filterStr;
      if (mode === 'full') {
        ensureSvgFilterElement();
        filterStr = `url(#ultron-proj-enhance) brightness(${b}) contrast(${c}) saturate(${s})`;
      } else {
        // 'light': cheap CSS-only filter, no SVG convolve / toe-lift.
        document.getElementById('ultron-proj-svg-filters')?.remove();
        filterStr = `brightness(${b}) contrast(${c}) saturate(${s})`;
      }
      root.style.setProperty('--ultron-proj-video-filter', filterStr);
      root.classList.add('ultron-proj-enhance-on');
    } else {
      root.style.removeProperty('--ultron-proj-video-filter');
      root.classList.remove('ultron-proj-enhance-on');
    }

    root.classList.toggle('ultron-proj-active', isActive);
    root.classList.toggle('ultron-proj-cinema', isActive && Boolean(settings.cinemaBackdrop));
  }

  // --- Stream Enhancer: sharpen + a little color on the desk monitors (Monitor 3 has its own picture filters) ---
  let gpuOk = null;
  let overloaded = false; // page_hook saw too many dropped frames: no picture filters
  async function applyStreamEnhancer() {
    const wanted = () => isLite() && settings.streamEnhancer !== false &&
      /(^|\.)(kick\.com|twitch\.tv|youtube\.com)$/i.test(location.hostname);
    if (wanted() && gpuOk === null) {
      const r = await safeSendMessage({ type: 'ULTRON_HAS_GPU' });
      if (r?.ok) { gpuOk = r.gpu; pushConfigToMainWorld(); }
    }
    const root = document.documentElement;
    const show = wanted() && gpuOk === true && !overloaded; // re-checked: settings may have changed while waiting
    if (show && !document.getElementById('ultron-desk-svg')) {
      const NS = 'http://www.w3.org/2000/svg';
      const make = (tag, attrs) => {
        const el = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        return el;
      };
      const svg = make('svg', { id: 'ultron-desk-svg', 'aria-hidden': 'true', width: '0', height: '0' });
      svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;';
      const filter = make('filter', { id: 'ultron-desk-sharp', 'color-interpolation-filters': 'sRGB' });
      filter.append(make('feConvolveMatrix', { order: '3', kernelMatrix: '0 -0.15 0 -0.15 1.6 -0.15 0 -0.15 0', preserveAlpha: 'true' }));
      svg.append(filter);
      (document.body || root).append(svg);
    }
    root?.classList.toggle('ultron-desk-enhance', show);
  }

  function pushConfigToMainWorld(forceSpeed) {
    try {
      window.postMessage({
        type: 'ULTRON_PROJ_CONFIG',
        payload: {
          active: isActive,
          lite: isLite(),
          gpu: gpuOk,
          qualityLockEnabled: Boolean(settings.qualityLockEnabled),
          maxQualityTarget: isActive ? (settings.maxQualityTarget || 'hd2160') : LITE_QUALITY_CAP,
          liveLatencyCatchup: Boolean(settings.liveLatencyCatchup),
          aggressivePreload: Boolean(settings.aggressivePreload),
          playbackSpeed: Number(settings.playbackSpeed) || 1.0,
          rememberSpeed: Boolean(settings.rememberSpeed),
          forceSpeed
        }
      }, '*');
    } catch {}
  }

  function applyAllState(pushForceSpeed = false) {
    // page_hook.js decides about AV1 before settings can load, so YouTube keeps a small "off" note for the next page load.
    if (/(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname)) {
      try {
        if (settings.activationMode === 'force_off') localStorage.setItem('mega-stream-off', '1');
        else localStorage.removeItem('mega-stream-off');
      } catch {}
    }
    applyVideoEnhancer();
    applyStreamEnhancer();
    pushConfigToMainWorld(pushForceSpeed && speedOn() && settings.rememberSpeed ? Number(settings.playbackSpeed) || 1.0 : undefined);
    if (!isActive && windowedFsVideo) {
      exitWindowedFullscreen();
    }
    if (IS_TOP) {
      updateSpeedBox();
    }
  }

  function findBestVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return null;
    videos.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return br.width * br.height - ar.width * ar.height;
    });
    return videos[0];
  }

  // --- FastStream: Windowed Fullscreen (W / Esc) ---
  function exitWindowedFullscreen() {
    if (!windowedFsVideo) return;
    windowedFsVideo.classList.remove('ultron-proj-windowed-fs-video');
    windowedFsVideo = null;
    for (const anc of windowedFsAncestors) {
      try {
        anc.classList.remove('ultron-proj-windowed-fs-ancestor');
      } catch {}
    }
    windowedFsAncestors = [];
    document.documentElement?.classList.remove('ultron-proj-windowed-fs-active');
    document.documentElement?.classList.remove('ultron-proj-hide-cursor');
  }

  function enterWindowedFullscreen(video) {
    if (!video) return false;
    exitWindowedFullscreen();

    // Neutralize transformed/contained ancestors so position:fixed fills 100vw x 100vh cleanly.
    let node = video.parentElement;
    while (node && node !== document.documentElement) {
      try {
        const cs = window.getComputedStyle(node);
        if (
          cs.transform !== 'none' ||
          cs.filter !== 'none' ||
          cs.perspective !== 'none' ||
          cs.contain !== 'none' ||
          cs.clipPath !== 'none' ||
          cs.overflow !== 'visible' ||
          cs.zIndex !== 'auto'
        ) {
          node.classList.add('ultron-proj-windowed-fs-ancestor');
          windowedFsAncestors.push(node);
        }
      } catch {}
      node = node.parentElement;
    }

    video.classList.add('ultron-proj-windowed-fs-video');
    document.documentElement?.classList.add('ultron-proj-windowed-fs-active');
    windowedFsVideo = video;
    scheduleCursorAutoHide();
    return true;
  }

  async function toggleWindowedFullscreen() {
    if (windowedFsVideo) {
      exitWindowedFullscreen();
      showOsd('Windowed Fullscreen OFF');
      return { fullscreen: false, windowed: false };
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
    const video = findBestVideo();
    if (!video) return { fullscreen: false, windowed: false };
    enterWindowedFullscreen(video);
    showOsd('Windowed Fullscreen ON (W / Esc)');
    return { fullscreen: true, windowed: true };
  }

  async function toggleCinemaFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return { fullscreen: false };
    }
    if (windowedFsVideo) {
      exitWindowedFullscreen();
      return { fullscreen: false };
    }

    // On YouTube, prefer visible native player container fullscreen so captions/controls stay intact.
    const ytFsBtn = document.querySelector('.ytp-fullscreen-button');
    if (ytFsBtn && ytFsBtn.offsetParent !== null && location.hostname.includes('youtube.com')) {
      ytFsBtn.click();
      return { fullscreen: true };
    }

    const video = findBestVideo();
    if (!video) return { fullscreen: false };

    const target =
      video.closest('.html5-video-player, .video-player, [data-a-target="video-player"]') || video;

    try {
      await target.requestFullscreen();
      return { fullscreen: true };
    } catch {
      enterWindowedFullscreen(video);
      return { fullscreen: true, windowed: true };
    }
  }

  // --- OSD Toast ---
  function ensureOsd() {
    const host = document.fullscreenElement || document.body || document.documentElement;
    if (!host) return null;
    if (!osdEl) {
      osdEl = document.createElement('div');
      osdEl.id = 'ultron-proj-osd';
      osdEl.setAttribute('aria-live', 'polite');
    }
    if (osdEl.parentNode !== host) {
      try {
        host.appendChild(osdEl);
      } catch {
        return null;
      }
    }
    return osdEl;
  }

  function showOsd(text, durationMs = 1800) {
    if (!IS_TOP || !settings.showOsd) return;
    const el = ensureOsd();
    if (!el) return;
    el.textContent = text;
    el.classList.add('visible');
    clearTimeout(osdHideTimer);
    if (durationMs > 0) {
      osdHideTimer = setTimeout(() => el.classList.remove('visible'), durationMs);
    }
  }

  // --- Live latency: a small badge next to the chat title (Kick, Twitch); on the video when no chat shows ---
  let latencyEl = null;
  let latencySec = null;
  let reloadingUntil = 0;

  function chatHeader() {
    if (document.fullscreenElement) return null;
    const title = /(^|\.)kick\.com$/i.test(location.hostname)
      ? document.querySelector('#channel-chatroom [data-header] > h2')
      : /(^|\.)twitch\.tv$/i.test(location.hostname) ? document.getElementById('chat-room-header-label') : null;
    const header = title?.closest('[data-header], .stream-chat-header');
    const r = header?.getBoundingClientRect();
    return r && r.width > 120 && r.height > 10 && r.right > 0 && r.left < window.innerWidth ? title.parentElement : null;
  }

  function clearLatency() {
    latencyEl?.remove();
    document.querySelectorAll('.ultron-latency-header').forEach((h) => h.classList.remove('ultron-latency-header'));
  }

  function drawLatency() {
    const reloading = Date.now() < reloadingUntil;
    const v = (latencySec !== null || reloading) && settings.showLatency !== false && speedOn() ? findBestVideo() : null;
    if (!IS_TOP || !v) return clearLatency();
    if (!latencyEl) {
      latencyEl = document.createElement('button');
      latencyEl.type = 'button';
      latencyEl.id = 'ultron-proj-latency';
      latencyEl.title = 'Seconds behind the streamer. Click to reload the player.';
      latencyEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        latencyEl.blur(); // so Space still pauses the video
        if (Date.now() < reloadingUntil) return;
        reloadingUntil = Date.now() + 12000;
        latencySec = null;
        window.postMessage({ type: 'ULTRON_PROJ_RELOAD' }, '*');
        drawLatency();
        setTimeout(drawLatency, 12100);
      });
      latencyEl.append(document.createElement('i'), document.createElement('span'));
    }
    const header = chatHeader();
    const r = v.getBoundingClientRect();
    if (!header && (r.width < 240 || r.bottom < 60 || r.top > window.innerHeight - 40)) return clearLatency();
    const host = header || document.fullscreenElement || document.body;
    if (!host) return;
    if (latencyEl.parentNode !== host) {
      clearLatency();
      if (header) header.querySelector('h2, #chat-room-header-label').after(latencyEl);
      else host.appendChild(latencyEl);
    }
    header?.classList.add('ultron-latency-header');
    latencyEl.classList.toggle('on-video', !header);
    latencyEl.classList.toggle('reloading', latencySec === null);
    latencyEl.lastChild.textContent = latencySec === null ? 'Reloading' : `${latencySec.toFixed(1)}s`;
    latencyEl.style.top = header ? '' : `${Math.max(0, r.top) + 12}px`;
    latencyEl.style.right = header ? '' : `${Math.max(0, document.documentElement.clientWidth - r.right) + 12}px`;
  }
  window.addEventListener('scroll', () => { if (latencyEl?.isConnected) drawLatency(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (latencyEl?.isConnected) drawLatency(); }, { passive: true });

  // --- Speed box in the video's top left corner. Looks and works like the one in Video Speed Controller
  // (MIT, Copyright (c) 2014 Ilya Grigorik, see THIRD_PARTY_LICENSES.md) ---
  const SPEED_BOX_CSS = `
    * { line-height: 1.8em; font-family: sans-serif; font-size: 13px; }
    #box { position: absolute; top: 0; left: 0; margin: 10px 10px 10px 15px; padding: 4px; border-radius: 6px;
      background: black; color: white; opacity: 0.3; cursor: default; white-space: nowrap; user-select: none; }
    #box:hover > #speed { margin-right: 0.8em; }
    #speed { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; width: 2.8em;
      height: 1.4em; font-size: 14px; text-align: center; vertical-align: middle; cursor: grab; touch-action: none; }
    #speed:active, #box.dragging { cursor: grabbing; }
    #buttons { display: none; vertical-align: middle; font-size: 14px; line-height: 14px; }
    #box:hover #buttons, #box.dragging #buttons { display: inline-block; }
    button { margin: 0 2px 2px; padding: 1px 5px 3px; border: 0; border-radius: 5px; background: white; color: black;
      font: normal 14px/14px "Lucida Console", Monaco, monospace; cursor: pointer; transition: background 0.2s, color 0.2s; }
    button.jump { opacity: 0.65; }
    button:focus { outline: 0; }
    button:hover, button:active { opacity: 1; background: #2196f3; color: white; }
    button:active { font-weight: bold; }
  `;

  function makeSpeedBox() {
    const speedBoxEl = document.createElement('mega-stream-speed');
    speedBoxEl.style.cssText = 'all:initial;position:fixed;z-index:2147483646;display:none;';
    const root = speedBoxEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = SPEED_BOX_CSS;
    const box = document.createElement('div');
    box.id = 'box';
    const speedBoxValueEl = document.createElement('span');
    speedBoxValueEl.id = 'speed';
    const buttons = document.createElement('span');
    buttons.id = 'buttons';
    for (const [text, action, cls] of [['«', 'back', 'jump'], ['−', 'slower', ''], ['+', 'faster', ''], ['»', 'forward', 'jump']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.className = cls;
      b.addEventListener('click', () => {
        ACTIONS[action].run();
        b.blur(); // so Space still pauses the video
      });
      buttons.append(b);
    }
    // Drag it by the number. Double click = normal speed, again = back.
    speedBoxValueEl.addEventListener('pointerdown', (e) => {
      const from = [e.clientX - (parseInt(box.style.left) || 0), e.clientY - (parseInt(box.style.top) || 0)];
      speedBoxValueEl.setPointerCapture(e.pointerId);
      box.classList.add('dragging');
      const move = (m) => {
        box.style.left = `${m.clientX - from[0]}px`;
        box.style.top = `${m.clientY - from[1]}px`;
      };
      const stop = () => {
        box.classList.remove('dragging');
        speedBoxValueEl.removeEventListener('pointermove', move);
      };
      speedBoxValueEl.addEventListener('pointermove', move);
      speedBoxValueEl.addEventListener('pointerup', stop, { once: true });
      speedBoxValueEl.addEventListener('pointercancel', stop, { once: true });
    });
    speedBoxValueEl.addEventListener('dblclick', () => ACTIONS.normal.run());
    box.append(speedBoxValueEl, buttons);
    root.append(style, box);
    // The site must not pause or go fullscreen when the box is clicked.
    for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart']) {
      speedBoxEl.addEventListener(t, (e) => e.stopPropagation());
    }
    return { el: speedBoxEl, speed: speedBoxValueEl };
  }

  function updateSpeedBox() {
    const videos = speedOn() && settings.showSpeedBox ? [...document.querySelectorAll('video')] : [];
    const full = document.fullscreenElement;
    const host = full || document.body;
    const shown = new Set();
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      const show = r.width >= 40 && r.height >= 40 && r.top > -20 && r.top < innerHeight && v.readyState > 0
        && !(v.loop && v.muted && !v.controls) && host && host.tagName !== 'VIDEO' && (!full || full.contains(v))
        && getComputedStyle(v).visibility !== 'hidden';
      if (!show) continue;
      shown.add(v);
      if (!speedBoxes.has(v)) speedBoxes.set(v, makeSpeedBox());
      const { el, speed } = speedBoxes.get(v);
      if (el.parentNode !== host) host.append(el);
      const s = el.style;
      const top = `${Math.max(0, r.top) + (/(^|\.)netflix\.com$/.test(location.hostname) ? 85 : 0)}px`; // below Netflix's back arrow
      const left = `${Math.max(0, r.left)}px`;
      if (s.top !== top) s.top = top;
      if (s.left !== left) s.left = left;
      if (s.display !== 'block') s.display = 'block';
      const text = v.playbackRate.toFixed(2);
      if (speed.textContent !== text) speed.textContent = text;
    }
    for (const [v, { el }] of speedBoxes) {
      if (shown.has(v)) continue;
      if (v.isConnected) {
        el.style.display = 'none';
      } else {
        el.remove();
        speedBoxes.delete(v);
      }
    }
  }
  document.addEventListener('ratechange', () => updateSpeedBox(), true);
  document.addEventListener('fullscreenchange', () => setTimeout(updateSpeedBox, 100));
  window.addEventListener('scroll', () => { if (speedBoxes.size) updateSpeedBox(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (speedBoxes.size) updateSpeedBox(); }, { passive: true });
  setInterval(updateSpeedBox, 1000);

  function toggleSpeedBox() {
    settings.showSpeedBox = !settings.showSpeedBox;
    safeStorageSet({ showSpeedBox: settings.showSpeedBox });
    updateSpeedBox();
  }

  function setSpeed(newSpeed, persist = true) {
    const parsed = Number(newSpeed);
    const clamped = Number(Math.min(4.0, Math.max(0.25, Number.isFinite(parsed) ? parsed : 1.0)).toFixed(2));
    settings.playbackSpeed = clamped;
    if (Math.abs(clamped - 1.0) > 0.005) {
      liveCatchupState = { active: false, rate: clamped, lagSec: liveCatchupState.lagSec };
    }
    if (persist) {
      safeStorageSet({ playbackSpeed: clamped });
    }
    window.postMessage({ type: 'ULTRON_PROJ_SET_SPEED', speed: clamped }, '*');
    updateSpeedBox();
    if (![...speedBoxes.values()].some((b) => b.el.style.display === 'block')) showOsd(`Speed ${clamped.toFixed(2)}×`); // the box already shows it
    return clamped;
  }

  // --- Hotkeys (same feel as Video Speed Controller) ---
  let speedBeforeReset = 0;

  function isTyping(e) {
    // composedPath sees into chat boxes built as web components; e.target only shows their outer shell.
    const el = e.composedPath?.()[0] || e.target;
    return Boolean(el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.nodeName) || el.isContentEditable));
  }

  function hasWatchableVideo() {
    // Silent looping clips (GIF-style) don't count, so letters keep working normally on those pages.
    return [...document.querySelectorAll('video')].some((v) => !(v.loop && v.muted && !v.controls));
  }

  const curSpeed = () => Number(settings.playbackSpeed) || 1.0;
  // While a live stream catches up, + and - start from the speed you see.
  const shownSpeed = () => {
    const rate = liveCatchupState.active && Math.abs(curSpeed() - 1) <= 0.005 ? findBestVideo()?.playbackRate : 0;
    return rate ? Math.round(rate * 10) / 10 : curSpeed();
  };

  const ACTIONS = {
    slower: { hold: true, run: () => setSpeed(shownSpeed() - 0.1) },
    faster: { hold: true, run: () => setSpeed(shownSpeed() + 0.1) },
    back: { hold: true, run: () => seekBy(-10) },
    forward: { hold: true, run: () => seekBy(10) },
    normal: {
      run: () => {
        // Normal speed; again = back to the speed you had.
        const cur = curSpeed();
        if (Math.abs(cur - 1) > 0.005) {
          speedBeforeReset = cur;
          setSpeed(1.0);
        } else {
          setSpeed(speedBeforeReset || 1.0);
        }
      }
    },
    fast: {
      run: () => {
        const fast = Number(settings.fastSpeed) || 1.8;
        setSpeed(Math.abs(curSpeed() - fast) < 0.05 ? 1.0 : fast);
      }
    },
    badge: { run: () => toggleSpeedBox() },
    windowed: { cinema: true, run: () => toggleWindowedFullscreen() },
    fullscreen: { cinema: true, run: () => toggleCinemaFullscreen() },
    dimmer: {
      cinema: true,
      run: () => {
        settings.cinemaBackdrop = !settings.cinemaBackdrop;
        safeStorageSet({ cinemaBackdrop: settings.cinemaBackdrop });
        applyAllState(false);
        showOsd(`Cinema Backdrop ${settings.cinemaBackdrop ? 'ON' : 'OFF'}`);
      }
    },
    picture: {
      cinema: true,
      run: () => {
        settings.enhancerEnabled = !settings.enhancerEnabled;
        safeStorageSet({ enhancerEnabled: settings.enhancerEnabled });
        applyAllState(false);
        showOsd(`Picture Enhancer ${settings.enhancerEnabled ? 'ON' : 'OFF'}`);
      }
    }
  };

  function seekBy(sec) {
    window.postMessage({ type: 'ULTRON_PROJ_SEEK', delta: sec }, '*');
    showOsd(sec < 0 ? `Rewind −${-sec}s` : `Advance +${sec}s`);
  }

  function handleKeyDown(e) {
    if (!speedOn() || typeof e.key !== 'string' || e.isComposing) return;
    if (e.key === 'Escape' && windowedFsVideo) {
      e.preventDefault();
      exitWindowedFullscreen();
      showOsd('Windowed Fullscreen OFF');
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey || isTyping(e)) return;
    // The physical key, so Caps Lock and other keyboard languages don't matter.
    const letter = /^Key[A-Z]$/.test(e.code || '') ? e.code[3].toLowerCase() : e.key.toLowerCase();
    const id = (e.shiftKey ? 'shift+' : '') + letter;
    const name = Object.keys(ACTIONS).find((a) => settings.hotkeys?.[a] === id);
    const key = name ? ACTIONS[name] : null;
    // Main monitor: speed keys only. Cinema keys stay Monitor-3-only.
    if (!key || (key.cinema && !isActive) || !hasWatchableVideo()) return;
    // One press = one action: the site and the separate Video Speed Controller don't get this key too.
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat && !key.hold) return; // holding an on/off key must not flicker
    key.run();
  }

  function scheduleCursorAutoHide() {
    document.documentElement?.classList.remove('ultron-proj-hide-cursor');
    clearTimeout(cursorHideTimer);
    if (isActive && settings.autoHideCursor && (document.fullscreenElement || windowedFsVideo)) {
      cursorHideTimer = setTimeout(() => {
        document.documentElement?.classList.add('ultron-proj-hide-cursor');
      }, 2200);
    }
  }

  function setupCursorAutoHide() {
    window.addEventListener('mousemove', scheduleCursorAutoHide, { passive: true });
    document.addEventListener('fullscreenchange', () => {
      scheduleCursorAutoHide();
      if (IS_TOP) {
        drawLatency();
        if (osdEl) ensureOsd();
        updateSpeedBox();
      }
    });
  }

  function queryMainTelemetry() {
    return new Promise((resolve) => {
      const requestId = `${Date.now()}_${Math.random()}`;
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMsg);
        resolve(telemetryCache || { hasVideo: false });
      }, 300);
      function onMsg(event) {
        if (event.source !== window || event.data?.type !== 'ULTRON_PROJ_TELEMETRY_RES') return;
        if (event.data.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        telemetryCache = event.data.telemetry;
        if (typeof telemetryCache?.latencyCatchupActive === 'boolean') {
          liveCatchupState = {
            active: telemetryCache.latencyCatchupActive,
            rate: telemetryCache.playbackRate || 1.0,
            lagSec: telemetryCache.liveLagSec || 0
          };
          updateSpeedBox();
        }
        resolve(event.data.telemetry);
      }
      window.addEventListener('message', onMsg);
      window.postMessage({ type: 'ULTRON_PROJ_TELEMETRY_REQ', requestId }, '*');
    });
  }

  // Listen for SpeedArbiter native-menu sync and Live Latency Catch-Up state notifications from MAIN world.
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data.type !== 'string') return;
    if (event.data.type === 'ULTRON_PROJ_SPEED_SYNC') {
      const num = Number(event.data.speed);
      if (Number.isFinite(num)) {
        const clamped = Number(Math.min(4.0, Math.max(0.25, num)).toFixed(2));
        settings.playbackSpeed = clamped;
        if (IS_TOP && settings.rememberSpeed) {
          safeStorageSet({ playbackSpeed: clamped });
        }
        updateSpeedBox();
      }
    } else if (event.data.type === 'ULTRON_PROJ_LATENCY') {
      const sec = event.data.sec;
      latencySec = typeof sec === 'number' && Number.isFinite(sec) ? sec : null;
      if (latencySec !== null) reloadingUntil = 0;
      drawLatency();
    } else if (event.data.type === 'ULTRON_PROJ_OVERLOAD') {
      overloaded = Boolean(event.data.on);
      applyVideoEnhancer();
      applyStreamEnhancer();
    } else if (event.data.type === 'ULTRON_PROJ_CATCHUP_STATE') {
      liveCatchupState = {
        active: Boolean(event.data.active),
        rate: Number(event.data.rate) || 1.0,
        lagSec: Number(event.data.lagSec) || 0
      };
      updateSpeedBox();
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'ULTRON_GET_STATUS') {
      // Only top frame replies so ad/chat iframes never hijack popup telemetry.
      if (!IS_TOP) return;
      Promise.all([refreshMonitor3State(), queryMainTelemetry()])
        .then(([, telemetry]) => {
          sendResponse({
            ok: true,
            isMonitor3,
            isActive,
            windowedFullscreen: Boolean(windowedFsVideo),
            screenTop: window.screenTop,
            availTop: window.screen?.availTop ?? 0,
            settings,
            telemetry
          });
        })
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;
    }
    if (msg.type === 'ULTRON_TOGGLE_FULLSCREEN') {
      if (!IS_TOP && !findBestVideo()) return;
      toggleCinemaFullscreen()
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;
    }
    if (msg.type === 'ULTRON_TOGGLE_WINDOWED_FS') {
      if (!IS_TOP && !findBestVideo()) return;
      toggleWindowedFullscreen()
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;
    }
    if (msg.type === 'ULTRON_SET_SPEED') {
      const s = setSpeed(msg.speed, IS_TOP);
      if (IS_TOP) {
        sendResponse({ ok: true, speed: s });
      }
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const [k, v] of Object.entries(changes)) {
      settings[k] = v.newValue;
    }
    drawLatency();
    isActive =
      settings.activationMode === 'force_on' ||
      (settings.activationMode === 'auto' && isMonitor3);
    applyAllState(false);
    if (IS_TOP) {
      safeSendMessage({ type: 'ULTRON_UPDATE_BADGE', active: isActive });
    }
  });

  async function init() {
    if (!isRuntimeAlive()) return;
    try {
      const stored = await chrome.storage.local.get(null);
      if (stored && typeof stored === 'object') {
        settings = { ...settings, ...stored };
      }
    } catch {}
    isMonitor3 = detectMonitor3Local();
    isActive =
      settings.activationMode === 'force_on' ||
      (settings.activationMode === 'auto' && isMonitor3);

    applyAllState(true);
    if (IS_TOP) {
      safeSendMessage({ type: 'ULTRON_UPDATE_BADGE', active: isActive });
    }

    setupCursorAutoHide();
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', () => refreshMonitor3State(), { passive: true });
    window.addEventListener('focus', () => refreshMonitor3State(), { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshMonitor3State();
    });

    if (IS_TOP) {
      pollIntervalId = setInterval(() => {
        if (!isRuntimeAlive()) {
          clearInterval(pollIntervalId);
          pollIntervalId = null;
          return;
        }
        if (document.visibilityState === 'visible') {
          refreshMonitor3State();
        }
      }, 1200);
    }
  }

  init();
})();
