// Runs in MAIN world at document_start.
// Mega Stream:
// 1. FastStream style: aggressive preload hints (preload=auto).
// 2. Enhancer style: YouTube (up to 4K/1440p/1080p) + Twitch (Source/chunked) + Kick (Source)
//    quality locking, PLUS live-stream latency catch-up (8s behind -> 1.06x -> 4s -> 1.0x).
// 3. Video Speed Controller style: SpeedArbiter fight-back guard against ad/quality playbackRate resets,
//    instant rate/seek control, and live stream telemetry.
(() => {
  if (window.__ultronProjMainHookInstalled) return;
  window.__ultronProjMainHookInstalled = true;

  const QUALITY_LADDER = ['highres', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium'];

  // The 1.06x speed-up makes 60fps look uneven, so Twitch/YouTube Live only use it when really behind.
  const LIVE_DRIFT_START_SEC = 8;
  const LIVE_DRIFT_STOP_SEC = 4;
  const LIVE_CATCHUP_RATE = 1.06;
  const LIVE_DVR_MAX_LAG_SEC = 45.0;
  // Kick and Twitch: stay close to live. Very far behind = skip, or start the stream again.
  // Kick also plays faster (never above 1.2x). The speed follows three things:
  // the delay right now, how much video was loaded at the lowest point of the last 3 seconds, and "goal":
  // the delay this connection can hold. Goal goes up after a stall and slowly back down while it plays well.
  const STAY_TARGET_SEC = 2;
  const STAY_SKIP_SEC = 10;
  const STAY_RELOAD_SEC = 8;
  const GOAL_START = 1.6;
  const GOAL_MIN = 1.2;
  const GOAL_MAX = 4;
  const stay = { video: null, starved: 0, holdUntil: 0, lastSkip: 0, lastReload: 0, goal: GOAL_START, calmSince: 0, seen: null, loaded: [], best: Infinity };

  // on(): speed + quality lock run on Monitor 3 (active) AND in main-monitor lite mode.
  // Preload stays Monitor-3-only (state.active); live catch-up too, except on Kick (catchupOn).
  function on() {
    return Boolean(state.active || state.lite);
  }

  let state = {
    active: false,
    lite: false,
    gpu: null, // false = Brave isn't using the graphics card
    qualityLockEnabled: true,
    maxQualityTarget: 'hd2160',
    liveLatencyCatchup: true,
    aggressivePreload: true,
    playbackSpeed: 1.0,
    rememberSpeed: true
  };

  // Quality lock tracking
  let lastAppliedYtVideoId = '';
  let lastLockedYtQuality = '';
  let ytLockCooldownUntil = 0;
  let lastAppliedTwitchPath = '';
  let twitchLockCooldownUntil = 0;

  // SpeedArbiter state
  let desiredSpeed = 1.0;
  let hasLocalSpeedOverride = false;
  let lastExtensionWriteAt = 0;
  let lastExtensionWriteRate = 1.0;
  let lastUserControlClickAt = 0;
  let arbiterFightBacks = 0;
  let fightBackWindowStart = 0;
  let fightBackCountInWindow = 0;

  // Live latency catch-up state
  let latencyCatchupActive = false;
  let catchupRate = LIVE_CATCHUP_RATE;
  let lastLiveLagSec = 0;
  let lastVideoIsLive = false;

  function isYouTube() {
    const h = location.hostname;
    return h.includes('youtube.com') || h.includes('youtube-nocookie.com');
  }

  function isTwitch() {
    return location.hostname.includes('twitch.tv');
  }

  function isKick() {
    return location.hostname.includes('kick.com');
  }

  function isQualityHost() {
    return isYouTube() || isTwitch() || isKick();
  }

  // Live catch-up runs on the big screen, and on every screen for Kick and Twitch.
  function catchupOn() {
    return Boolean(state.active || (state.lite && (isKick() || isTwitch())));
  }

  // --- AV1 block (YouTube only) ---
  // Many graphics cards (e.g. AMD RX 5000) can't decode AV1, so it would run on the CPU. Saying "no" makes YouTube send VP9/H.264.
  let switchedOff = false;
  try { switchedOff = isYouTube() && localStorage.getItem('mega-stream-off') === '1'; } catch {}
  if (isYouTube() && !switchedOff) {
    const isAv1 = (t) => /av01|av1/i.test(String(t || ''));
    try {
      const real = window.MediaSource?.isTypeSupported;
      if (real) window.MediaSource.isTypeSupported = function (t) { return isAv1(t) ? false : real.call(this, t); };
      const mc = window.MediaCapabilities?.prototype;
      const info = mc?.decodingInfo;
      if (info) {
        mc.decodingInfo = function (cfg) {
          return isAv1(cfg?.video?.contentType)
            ? Promise.resolve({ supported: false, smooth: false, powerEfficient: false, keySystemAccess: null, configuration: cfg })
            : info.call(this, cfg);
        };
      }
    } catch {}
  }

  // --- Overload guard ---
  // Over 10% dropped frames for ~6s: first drop the picture filters, then lower quality one step at a time.
  // Stays lowered until the page changes, so it never bounces up and down.
  const LADDER_HEIGHT = { highres: 4320, hd2160: 2160, hd1440: 1440, hd1080: 1080, hd720: 720, large: 480, medium: 360 };
  let loadCapH = Infinity;
  let filtersDropped = false;
  let guard = { video: null, dropped: 0, total: 0, bad: 0, path: '' };

  function maxHeight() {
    const target = LADDER_HEIGHT[state.maxQualityTarget] || 2160;
    return Math.min(target, state.gpu === false ? 1080 : Infinity, loadCapH);
  }

  function checkOverload() {
    if (guard.path !== location.pathname + location.search) {
      guard = { video: null, dropped: 0, total: 0, bad: 0, path: location.pathname + location.search };
      loadCapH = Infinity;
      if (filtersDropped) {
        filtersDropped = false;
        window.postMessage({ type: 'ULTRON_PROJ_OVERLOAD', on: false }, '*');
      }
    }
    const v = pickPrimaryVideo();
    const q = v?.getVideoPlaybackQuality?.();
    if (!q) return;
    const dropped = q.droppedVideoFrames - guard.dropped;
    const total = q.totalVideoFrames - guard.total;
    const sameVideo = guard.video === v && total >= 0;
    guard.video = v;
    guard.dropped = q.droppedVideoFrames;
    guard.total = q.totalVideoFrames;
    // Sped-up video drops frames by design; too few frames means loading or paused.
    if (!sameVideo || v.paused || v.seeking || total < 30 || Math.abs((v.playbackRate || 1) - 1) > 0.005) {
      guard.bad = 0;
      return;
    }
    guard.bad = dropped / total > 0.1 ? guard.bad + 1 : 0;
    if (guard.bad < 3) return;
    guard.bad = 0;
    if (!filtersDropped) {
      filtersDropped = true;
      window.postMessage({ type: 'ULTRON_PROJ_OVERLOAD', on: true }, '*');
    } else if (isQualityHost() && state.qualityLockEnabled) {
      loadCapH = [1440, 1080, 720, 480].find((h) => h < Math.min(v.videoHeight, maxHeight())) || 480;
      ytLockCooldownUntil = 0;
      twitchLockCooldownUntil = 0;
    }
  }

  function clampSpeed(speed) {
    const num = Number(speed);
    return Number(Math.min(4.0, Math.max(0.25, Number.isFinite(num) ? num : 1.0)).toFixed(2));
  }

  function hasCustomSpeed() {
    return Math.abs(desiredSpeed - 1.0) > 0.005;
  }

  function pickPrimaryVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return null;
    // Prefer visible playing video with decoded frames, then largest visible area, then highest resolution.
    videos.sort((a, b) => {
      const aPlay = !a.paused && !a.ended && a.readyState >= 2 ? 1 : 0;
      const bPlay = !b.paused && !b.ended && b.readyState >= 2 ? 1 : 0;
      if (aPlay !== bPlay) return bPlay - aPlay;
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      const aArea = ar.width * ar.height;
      const bArea = br.width * br.height;
      if (aArea !== bArea) return bArea - aArea;
      return (b.videoWidth * b.videoHeight) - (a.videoWidth * a.videoHeight);
    });
    return videos[0];
  }

  function writePlaybackRate(video, rate) {
    if (!video) return;
    const clamped = clampSpeed(rate);
    lastExtensionWriteAt = Date.now();
    lastExtensionWriteRate = clamped;
    try {
      if (Math.abs((video.playbackRate || 1.0) - clamped) > 0.003) {
        video.playbackRate = clamped;
      }
    } catch {}
  }

  function notifyCatchupState(active, rate, lagSec) {
    try {
      window.postMessage({
        type: 'ULTRON_PROJ_CATCHUP_STATE',
        active: Boolean(active),
        rate: Number(rate || 1.0),
        lagSec: Number((lagSec || 0).toFixed(1))
      }, '*');
    } catch {}
  }

  function disarmLatencyCatchup(video, snapBackToDesired = true) {
    if (!latencyCatchupActive) return;
    latencyCatchupActive = false;
    const target = hasCustomSpeed() ? desiredSpeed : 1.0;
    if (snapBackToDesired) {
      const v = video || pickPrimaryVideo();
      if (v) writePlaybackRate(v, target);
    }
    notifyCatchupState(false, target, lastLiveLagSec);
  }

  // --- 1. FastStream: Aggressive Preload ---
  function applyPreloadHints() {
    if (!state.active || !state.aggressivePreload) return;
    const videos = document.querySelectorAll('video');
    for (const v of videos) {
      if (v.preload !== 'auto') {
        try {
          v.preload = 'auto';
        } catch {}
      }
    }
  }

  // --- React Fiber Helper (bounded, read-only traversal for Twitch/Kick player quality controllers) ---
  function getReactFiber(el) {
    if (!el || typeof el !== 'object') return null;
    try {
      const keys = Object.keys(el);
      for (const k of keys) {
        if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) {
          return el[k];
        }
      }
    } catch {}
    return null;
  }

  function findInFiberChain(startEl, predicate, maxClimb = 35) {
    let fiber = getReactFiber(startEl);
    let steps = 0;
    const seen = new Set();
    while (fiber && steps < maxClimb && !seen.has(fiber)) {
      seen.add(fiber);
      steps++;
      try {
        const res = predicate(fiber);
        if (res) return res;
      } catch {}
      fiber = fiber.return;
    }
    return null;
  }

  // --- 2A. Enhancer: YouTube Quality Lock ---
  function lockYouTubeQuality() {
    if (!on() || !state.qualityLockEnabled || !isYouTube()) return;

    const player =
      document.getElementById('movie_player') ||
      document.getElementById('c4-player') ||
      document.querySelector('.html5-video-player');

    if (!player || typeof player.getAvailableQualityLevels !== 'function') return;

    const available = player.getAvailableQualityLevels();
    if (!Array.isArray(available) || available.length === 0) return;

    const maxH = maxHeight();
    const startIdx = Math.max(0, QUALITY_LADDER.findIndex((q) => LADDER_HEIGHT[q] <= maxH));
    let target = null;
    for (let i = startIdx; i < QUALITY_LADDER.length; i++) {
      if (available.includes(QUALITY_LADDER[i])) {
        target = QUALITY_LADDER[i];
        break;
      }
    }
    if (!target) {
      target = available.find((q) => q && q !== 'auto') || null;
    }
    if (!target) return;

    let videoId = '';
    try {
      videoId = player.getVideoData?.()?.video_id || location.search;
    } catch {}

    const current = typeof player.getPlaybackQuality === 'function' ? player.getPlaybackQuality() : '';
    const now = Date.now();
    if (videoId !== lastAppliedYtVideoId) {
      lastAppliedYtVideoId = videoId;
      lastLockedYtQuality = '';
      ytLockCooldownUntil = 0;
    }

    if (current === target && lastLockedYtQuality === target) return;
    if (now < ytLockCooldownUntil) return;

    try {
      if (typeof player.setPlaybackQualityRange === 'function') {
        player.setPlaybackQualityRange(target, target);
      }
      if (typeof player.setPlaybackQuality === 'function') {
        player.setPlaybackQuality(target);
      }
      lastLockedYtQuality = target;
      ytLockCooldownUntil = now + 2500;
    } catch {}
  }

  // --- 2B. Enhancer: Twitch Source (chunked) Quality Lock ---
  function lockTwitchQuality() {
    if (!on() || !state.qualityLockEnabled || !isTwitch()) return;

    try {
      const raw = localStorage.getItem('video-quality');
      const parsed = raw ? JSON.parse(raw) : null;
      const base = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      if (base.default !== 'chunked') {
        localStorage.setItem('video-quality', JSON.stringify({ ...base, default: 'chunked' }));
      }
    } catch {}

    const now = Date.now();
    const path = location.pathname;
    if (lastAppliedTwitchPath === path && now < twitchLockCooldownUntil) return;

    const anchor = document.querySelector('[data-a-target="video-player"]') || pickPrimaryVideo();
    if (!anchor) return;

    const controller = findInFiberChain(anchor, (fiber) => {
      const candidates = [fiber.memoizedProps, fiber.stateNode, fiber.memoizedProps?.mediaPlayerInstance];
      for (const c of candidates) {
        if (c && typeof c.getQualities === 'function' && typeof c.setQuality === 'function') {
          return c;
        }
      }
      return null;
    });

    if (!controller) return;

    try {
      const qualities = controller.getQualities();
      if (!Array.isArray(qualities) || qualities.length === 0) return;
      const nonAuto = qualities.filter((q) => q && q.group !== 'auto' && q.name !== 'auto');
      const maxH = maxHeight();
      const fits = nonAuto.filter((q) => (q.height || 0) <= maxH);
      const list = fits.length ? fits : nonAuto;
      const source =
        list.find((q) => q.group === 'chunked') ||
        list.sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0))[0];
      if (!source) return;

      const current = typeof controller.getQuality === 'function' ? controller.getQuality() : null;
      if (!current || current.group !== source.group || current.name !== source.name) {
        controller.setQuality(source);
      }
      lastAppliedTwitchPath = path;
      twitchLockCooldownUntil = now + 6000;
    } catch {}
  }

  // --- 2C. Kick quality lock (v1.3.0) ---
  // Kick runs the Amazon IVS player in a Web Worker and its Auto mode is capped at 720p
  // (it sends setAutoMaxQuality 720p60) even when the stream has 1080p60. The player object is no
  // longer reachable through React, so we listen to and speak the worker's own messages:
  //   page -> worker {id, funcName, args}      worker -> page {id, type, arg}
  // A quality picked by hand in Kick's menu always wins until the next stream.
  // If the connection stalls 3 times in a minute we drop one step, then try the higher one again later.
  const kickPlayers = new Map(); // "<worker>:<id>" -> player record
  const KICK_STALLS = 3;
  const KICK_STALL_WINDOW_MS = 60000;
  const KICK_CLICK_MS = 1500;
  let lastTrustedClickAt = -1e9;
  let kickRewound = false;

  function kickLockOn() {
    return on() && state.qualityLockEnabled && location.pathname !== '/';
  }

  function applyKickLock(p) {
    if (!p.qualities.length || p.manual) return;
    if (!kickLockOn()) {
      // Lock switched off: hand control back to Kick exactly as it had set things up.
      if (p.locked) {
        p.locked = '';
        p.send('setAutoQualityMode', [true]);
        if (p.pageAutoMax) p.send('setAutoMaxQuality', p.pageAutoMax);
      }
      return;
    }
    const now = Date.now();
    if (p.stepDown > 0 && now > p.retryAt) {
      p.stepDown--;
      p.stalls = [];
      p.retryAt = now + p.retryWait;
    }
    const maxH = maxHeight();
    const allowed = p.qualities.filter((q) => (q.height || 0) <= maxH);
    const list = allowed.length ? allowed : p.qualities.slice(-1);
    const pick = list[Math.min(p.stepDown, list.length - 1)];
    const key = pick.name + '|' + pick.bitrate;
    if (p.locked === key) return;
    p.locked = key;
    p.changedAt = now;
    p.send('setAutoQualityMode', [false]);
    p.send('setQuality', [pick, true]);
  }

  function lockKickQuality() {
    for (const p of kickPlayers.values()) applyKickLock(p);
  }

  function noteKickStall(p) {
    const now = Date.now();
    // Ignore the start of a stream, the moment after a quality change, and background tabs.
    if (!p.locked || !p.playedOnce || now - p.changedAt < 5000 || document.visibilityState !== 'visible') return;
    p.stalls = p.stalls.filter((t) => now - t < KICK_STALL_WINDOW_MS);
    p.stalls.push(now);
    if (p.stalls.length < KICK_STALLS || p.stepDown >= p.qualities.length - 1) return;
    p.stalls = [];
    p.stepDown++;
    p.retryWait = Math.min(p.retryWait ? p.retryWait * 2 : 120000, 900000);
    p.retryAt = now + p.retryWait;
    applyKickLock(p);
  }

  function attachKickWorker(worker, workerNo) {
    const rawPost = worker.postMessage;
    const get = (id) => {
      const key = workerNo + ':' + id;
      let p = kickPlayers.get(key);
      if (!p) {
        p = { qualities: [], send: (funcName, args) => rawPost.call(worker, { id, funcName, args }) };
        resetKickStream(p);
        p.retryWait = 0;
        kickPlayers.set(key, p);
      }
      return p;
    };

    worker.postMessage = function (msg, ...rest) {
      try {
        if (msg && typeof msg.funcName === 'string') {
          const p = get(msg.id);
          const fn = msg.funcName;
          const clicked = performance.now() - lastTrustedClickAt < KICK_CLICK_MS;
          if (fn === 'load') {
            p.qualities = [];
            resetKickStream(p);
            p.loadArgs = msg.args;
            p.manualArgs = null;
            kickRewound = false;
          } else if (fn === 'delete') {
            kickPlayers.delete(workerNo + ':' + msg.id);
          } else if (fn === 'setAutoMaxQuality') {
            p.pageAutoMax = msg.args;
          } else if (fn === 'setQuality' || (fn === 'setAutoQualityMode' && msg.args?.[0] === true)) {
            if (clicked && p.playedOnce) {
              p.manual = true; // picked by hand in Kick's own menu
              p.manualArgs = fn === 'setQuality' ? msg.args : null;
              p.locked = '';
            } else if (p.locked && !p.manual) {
              return undefined; // Kick trying to undo the lock by itself
            }
          }
        }
      } catch {}
      return rawPost.call(this, msg, ...rest);
    };

    worker.addEventListener('message', (e) => {
      try {
        const d = e.data;
        if (!d || typeof d !== 'object') return;
        if (d.type === 12 && d.arg?.key === 'qualities' && Array.isArray(d.arg.value)) {
          const p = get(d.id);
          p.qualities = d.arg.value
            .filter((q) => q && q.height && q.name !== 'auto')
            .sort((a, b) => b.height - a.height || (b.bitrate || 0) - (a.bitrate || 0));
          p.locked = '';
          if (p.manual && p.manualArgs) { // our own reload: keep the quality picked by hand
            p.send('setAutoQualityMode', [false]);
            p.send('setQuality', p.manualArgs);
          }
          applyKickLock(p);
        } else if (d.type === 12 && d.arg?.key === 'liveLatency') {
          Object.assign(get(d.id), { latency: Number(d.arg.value), latencyAt: Date.now() });
        } else if (d.type === 0 && d.arg === 'Playing') {
          get(d.id).playedOnce = true;
        } else if (d.type === 0 && d.arg === 'Buffering') {
          noteKickStall(get(d.id));
        }
      } catch {}
    });
  }

  function resetKickStream(p) {
    Object.assign(p, { locked: '', manual: false, playedOnce: false, changedAt: 0, stalls: [], stepDown: 0, retryAt: 0, pageAutoMax: null });
  }

  if (isKick() && typeof window.Worker === 'function') {
    let workerNo = 0;
    window.Worker = new Proxy(window.Worker, {
      construct(target, args, newTarget) {
        const w = Reflect.construct(target, args, newTarget);
        try {
          if (/ivs/i.test(String(args[0]))) attachKickWorker(w, ++workerNo);
        } catch {}
        return w;
      }
    });
  }

  if (isKick() || isTwitch()) {
    document.addEventListener('pointerdown', (e) => { if (e.isTrusted) lastTrustedClickAt = performance.now(); }, true);
    window.addEventListener('keydown', (e) => {
      // Typing in chat isn't a player choice.
      if (e.isTrusted && !e.target?.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(e.target?.tagName || '')) {
        lastTrustedClickAt = performance.now();
      }
    }, true);
    // Rewound by hand: leave it there. Jumping forward again clears it.
    let lastTime = 0;
    document.addEventListener('timeupdate', (e) => {
      if (e.target === pickPrimaryVideo() && !e.target.seeking) lastTime = e.target.currentTime;
    }, true);
    document.addEventListener('seeking', (e) => {
      if (e.target !== pickPrimaryVideo() || performance.now() - lastTrustedClickAt > KICK_CLICK_MS) return;
      const jump = e.target.currentTime - lastTime;
      if (jump < -3) kickRewound = true;
      else if (jump > 3) kickRewound = false;
    }, true);
    // A stall: this connection needs more reserve. More so when it was us speeding up.
    document.addEventListener('waiting', (e) => {
      const now = Date.now();
      if (e.target !== stay.video || now < stay.holdUntil || e.target.seeking) return;
      stay.goal = Math.min(GOAL_MAX, stay.goal + (catchupRate > 1 && latencyCatchupActive ? 0.6 : 0.3));
      stay.calmSince = now;
      stay.holdUntil = now + 4000;
      disarmLatencyCatchup(e.target, true);
    }, true);
  }

  // --- 2D. Enhancer: Live-Stream Latency Catch-Up ---
  function getBufferedAhead(video) {
    try {
      if (!video || !video.buffered || video.buffered.length === 0) return 0;
      const t = video.currentTime || 0;
      for (let i = 0; i < video.buffered.length; i++) {
        const start = video.buffered.start(i);
        const end = video.buffered.end(i);
        if (t >= start - 0.5 && t <= end + 0.5) {
          return Math.max(0, end - t);
        }
      }
    } catch {}
    return 0;
  }

  function inspectLiveStream(video) {
    const bufferedAhead = getBufferedAhead(video);
    if (!video) return { isLive: false, liveLagSec: 0, bufferedAhead: 0, dvrRewound: false };

    if (isYouTube()) {
      const player =
        document.getElementById('movie_player') ||
        document.querySelector('.html5-video-player');
      let videoData = null;
      let progress = null;
      try {
        videoData = player?.getVideoData?.() || null;
      } catch {}
      try {
        progress = player?.getProgressState?.() || null;
      } catch {}

      const liveDom = document.querySelector('.ytp-live');
      const liveDomVisible = Boolean(liveDom && liveDom.offsetParent !== null);
      const isLive =
        Boolean(videoData?.isLive) ||
        Boolean(progress?.isLivePlayback) ||
        (liveDomVisible && videoData?.isLive !== false);

      if (!isLive) {
        return { isLive: false, liveLagSec: 0, bufferedAhead, dvrRewound: false };
      }

      let dvrLag = bufferedAhead;
      let hasDvrLag = false;
      if (progress && Number.isFinite(progress.seekableEnd) && Number.isFinite(progress.current)) {
        dvrLag = Math.max(0, progress.seekableEnd - progress.current);
        hasDvrLag = true;
      } else if (video.seekable && video.seekable.length > 0) {
        try {
          dvrLag = Math.max(0, video.seekable.end(video.seekable.length - 1) - (video.currentTime || 0));
          hasDvrLag = true;
        } catch {}
      }

      const dvrRewound = hasDvrLag && dvrLag > LIVE_DVR_MAX_LAG_SEC;
      // Only burn playable buffered surplus so catch-up never stalls/rebuffers.
      const effectiveLag = hasDvrLag ? Math.min(bufferedAhead, dvrLag) : bufferedAhead;
      return { isLive: true, liveLagSec: effectiveLag, bufferedAhead, dvrRewound };
    }

    if (isTwitch()) {
      const p = location.pathname;
      const isVodOrClip = p.includes('/videos/') || p.includes('/clip/') || p.startsWith('/directory');
      if (isVodOrClip) return { isLive: false, liveLagSec: 0, bufferedAhead, dvrRewound: false };

      const hasLiveBadge = Boolean(
        document.querySelector('[data-a-target="player-live-indicator"], .live-indicator-container')
      );
      const isLive = video.duration === Infinity || video.duration > 604800 || hasLiveBadge;
      return { isLive, liveLagSec: isLive ? bufferedAhead : 0, bufferedAhead, dvrRewound: kickRewound };
    }

    if (isKick()) {
      const p = location.pathname;
      const isVodOrClip = p === '/' || p.includes('/video/') || p.includes('/videos/') || p.includes('/clips/');
      if (isVodOrClip) return { isLive: false, liveLagSec: 0, bufferedAhead, dvrRewound: false };

      const hasKickPlayer = Boolean(document.querySelector('#video-player, #injected-embedded-channel-player-video'));
      const isLive = video.duration === Infinity || video.duration > 604800 || hasKickPlayer;
      return { isLive, liveLagSec: isLive ? bufferedAhead : 0, bufferedAhead, dvrRewound: kickRewound };
    }

    return { isLive: false, liveLagSec: 0, bufferedAhead, dvrRewound: false };
  }

  // --- Real latency: seconds between the streamer and this screen, as the site's own player measures it. null = not live. ---
  let twitchPlayer = null;
  let twitchPlayerFor = null;
  function realLatency(v) {
    if (!v || !inspectLiveStream(v).isLive) return null;
    let sec = NaN;
    try {
      if (isKick()) {
        const p = [...kickPlayers.values()].filter((q) => q.latencyAt).sort((a, b) => b.latencyAt - a.latencyAt)[0];
        if (p && Date.now() - p.latencyAt < 10000) sec = p.latency;
      } else if (isTwitch()) {
        if (twitchPlayerFor !== v || !twitchPlayer) {
          twitchPlayerFor = v;
          let start = v; // Twitch adds the <video> outside React, so begin at the nearest parent React knows
          while (start && !getReactFiber(start)) start = start.parentElement;
          twitchPlayer = start && findInFiberChain(start, (fiber) => {
            const m = fiber.memoizedProps?.mediaPlayerInstance;
            return [m, m?.playerInstance].find((q) => typeof q?.getLiveLatency === 'function') || null;
          }, 60);
        }
        sec = Number(twitchPlayer?.getLiveLatency());
      } else if (isYouTube()) {
        // YouTube's own "Live Latency" figure from Stats for nerds, e.g. "18.33s".
        sec = parseFloat(document.getElementById('movie_player')?.getStatsForNerds?.(0)?.live_latency_secs);
      }
    } catch {}
    return Number.isFinite(sec) && sec > 0 && sec < 86400 ? Number(sec.toFixed(1)) : null;
  }

  // --- Click on the delay badge: start the stream again at live, without reloading the page or the chat ---
  function jumpToLive(v) {
    const end = v?.buffered?.length ? v.buffered.end(v.buffered.length - 1) : 0;
    if (end - v?.currentTime > 1.5) v.currentTime = end - 1;
    v?.play?.().catch(() => {});
  }

  function linkStillGood(url) {
    // Kick's stream link carries its own end time (about 10 minutes). After that a reload needs a new one.
    try {
      const part = new URL(url).searchParams.get('token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(part)).exp * 1000 > Date.now() + 30000;
    } catch {
      return false;
    }
  }

  // A new link for the same channel, from Kick itself. Anything unexpected = null.
  async function freshKickLink(oldUrl) {
    try {
      const slug = location.pathname.split('/')[1];
      const res = await fetch(`/api/v2/channels/${encodeURIComponent(slug)}/playback-url`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
      const link = new URL((await res.json()).data);
      const same = link.protocol === 'https:' && link.hostname.endsWith('.live-video.net') && link.pathname === new URL(oldUrl).pathname;
      return same ? link.href : null;
    } catch {
      return null;
    }
  }

  async function reloadPlayer() {
    const v = pickPrimaryVideo();
    disarmLatencyCatchup(v, true);
    try {
      if (isKick()) {
        const p = [...kickPlayers.values()].filter((q) => q.loadArgs).pop();
        if (!p) return jumpToLive(v);
        const before = p.loadArgs;
        if (!linkStillGood(before[0])) {
          const link = await freshKickLink(before[0]);
          if (p.loadArgs !== before) return; // switched channel meanwhile
          if (!link) return jumpToLive(v);
          p.loadArgs = [link, ...before.slice(1)];
        }
        const { manual } = p;
        resetKickStream(p);
        Object.assign(p, { manual, qualities: [], latencyAt: 0 });
        kickRewound = false;
        p.send('load', p.loadArgs);
        p.send('playIntent', []);
        p.send('play', []);
      } else if (isTwitch()) {
        realLatency(v); // finds the player
        const path = twitchPlayer?.getPath?.();
        if (!path || typeof twitchPlayer.load !== 'function') return jumpToLive(v);
        twitchPlayer.load(path);
        twitchPlayer.play?.();
        twitchLockCooldownUntil = 0;
      } else if (isYouTube()) {
        const player = document.getElementById('movie_player');
        if (typeof player?.seekToLiveHead === 'function') player.seekToLiveHead();
        else jumpToLive(v);
        player?.playVideo?.();
      }
    } catch {
      jumpToLive(v);
    }
  }

  // The player reports its delay only now and then. In between: every second that passed without a second of video adds one.
  function delayNow(v, sec) {
    const p = isKick() ? [...kickPlayers.values()].filter((q) => q.latencyAt).sort((a, b) => b.latencyAt - a.latencyAt)[0] : null;
    if (!p || sec === null) return sec;
    if (stay.seen?.at !== p.latencyAt || stay.seen.video !== v) {
      stay.seen = { at: p.latencyAt, video: v, sec, wall: performance.now(), time: v.currentTime };
    }
    return Math.max(0, stay.seen.sec + (performance.now() - stay.seen.wall) / 1000 - (v.currentTime - stay.seen.time));
  }

  function setCatchupRate(v, rate, sec) {
    const starting = !latencyCatchupActive;
    latencyCatchupActive = true;
    catchupRate = rate;
    if (Math.abs(v.playbackRate - rate) > 0.005) writePlaybackRate(v, rate);
    if (starting) notifyCatchupState(true, rate, sec);
  }

  function stayLive(v, ahead) {
    const now = Date.now();
    const sec = realLatency(v);
    if (stay.video !== v) Object.assign(stay, { video: v, starved: 0, holdUntil: now + 3000, goal: GOAL_START, calmSince: now, seen: null, loaded: [], best: Infinity });
    if (sec === null || v.seeking || now < stay.holdUntil) {
      stay.loaded = [];
      disarmLatencyCatchup(v, true);
      return;
    }
    const delay = delayNow(v, sec);
    stay.loaded = [...stay.loaded.filter((x) => now - x.at < 3000), { at: now, ahead }];
    const low = Math.min(...stay.loaded.map((x) => x.ahead));

    // Far behind with too little loaded to skip or speed through: start the stream again at live.
    const tooFar = delay > STAY_SKIP_SEC && ahead <= 6;
    stay.best = Math.min(stay.best, delay); // never been close = a stream that is always this late, reloading won't help
    if (stay.best >= STAY_RELOAD_SEC || (!tooFar && (delay < STAY_RELOAD_SEC || low > 1.5))) stay.starved = 0;
    else if (!stay.starved) stay.starved = now;
    else if (now - stay.starved > (tooFar ? 6000 : 12000) && now - stay.lastReload > 180000) {
      stay.starved = 0;
      stay.lastReload = now;
      stay.best = Infinity;
      stay.holdUntil = now + 8000;
      disarmLatencyCatchup(v, true);
      reloadPlayer();
      return;
    }
    if (delay > STAY_SKIP_SEC && ahead > 6 && now - stay.lastSkip > (ahead > 9 ? 8000 : 60000)) {
      stay.holdUntil = now + 2000;
      stay.lastSkip = now;
      disarmLatencyCatchup(v, true);
      try { v.currentTime += Math.min(delay - STAY_TARGET_SEC - 1, ahead - 2.5); } catch {}
      return;
    }
    if (isTwitch()) return; // Twitch speeds up by itself (1.03x) and overrides any other speed

    // Playing well for a minute: try a little closer to live.
    if (now - stay.calmSince > 60000) {
      stay.calmSince = now - 45000;
      stay.goal = Math.max(GOAL_MIN, stay.goal - 0.1);
    }
    // Almost nothing loaded: a touch slower avoids a freeze, and a freeze would cost far more delay.
    if (ahead < 0.4 || (latencyCatchupActive && catchupRate < 1 && ahead < 0.8)) {
      setCatchupRate(v, 0.95, sec);
      return;
    }
    const over = delay - stay.goal;
    if (over <= 0.1 || (!latencyCatchupActive && over < 0.8)) {
      disarmLatencyCatchup(v, true);
      return;
    }
    const want = Math.min(0.2, over * 0.06, (low - 1) * 0.15);
    if (want < (latencyCatchupActive ? 0.01 : 0.03)) {
      disarmLatencyCatchup(v, true);
      return;
    }
    const from = latencyCatchupActive ? Math.max(1, catchupRate) : 1;
    const rate = Math.round(Math.min(1 + want, from + 0.04) * 100) / 100; // eases up, but backs off at once
    // Leave tiny differences alone, so the speed glides instead of twitching.
    setCatchupRate(v, latencyCatchupActive && Math.abs(rate - catchupRate) < 0.02 ? catchupRate : rate, sec);
  }

  function runLiveLatencyCatchup() {
    const v = pickPrimaryVideo();
    if (!catchupOn() || !state.liveLatencyCatchup || hasCustomSpeed()) {
      if (latencyCatchupActive) {
        disarmLatencyCatchup(v, true);
      }
      return;
    }

    if (!v || v.paused || v.ended || v.readyState < 3) {
      return;
    }

    const info = inspectLiveStream(v);
    lastVideoIsLive = info.isLive;
    lastLiveLagSec = info.liveLagSec;

    if (!info.isLive || info.dvrRewound) {
      if (latencyCatchupActive) {
        disarmLatencyCatchup(v, true);
      }
      return;
    }

    if (isKick() || isTwitch()) {
      stayLive(v, info.bufferedAhead);
      return;
    }

    if (!latencyCatchupActive && info.liveLagSec > LIVE_DRIFT_START_SEC) {
      latencyCatchupActive = true;
      catchupRate = LIVE_CATCHUP_RATE;
      writePlaybackRate(v, catchupRate);
      notifyCatchupState(true, catchupRate, info.liveLagSec);
    } else if (latencyCatchupActive) {
      if (info.liveLagSec <= LIVE_DRIFT_STOP_SEC) {
        disarmLatencyCatchup(v, true);
      } else if (Math.abs((v.playbackRate || 1.0) - catchupRate) > 0.005) {
        writePlaybackRate(v, catchupRate);
      }
    }
  }

  // --- 3. Video Speed Controller: SpeedArbiter Fight-Back Guard ---
  function applyPlaybackSpeed(speed, force = false) {
    const v = pickPrimaryVideo();
    const clamped = clampSpeed(speed);
    if (!v) return;
    // Every video on the page gets it, except silent looping clips.
    for (const other of document.querySelectorAll('video')) {
      if (other !== v && other.loop && other.muted && !other.controls) continue;
      if ((force && other === v) || Math.abs((other.playbackRate || 1.0) - clamped) > 0.005) writePlaybackRate(other, clamped);
    }
  }

  function canFightBackNow() {
    const now = Date.now();
    if (now - fightBackWindowStart > 1000) {
      fightBackWindowStart = now;
      fightBackCountInWindow = 0;
    }
    if (fightBackCountInWindow >= 12) return false;
    fightBackCountInWindow++;
    arbiterFightBacks++;
    return true;
  }

  function handleRateChange(event) {
    if (!on()) return;
    const video = event?.target;
    if (!video || video.tagName !== 'VIDEO') return;

    const now = Date.now();
    const actualRate = Number((video.playbackRate || 1.0).toFixed(2));

    // Ignore our own writes.
    if (now - lastExtensionWriteAt < 140 && Math.abs(actualRate - lastExtensionWriteRate) < 0.01) {
      return;
    }

    // If user just clicked a native player speed menu item, respect their deliberate choice.
    const recentNativeMenuClick = now - lastUserControlClickAt < 750;
    if (recentNativeMenuClick) {
      if (latencyCatchupActive) {
        latencyCatchupActive = false;
        notifyCatchupState(false, actualRate, lastLiveLagSec);
      }
      desiredSpeed = actualRate;
      state.playbackSpeed = actualRate;
      hasLocalSpeedOverride = true;
      try {
        window.postMessage({ type: 'ULTRON_PROJ_SPEED_SYNC', speed: actualRate }, '*');
      } catch {}
      return;
    }

    // SpeedArbiter fight-back: if the player reset playbackRate (e.g., ad break or quality switch)
    // while a custom speed is set, re-apply it.
    if (hasCustomSpeed() && Math.abs(actualRate - desiredSpeed) > 0.01) {
      if (canFightBackNow()) {
        const targetSpeed = desiredSpeed;
        setTimeout(() => {
          if (on() && hasCustomSpeed() && Math.abs((video.playbackRate || 1.0) - targetSpeed) > 0.01) {
            writePlaybackRate(video, targetSpeed);
          }
        }, 25);
      }
      return;
    }

    // Keep live catch-up rate stable if the player resets it mid-catch-up.
    if (latencyCatchupActive && !hasCustomSpeed() && Math.abs(actualRate - catchupRate) > 0.01) {
      if (canFightBackNow()) {
        setTimeout(() => {
          if (catchupOn() && latencyCatchupActive && !hasCustomSpeed()) {
            writePlaybackRate(video, catchupRate);
          }
        }, 25);
      }
    }
  }

  function enforceSpeedArbiter() {
    if (!on()) return;
    if (hasCustomSpeed()) {
      applyPlaybackSpeed(desiredSpeed, false);
    }
  }

  function buildTelemetry() {
    const v = pickPrimaryVideo();
    if (!v) {
      return {
        hasVideo: false,
        width: 0,
        height: 0,
        droppedFrames: 0,
        totalFrames: 0,
        bufferAheadSec: 0,
        playbackRate: hasCustomSpeed() ? desiredSpeed : 1.0,
        desiredSpeed,
        paused: true,
        currentTime: 0,
        duration: 0,
        ytQuality: '',
        isLive: false,
        liveLagSec: 0,
        latencyCatchupActive: false,
        arbiterFightBacks
      };
    }

    let droppedFrames = 0;
    let totalFrames = 0;
    if (typeof v.getVideoPlaybackQuality === 'function') {
      try {
        const q = v.getVideoPlaybackQuality();
        droppedFrames = q?.droppedVideoFrames || 0;
        totalFrames = q?.totalVideoFrames || 0;
      } catch {}
    }

    let ytQuality = '';
    const player = document.getElementById('movie_player');
    if (player && typeof player.getPlaybackQuality === 'function') {
      try {
        ytQuality = player.getPlaybackQuality() || '';
      } catch {}
    }

    const liveInfo = inspectLiveStream(v);
    lastVideoIsLive = liveInfo.isLive;
    lastLiveLagSec = liveInfo.liveLagSec;

    return {
      hasVideo: true,
      width: v.videoWidth || 0,
      height: v.videoHeight || 0,
      droppedFrames,
      totalFrames,
      bufferAheadSec: Number(liveInfo.bufferedAhead.toFixed(1)),
      playbackRate: Number((v.playbackRate || 1.0).toFixed(2)),
      desiredSpeed,
      paused: Boolean(v.paused),
      currentTime: Number((v.currentTime || 0).toFixed(1)),
      duration: Number.isFinite(v.duration) ? Number(v.duration.toFixed(1)) : 0,
      ytQuality,
      isLive: liveInfo.isLive,
      liveLagSec: Number(liveInfo.liveLagSec.toFixed(1)),
      latencySec: realLatency(v),
      latencyCatchupActive,
      arbiterFightBacks
    };
  }

  let lastPassAt = 0;
  function runMaintenancePass() {
    if (!catchupOn() && latencyCatchupActive) {
      disarmLatencyCatchup(null, true);
    }
    if (!on()) return;
    applyPreloadHints(); // self-gated: Monitor 3 only
    if (performance.now() - lastPassAt > 1500) {
      lastPassAt = performance.now();
      checkOverload();
    }
    // Quality-lock code (incl. React-fiber walks / localStorage writes) only on the three supported hosts.
    if (isQualityHost()) {
      lockYouTubeQuality();
      lockTwitchQuality();
      lockKickQuality();
    }
    enforceSpeedArbiter();
    runLiveLatencyCatchup();
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || typeof event.data.type !== 'string') return;
    const msg = event.data;

    if (msg.type === 'ULTRON_PROJ_CONFIG') {
      const payload = msg.payload || {};
      const prevActive = state.active;
      const qualityChanged = payload.maxQualityTarget && payload.maxQualityTarget !== state.maxQualityTarget;
      state = { ...state, ...payload };

      if (qualityChanged) {
        ytLockCooldownUntil = 0;
        twitchLockCooldownUntil = 0;
      }

      if (typeof payload.forceSpeed === 'number') {
        desiredSpeed = clampSpeed(payload.forceSpeed);
        hasLocalSpeedOverride = true;
        if (hasCustomSpeed()) disarmLatencyCatchup(null, false);
        if (on()) applyPlaybackSpeed(desiredSpeed, true);
      } else if (state.rememberSpeed && !hasLocalSpeedOverride && typeof payload.playbackSpeed === 'number') {
        desiredSpeed = clampSpeed(payload.playbackSpeed);
        if (hasCustomSpeed()) disarmLatencyCatchup(null, false);
      }

      if (prevActive && !catchupOn()) {
        disarmLatencyCatchup(null, true);
      }
      runMaintenancePass();
    } else if (msg.type === 'ULTRON_PROJ_SET_SPEED') {
      const clamped = clampSpeed(msg.speed);
      state.playbackSpeed = clamped;
      desiredSpeed = clamped;
      hasLocalSpeedOverride = true;
      if (latencyCatchupActive) {
        latencyCatchupActive = false;
        notifyCatchupState(false, clamped, lastLiveLagSec);
      }
      if (!hasCustomSpeed()) { // picked 1.00 by hand: leave it there for a minute before catching up again
        disarmLatencyCatchup(null, true);
        stay.holdUntil = Date.now() + 60000;
      }
      applyPlaybackSpeed(clamped, true);
    } else if (msg.type === 'ULTRON_PROJ_SEEK') {
      const v = pickPrimaryVideo();
      const delta = Number(msg.delta);
      if (/(^|\.)netflix\.com$/.test(location.hostname)) {
        // Netflix stops with an error when the video itself is moved, so ask its own player.
        try {
          const api = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
          const ids = api.getAllPlayerSessionIds();
          const player = api.getVideoPlayerBySessionId(ids.find((id) => String(id).startsWith('watch')) || ids[0]);
          if (Number.isFinite(delta)) player.seek(Math.max(0, player.getCurrentTime() + delta * 1000));
        } catch {}
      } else if (v && Number.isFinite(delta)) {
        try {
          const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
          const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
          v.currentTime = Math.max(0, Math.min(dur, cur + delta));
        } catch {}
      }
    } else if (msg.type === 'ULTRON_PROJ_RELOAD') {
      reloadPlayer();
    } else if (msg.type === 'ULTRON_PROJ_TELEMETRY_REQ') {
      window.postMessage({
        type: 'ULTRON_PROJ_TELEMETRY_RES',
        requestId: msg.requestId,
        telemetry: buildTelemetry()
      }, '*');
    }
  });

  // Track trusted user clicks inside native player speed menus so SpeedArbiter respects intentional native changes.
  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted) return;
    const el = e.target;
    if (
      el &&
      typeof el.closest === 'function' &&
      el.closest('.ytp-panel-menu, .ytp-menuitem, [data-a-target*="playback-rate"], [role="menuitemradio"], [role="menuitem"]')
    ) {
      lastUserControlClickAt = Date.now();
    }
  }, true);

  // SpeedArbiter + media lifecycle hooks
  document.addEventListener('ratechange', handleRateChange, true);
  window.addEventListener('yt-navigate-finish', () => setTimeout(runMaintenancePass, 350), true);
  window.addEventListener('yt-page-data-updated', () => setTimeout(runMaintenancePass, 350), true);
  document.addEventListener('loadedmetadata', () => setTimeout(() => {
    enforceSpeedArbiter();
    runMaintenancePass();
  }, 150), true);
  document.addEventListener('playing', () => setTimeout(() => {
    enforceSpeedArbiter();
    runMaintenancePass();
  }, 150), true);
  document.addEventListener('canplay', () => setTimeout(enforceSpeedArbiter, 120), true);

  let latencySent = null;
  setInterval(() => {
    if (document.visibilityState !== 'visible' || !isQualityHost()) return;
    const v = on() ? pickPrimaryVideo() : null;
    const sec = v && !v.paused ? realLatency(v) : null;
    if (sec === null && latencySent === null) return;
    latencySent = sec;
    window.postMessage({ type: 'ULTRON_PROJ_LATENCY', sec }, '*');
  }, 1000);

  // Fast cadence (600ms) for smooth live-latency catch-up snap-back at ~1.2s
  setInterval(() => {
    if (document.visibilityState === 'visible' && catchupOn()) {
      runLiveLatencyCatchup();
    }
  }, 600);

  // Periodic maintenance pass (2000ms) for preload, quality lock, and SpeedArbiter safety net
  setInterval(() => {
    if (document.visibilityState === 'visible' && on()) {
      runMaintenancePass();
    }
  }, 2000);
})();
