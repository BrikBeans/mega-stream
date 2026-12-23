// Shared defaults & tab/window coordination for Mega Stream — Cinema & HD Engine.

export const DEFAULT_SETTINGS = {
  activationMode: 'auto', // 'auto' (Monitor 3: y < 0) | 'force_on' | 'force_off'
  qualityLockEnabled: true,
  maxQualityTarget: 'hd2160', // 'hd2160' | 'hd1440' | 'hd1080'
  videoFilterMode: 'light', // 'off' | 'light' (CSS brightness/contrast/saturate) | 'full' (adds SVG sharpen + shadow-lift)
  liveLatencyCatchup: true, // catch up when far behind live
  aggressivePreload: true,
  enhancerEnabled: true,
  streamEnhancer: true, // desk monitors: sharper Kick/Twitch/YouTube picture (needs graphics acceleration)
  enhancerPreset: 'gray-alr', // 'gray-alr' | 'cinema-warm' | 'vivid' | 'crisp' | 'off' | 'custom'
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
  showSpeedPill: false,
  showOsd: true,
  hotkeys: { slower: 's', faster: 'd' },
  showLatency: true
};

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const current = await chrome.storage.local.get(null);
    const merged = { ...DEFAULT_SETTINGS, ...(current || {}) };
    await chrome.storage.local.set(merged);
  } catch {}
});

// Optional monitor3.json: the exact place of the big screen, for setups where it isn't above the others.
// { x, y, w, h (Windows virtual-desktop pixels), dpr }. Missing file => legacy "above the desk" rule.
let monitor3Rect = null;
let monitor3RectLoadedAt = 0;

async function loadMonitor3Rect() {
  const now = Date.now();
  if (now - monitor3RectLoadedAt < 5000) return monitor3Rect;
  monitor3RectLoadedAt = now;
  try {
    const res = await fetch(chrome.runtime.getURL('monitor3.json'), { cache: 'no-store' });
    if (!res.ok) throw new Error('no monitor3.json');
    const j = await res.json();
    const r = { x: Number(j.x), y: Number(j.y), w: Number(j.w), h: Number(j.h), dpr: Number(j.dpr) || 1 };
    monitor3Rect = [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0 ? r : null;
  } catch {
    monitor3Rect = null;
  }
  return monitor3Rect;
}

function pointInRect(px, py, x, y, w, h) {
  return px >= x && px < x + w && py >= y && py < y + h;
}

function resolveTargetWindow(message, sender) {
  const explicitWinId = typeof message?.windowId === 'number' ? message.windowId : null;
  const senderWinId = typeof sender?.tab?.windowId === 'number' ? sender.tab.windowId : null;
  const targetWinId = explicitWinId ?? senderWinId;
  if (typeof targetWinId === 'number' && targetWinId >= 0) {
    return chrome.windows.get(targetWinId, { populate: false })
      .catch(() => chrome.windows.getCurrent({ populate: false }));
  }
  return chrome.windows.getCurrent({ populate: false });
}

// Is Brave drawing with the graphics card? With acceleration off it uses WARP/SwiftShader on the CPU, and a
// picture filter there costs frames. Checked here because web pages can be shown a fake renderer name.
let gpuOk = null;
function hasGpu() {
  if (gpuOk !== null) return gpuOk;
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gpuOk = Boolean(name) && !/warp|swiftshader|basic render|software|llvmpipe/i.test(name);
  } catch {
    gpuOk = false;
  }
  return gpuOk;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return;

  if (message.type === 'ULTRON_HAS_GPU') {
    sendResponse({ ok: true, gpu: hasGpu() });
    return;
  }

  if (message.type === 'ULTRON_GET_WINDOW_GEOMETRY') {
    Promise.all([resolveTargetWindow(message, sender), loadMonitor3Rect()])
      .then(([win, rect]) => {
        const top = win?.top ?? 0;
        const left = win?.left ?? 0;
        const height = win?.height ?? 0;
        const width = win?.width ?? 0;
        // Monitor 3 sits above the desk screens (y < 0); use center-Y < -20 to ignore
        // the -8px top border offset of maximized windows on primary monitor (0,0).
        const centerY = top + height * 0.5;
        const centerX = left + width * 0.5;
        let isMonitor3;
        if (rect) {
          // Window bounds may be reported in physical px or DIP depending on Brave/DPI mode: accept either.
          isMonitor3 =
            pointInRect(centerX, centerY, rect.x, rect.y, rect.w, rect.h) ||
            (rect.dpr > 1 && pointInRect(centerX, centerY, rect.x / rect.dpr, rect.y / rect.dpr, rect.w / rect.dpr, rect.h / rect.dpr));
        } else {
          isMonitor3 = top < -24 || centerY < -20; // legacy: Monitor3Placement = "above"
        }
        sendResponse({
          ok: true,
          window: { top, left, width, height, state: win?.state || 'normal' },
          isMonitor3
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (message.type === 'ULTRON_UPDATE_BADGE') {
    const tabId = sender?.tab?.id;
    if (typeof tabId === 'number') {
      const active = Boolean(message.active);
      chrome.action.setBadgeText({ tabId, text: active ? 'M3' : '' }).catch(() => {});
      chrome.action.setBadgeBackgroundColor({ tabId, color: active ? '#0F7B5A' : '#5F6368' }).catch(() => {});
    }
    sendResponse({ ok: true });
  }
});
