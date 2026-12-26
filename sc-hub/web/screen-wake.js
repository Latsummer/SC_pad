const FALLBACK_SOURCES = [
  ['./assets/screen-wake.mp4', 'video/mp4'],
  ['./assets/screen-wake.webm', 'video/webm'],
];

let initialized = false;
let sentinel = null;
let wakeRequest = null;
let fallbackVideo = null;
let fallbackRequest = null;
let fallbackUnavailable = false;
let hasUserInteracted = false;

function setState(state) {
  document.documentElement.dataset.screenWake = state;
}

function supportsWakeLock() {
  return Boolean(
    navigator.wakeLock && typeof navigator.wakeLock.request === 'function',
  );
}

function requiresAudibleFallback() {
  const userAgent = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function releaseWakeLock() {
  const lock = sentinel;
  sentinel = null;
  if (!lock || lock.released) return;
  try {
    void Promise.resolve(lock.release()).catch(() => {});
  } catch {}
}

async function acquireWakeLock() {
  if (!supportsWakeLock() || sentinel || document.visibilityState !== 'visible') {
    return Boolean(sentinel);
  }
  if (wakeRequest) return wakeRequest;
  wakeRequest = (async () => {
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (document.visibilityState !== 'visible') {
        try {
          await lock.release();
        } catch {}
        return false;
      }
      sentinel = lock;
      if (fallbackVideo && !fallbackVideo.paused) fallbackVideo.pause();
      setState('active');
      lock.addEventListener('release', () => {
        if (sentinel !== lock) return;
        sentinel = null;
        if (document.visibilityState === 'visible') {
          void ensureAwake();
        } else {
          setState('hidden');
        }
      }, { once: true });
      return true;
    } catch {
      return false;
    } finally {
      wakeRequest = null;
    }
  })();
  return wakeRequest;
}

function getFallbackVideo() {
  if (fallbackVideo) return fallbackVideo;
  const video = document.createElement('video');
  // WebKit keeps the display awake for active media with an audio track.
  // Chromium accepts a muted video when it covers enough of the viewport.
  const audible = requiresAudibleFallback();
  video.muted = !audible;
  video.defaultMuted = !audible;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.tabIndex = -1;
  for (const attribute of [
    'playsinline',
    'webkit-playsinline',
    'disablepictureinpicture',
  ]) {
    video.setAttribute(attribute, '');
  }
  if (!audible) video.setAttribute('muted', '');
  video.setAttribute('aria-hidden', 'true');
  Object.assign(video.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    opacity: '0.01',
    pointerEvents: 'none',
    zIndex: '-1',
  });
  for (const [src, type] of FALLBACK_SOURCES) {
    const source = document.createElement('source');
    source.src = src;
    source.type = type;
    video.append(source);
  }
  video.addEventListener('playing', () => {
    if (!sentinel) setState('fallback');
  });
  video.addEventListener('error', () => {
    fallbackUnavailable = true;
    if (!sentinel) setState('inactive');
  });
  document.body.append(video);
  fallbackVideo = video;
  return video;
}

async function startFallback() {
  if (fallbackUnavailable || document.visibilityState !== 'visible' || sentinel) {
    return false;
  }
  if (requiresAudibleFallback() && !hasUserInteracted) {
    setState('awaiting-interaction');
    return false;
  }
  const video = getFallbackVideo();
  if (!video.paused && video.readyState >= 2) {
    setState('fallback');
    return true;
  }
  if (fallbackRequest) return fallbackRequest;
  fallbackRequest = (async () => {
    try {
      await video.play();
      return !video.paused;
    } catch {
      return false;
    } finally {
      fallbackRequest = null;
    }
  })();
  const playing = await fallbackRequest;
  if (!sentinel) {
    setState(playing ? 'fallback' : fallbackUnavailable ? 'inactive' : 'awaiting-interaction');
  }
  return playing;
}

function ensureAwake() {
  if (document.visibilityState !== 'visible') return Promise.resolve(false);
  if (supportsWakeLock()) {
    return acquireWakeLock().then((active) => (active ? true : startFallback()));
  }
  return startFallback();
}

function suspend() {
  releaseWakeLock();
  if (fallbackVideo && !fallbackVideo.paused) fallbackVideo.pause();
  setState('hidden');
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    void ensureAwake();
  } else {
    suspend();
  }
}

function handleInteraction() {
  if (document.visibilityState !== 'visible') return;
  hasUserInteracted = true;
  if (!sentinel) void ensureAwake();
}

function handlePageShow() {
  if (document.visibilityState === 'visible') void ensureAwake();
}

export function initializeScreenWake() {
  if (initialized) return;
  initialized = true;
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', handlePageShow);
  window.addEventListener('pointerdown', handleInteraction, { capture: true, passive: true });
  window.addEventListener('touchstart', handleInteraction, { capture: true, passive: true });
  window.addEventListener('click', handleInteraction, { capture: true, passive: true });
  window.addEventListener('keydown', handleInteraction, { capture: true });
  void ensureAwake();
}
