const DEFAULT_SETTINGS = {
  activationMode: 'auto',
  qualityLockEnabled: true,
  maxQualityTarget: 'hd2160',
  videoFilterMode: 'light',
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
  hotkeys: { slower: 's', faster: 'd' },
  showLatency: true
};

const PRESETS = {
  'gray-alr':    { brightness: 1.04, contrast: 1.03, saturation: 1.06, shadowLift: 0.045, sharpness: 0.18 },
  'cinema-warm': { brightness: 1.03, contrast: 1.06, saturation: 1.08, shadowLift: 0.04,  sharpness: 0.22 },
  'vivid':       { brightness: 1.06, contrast: 1.12, saturation: 1.16, shadowLift: 0.02,  sharpness: 0.30 },
  'crisp':       { brightness: 1.01, contrast: 1.03, saturation: 1.02, shadowLift: 0.01,  sharpness: 0.15 },
  'off':         { brightness: 1.00, contrast: 1.00, saturation: 1.00, shadowLift: 0.00,  sharpness: 0.00 }
};

// Self-update: opening the popup loads a newer build if one is in the folder. Refresh open tabs afterwards.
fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })
  .then((r) => r.json())
  .then((m) => { if (m.version && m.version !== chrome.runtime.getManifest().version) chrome.runtime.reload(); })
  .catch(() => {});

// [action, label, suggested key]. Only the first two are on at first.
const HOTKEYS = [
  ['slower', 'Slower', 's'],
  ['faster', 'Faster', 'd'],
  ['normal', 'Normal speed / back', 'r'],
  ['fast', 'Jump to 1.8×', 'g'],
  ['back', 'Back 10 seconds', 'z'],
  ['forward', 'Forward 10 seconds', 'x'],
  ['badge', 'Show speed on screen', 'v'],
  ['windowed', 'Fill the window (big screen)', 'w'],
  ['fullscreen', 'Fullscreen (big screen)', 'shift+f'],
  ['dimmer', 'Dim the background (big screen)', 'shift+c'],
  ['picture', 'Picture filter (big screen)', 'shift+e']
];
let waitingFor = null; // the action whose new key is being picked

let currentSettings = { ...DEFAULT_SETTINGS };
let activeTabId = null;
let activeWindowId = null;
let activeTabRestricted = false;
let queryInFlight = false;

function $(id) {
  return document.getElementById(id);
}

async function saveSettings(patch) {
  currentSettings = { ...currentSettings, ...patch };
  try {
    await chrome.storage.local.set(patch);
  } catch {}
  renderControls();
}

function renderControls() {
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === currentSettings.activationMode);
  });

  $('btnBackdrop')?.classList.toggle('active', Boolean(currentSettings.cinemaBackdrop));
  if ($('maxQualityTarget')) $('maxQualityTarget').value = currentSettings.maxQualityTarget || 'hd2160';
  if ($('videoFilterMode')) $('videoFilterMode').value = currentSettings.videoFilterMode || 'light';
  if ($('qualityLockEnabled')) $('qualityLockEnabled').checked = Boolean(currentSettings.qualityLockEnabled);
  if ($('liveLatencyCatchup')) $('liveLatencyCatchup').checked = Boolean(currentSettings.liveLatencyCatchup);
  if ($('aggressivePreload')) $('aggressivePreload').checked = Boolean(currentSettings.aggressivePreload);
  if ($('autoHideCursor')) $('autoHideCursor').checked = Boolean(currentSettings.autoHideCursor);
  if ($('enhancerEnabled')) $('enhancerEnabled').checked = Boolean(currentSettings.enhancerEnabled);
  if ($('streamEnhancer')) $('streamEnhancer').checked = Boolean(currentSettings.streamEnhancer);
  if ($('showSpeedBox')) $('showSpeedBox').checked = Boolean(currentSettings.showSpeedBox);
  if ($('showLatency')) $('showLatency').checked = currentSettings.showLatency !== false;
  if ($('rememberSpeed')) $('rememberSpeed').checked = Boolean(currentSettings.rememberSpeed);

  document.querySelectorAll('#presetChips .chip-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === currentSettings.enhancerPreset);
  });

  const sliderKeys = ['contrast', 'brightness', 'saturation', 'shadowLift', 'sharpness'];
  for (const k of sliderKeys) {
    const raw = Number(currentSettings[k]);
    const val = Number.isFinite(raw) ? raw : DEFAULT_SETTINGS[k];
    const inputEl = $(k);
    const labelEl = $(`${k}Val`);
    if (inputEl) inputEl.value = String(val);
    if (labelEl) labelEl.textContent = k === 'shadowLift' ? val.toFixed(3) : val.toFixed(2);
  }

  const rawSpd = Number(currentSettings.playbackSpeed);
  const spd = Number.isFinite(rawSpd) ? rawSpd : 1.0;
  if ($('speedReset')) $('speedReset').textContent = `${spd.toFixed(2)}×`;
  if ($('metricSpeed')) $('metricSpeed').textContent = `${spd.toFixed(2)}×`;
  document.querySelectorAll('.speed-preset').forEach((btn) => {
    btn.classList.toggle('active', Math.abs(Number(btn.dataset.speed) - spd) < 0.02);
  });
}

