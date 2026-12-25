export interface SplashTimingConfig {
  readyAtMs: number;
  minVisibleMs: number;
  fadeOutMs: number;
  reducedReadyAtMs: number;
  reducedMinVisibleMs: number;
  reducedFadeOutMs: number;
}

export interface SplashSchedule {
  readyAtMs: number;
  minVisibleMs: number;
  fadeOutMs: number;
  totalMs: number;
}

export const SPLASH_TIMING: Readonly<SplashTimingConfig> = Object.freeze({
  readyAtMs: 1020,
  minVisibleMs: 1250,
  fadeOutMs: 280,
  reducedReadyAtMs: 80,
  reducedMinVisibleMs: 160,
  reducedFadeOutMs: 80,
});

export function computeSplashSchedule(
  prefersReducedMotion: boolean,
  timing: SplashTimingConfig = SPLASH_TIMING
): SplashSchedule {
  const readyAtMs = prefersReducedMotion ? timing.reducedReadyAtMs : timing.readyAtMs;
  const minVisibleMs = prefersReducedMotion ? timing.reducedMinVisibleMs : timing.minVisibleMs;
  const fadeOutMs = prefersReducedMotion ? timing.reducedFadeOutMs : timing.fadeOutMs;
  return {
    readyAtMs,
    minVisibleMs,
    fadeOutMs,
    totalMs: minVisibleMs + fadeOutMs,
  };
}

export function formatSplashBadge(version: string): string {
  const clean = version.trim().replace(/^v/i, '') || '0.0.0';
  return `v${clean} FREE`;
}

export interface BootSplashOptions {
  badgeText: string;
  readyText?: string;
  splashId?: string;
  styleId?: string;
  metaId?: string;
  statusId?: string;
  timing?: SplashTimingConfig;
}

export interface BootSplashHandle {
  dismiss: () => void;
  isDismissed: () => boolean;
}

const SKIP_KEYS = new Set(['Escape', ' ', 'Enter']);

function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function initBootSplash(options: BootSplashOptions): BootSplashHandle {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { dismiss: () => {}, isDismissed: () => true };
  }

  const splashId = options.splashId ?? 'app-boot-splash';
  const styleId = options.styleId ?? 'boot-splash-style';
  const metaId = options.metaId ?? 'boot-splash-meta';
  const statusId = options.statusId ?? 'boot-splash-status';
  const readyText = options.readyText ?? 'READY';

  const splashEl = document.getElementById(splashId);
  if (!splashEl) {
    return { dismiss: () => {}, isDismissed: () => true };
  }

  const metaEl = document.getElementById(metaId);
  if (metaEl) {
    metaEl.textContent = options.badgeText;
  }

  const statusEl = document.getElementById(statusId);
  const schedule = computeSplashSchedule(detectReducedMotion(), options.timing);

  let dismissed = false;
  let cleaned = false;
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let removeTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (readyTimer !== null) clearTimeout(readyTimer);
    if (holdTimer !== null) clearTimeout(holdTimer);
    if (removeTimer !== null) clearTimeout(removeTimer);
    splashEl.removeEventListener('click', handleClick);
    window.removeEventListener('keydown', handleKeyDown, true);
    splashEl.remove();
    const styleEl = document.getElementById(styleId);
    if (styleEl) styleEl.remove();
  };

  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (readyTimer !== null) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (statusEl) {
      statusEl.textContent = readyText;
    }
    splashEl.classList.add('is-exiting');
    splashEl.setAttribute('aria-hidden', 'true');
    removeTimer = setTimeout(cleanup, schedule.fadeOutMs);
  };

  const handleClick = () => {
    dismiss();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (dismissed) return;
    if (!SKIP_KEYS.has(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  };

  splashEl.addEventListener('click', handleClick);
  window.addEventListener('keydown', handleKeyDown, true);

  readyTimer = setTimeout(() => {
    readyTimer = null;
    if (!dismissed && statusEl) {
      statusEl.textContent = readyText;
    }
  }, schedule.readyAtMs);

  holdTimer = setTimeout(() => {
    holdTimer = null;
    dismiss();
  }, schedule.minVisibleMs);

  return {
    dismiss,
    isDismissed: () => dismissed,
  };
}