const keyLabel = (id) => id.replace('shift+', 'Shift + ').replace(/.$/, (c) => c.toUpperCase());

function setHotkey(action, id) {
  const keys = { ...currentSettings.hotkeys };
  // One key does one thing: taking a key turns it off where it was.
  for (const a of Object.keys(keys)) if (a === action || keys[a] === id) delete keys[a];
  if (id) keys[action] = id;
  waitingFor = null;
  saveSettings({ hotkeys: keys });
  renderHotkeys();
}

function renderHotkeys() {
  const list = $('hotkeyList');
  if (!list) return;
  const keys = currentSettings.hotkeys || {};
  list.replaceChildren(...HOTKEYS.map(([action, label, suggested]) => {
    const row = document.createElement('div');
    row.className = 'key-row';
    row.dataset.action = action;
    const text = document.createElement('span');
    text.textContent = label;
    const button = (cls, txt, title, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = txt;
      b.title = title;
      b.addEventListener('click', onClick);
      return b;
    };
    const waiting = waitingFor === action;
    const pick = button(`chip-btn key-pick${waiting || keys[action] ? ' active' : ''}`,
      waiting ? 'Press a key…' : keys[action] ? keyLabel(keys[action]) : 'Off', 'Click, then press the key you want',
      () => { waitingFor = waiting ? null : action; renderHotkeys(); });
    const side = keys[action]
      ? button('key-side', 'Turn off', `Turn off this key`, () => setHotkey(action, null))
      : button('key-side', `Use ${keyLabel(suggested)}`, 'Suggested key', () => setHotkey(action, suggested));
    row.append(text, pick, side);
    return row;
  }));
}

function pickKey(e) {
  if (!waitingFor || e.repeat) return;
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  const letter = /^Key[A-Z]$/.test(e.code || '') ? e.code[3].toLowerCase() : e.key.toLowerCase();
  // Only plain characters: Space, Enter, arrows and Ctrl/Alt combos belong to the site or browser. Those cancel.
  if (e.ctrlKey || e.altKey || e.metaKey || letter.length !== 1 || letter === ' ') {
    waitingFor = null;
    renderHotkeys();
    return;
  }
  setHotkey(waitingFor, (e.shiftKey ? 'shift+' : '') + letter);
}

function updateStatusBanner(geom, tabStatus) {
  const pill = $('monitorPill');
  const isM3 = tabStatus?.isMonitor3 ?? geom?.isMonitor3 ?? false;
  const mode = currentSettings.activationMode || 'auto';

  if (pill) {
    if (mode === 'force_on') {
      pill.textContent = isM3 ? 'Always on' : 'Always on';
      pill.className = 'status-pill forced';
    } else if (mode === 'force_off') {
      pill.textContent = 'Off';
      pill.className = 'status-pill desk';
    } else if (isM3) {
      pill.textContent = 'Big screen';
      pill.className = 'status-pill m3';
    } else {
      pill.textContent = 'Normal screen';
      pill.className = 'status-pill desk';
    }
  }

  $('btnWindowedFs')?.classList.toggle('active', Boolean(tabStatus?.windowedFullscreen));

  const winTop = geom?.window?.top ?? tabStatus?.screenTop;
  const winLeft = geom?.window?.left;
  if ($('windowCoords') && typeof winTop === 'number') {
    $('windowCoords').textContent = typeof winLeft === 'number'
      ? `pos ${winLeft}, ${winTop}`
      : `y = ${winTop}`;
  }

  const statusEl = $('streamStatus');
  const t = tabStatus?.telemetry;
  if (t?.hasVideo) {
    if (statusEl) {
      statusEl.classList.toggle('live-catchup', Boolean(t.latencyCatchupActive));
      if (t.latencyCatchupActive) {
        statusEl.textContent = `LIVE • Catch-up ${(Number(t.playbackRate) || 1.06).toFixed(2)}×`;
      } else if (t.isLive) {
        statusEl.textContent = t.paused ? 'LIVE (Paused)' : typeof t.latencySec === 'number' ? `LIVE • ${t.latencySec.toFixed(1)}s behind` : 'LIVE';
      } else {
        statusEl.textContent = t.paused ? 'Paused' : 'Playing';
      }
    }
    const resLabel = t.width && t.height ? `${t.width}×${t.height}` : (t.ytQuality || '--');
    if ($('metricRes')) $('metricRes').textContent = resLabel;
    if ($('metricBuffer')) $('metricBuffer').textContent = `${t.bufferAheadSec ?? 0}s`;
    if ($('metricSpeed')) $('metricSpeed').textContent = `${(Number(t.playbackRate) || 1).toFixed(2)}×`;
    if ($('metricDropped')) $('metricDropped').textContent = String(t.droppedFrames ?? 0);
  } else {
    if (statusEl) {
      statusEl.classList.remove('live-catchup');
      statusEl.textContent = activeTabRestricted ? 'Browser page' : 'No active video';
    }
    if ($('metricRes')) $('metricRes').textContent = '--';
    if ($('metricBuffer')) $('metricBuffer').textContent = '--';
    if ($('metricDropped')) $('metricDropped').textContent = '0';
  }
}

async function queryTabAndWindow() {
  if (queryInFlight) return;
  queryInFlight = true;
  try {
    const geom = await chrome.runtime
      .sendMessage({ type: 'ULTRON_GET_WINDOW_GEOMETRY', windowId: activeWindowId })
      .catch(() => null);
    let tabStatus = null;
    if (typeof activeTabId === 'number' && !activeTabRestricted) {
      tabStatus = await chrome.tabs
        .sendMessage(activeTabId, { type: 'ULTRON_GET_STATUS' }, { frameId: 0 })
        .catch(() => chrome.tabs.sendMessage(activeTabId, { type: 'ULTRON_GET_STATUS' }).catch(() => null));
    }
    updateStatusBanner(geom, tabStatus);
  } finally {
    queryInFlight = false;
  }
}

async function setPlaybackSpeed(speed) {
  const num = Number(speed);
  const clamped = Number(Math.min(4.0, Math.max(0.25, Number.isFinite(num) ? num : 1.0)).toFixed(2));
  await saveSettings({ playbackSpeed: clamped });
  if (typeof activeTabId === 'number' && !activeTabRestricted) {
    chrome.tabs.sendMessage(activeTabId, { type: 'ULTRON_SET_SPEED', speed: clamped }).catch(() => {});
  }
}

async function init() {
  try {
    const stored = await chrome.storage.local.get(null);
    currentSettings = { ...DEFAULT_SETTINGS, ...(stored || {}) };
  } catch {
    currentSettings = { ...DEFAULT_SETTINGS };
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTabId = tab?.id ?? null;
    activeWindowId = tab?.windowId ?? null;
    activeTabRestricted = Boolean(tab?.url && /^(chrome|brave|edge|about|chrome-extension|devtools):/i.test(tab.url));
  } catch {
    activeTabId = null;
    activeWindowId = null;
  }

  renderControls();
  renderHotkeys();
  window.addEventListener('keydown', pickKey, true);
  $('keysSuggested')?.addEventListener('click', () => {
    waitingFor = null;
    saveSettings({ hotkeys: Object.fromEntries(HOTKEYS.map(([a, , k]) => [a, k])) });
    renderHotkeys();
  });
  $('keysSpeedOnly')?.addEventListener('click', () => {
    waitingFor = null;
    saveSettings({ hotkeys: { ...DEFAULT_SETTINGS.hotkeys } });
    renderHotkeys();
  });
  chrome.runtime.sendMessage({ type: 'ULTRON_HAS_GPU' })
    .then(async (r) => {
      if (r?.ok) {
        if (!r.gpu && $('gpuNote')) $('gpuNote').hidden = false;
        return;
      }
      // No answer = the browser kept an older background script after an update. Reload once per version to replace it.
      const { version } = chrome.runtime.getManifest();
      const { repairedFor } = await chrome.storage.local.get('repairedFor');
      if (repairedFor === version) return;
      await chrome.storage.local.set({ repairedFor: version });
      chrome.runtime.reload();
    })
    .catch(() => {});
  await queryTabAndWindow();

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await saveSettings({ activationMode: btn.dataset.mode });
      await queryTabAndWindow();
    });
  });

  $('btnFullscreen')?.addEventListener('click', () => {
    if (typeof activeTabId === 'number' && !activeTabRestricted) {
      chrome.tabs.sendMessage(activeTabId, { type: 'ULTRON_TOGGLE_FULLSCREEN' }).catch(() => {});
    }
  });

  $('btnWindowedFs')?.addEventListener('click', async () => {
    if (typeof activeTabId === 'number' && !activeTabRestricted) {
      await chrome.tabs.sendMessage(activeTabId, { type: 'ULTRON_TOGGLE_WINDOWED_FS' }).catch(() => {});
      await queryTabAndWindow();
    }
  });

  $('btnBackdrop')?.addEventListener('click', () => {
    saveSettings({ cinemaBackdrop: !currentSettings.cinemaBackdrop });
  });

  $('maxQualityTarget')?.addEventListener('change', (e) => {
    saveSettings({ maxQualityTarget: e.target.value });
  });

  $('videoFilterMode')?.addEventListener('change', (e) => {
    saveSettings({ videoFilterMode: e.target.value });
  });

  const checkboxKeys = [
    'qualityLockEnabled',
    'liveLatencyCatchup',
    'aggressivePreload',
    'autoHideCursor',
    'enhancerEnabled',
    'streamEnhancer',
    'showSpeedBox',
    'showLatency',
    'rememberSpeed'
  ];
  for (const key of checkboxKeys) {
    $(key)?.addEventListener('change', (e) => {
      saveSettings({ [key]: e.target.checked });
    });
  }

  document.querySelectorAll('#presetChips .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const presetName = btn.dataset.preset;
      const presetVals = PRESETS[presetName];
      if (!presetVals) return;
      saveSettings({
        enhancerEnabled: presetName !== 'off',
        enhancerPreset: presetName,
        ...presetVals
      });
    });
  });

  for (const k of ['contrast', 'brightness', 'saturation', 'shadowLift', 'sharpness']) {
    $(k)?.addEventListener('input', (e) => {
      saveSettings({
        enhancerEnabled: true,
        enhancerPreset: 'custom',
        [k]: Number(e.target.value)
      });
    });
  }

  $('speedDown')?.addEventListener('click', () => setPlaybackSpeed((Number(currentSettings.playbackSpeed) || 1) - 0.1));
  $('speedUp')?.addEventListener('click', () => setPlaybackSpeed((Number(currentSettings.playbackSpeed) || 1) + 0.1));
  $('speedReset')?.addEventListener('click', () => setPlaybackSpeed(1.0));

  document.querySelectorAll('.speed-preset').forEach((btn) => {
    btn.addEventListener('click', () => setPlaybackSpeed(Number(btn.dataset.speed)));
  });

  setInterval(queryTabAndWindow, 1500);
}

init();
