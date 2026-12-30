import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import {
  resolveFullscreenToggleAction,
  shouldIgnoreGlobalShortcut,
} from '../core/uiFormatters.ts';
import type { ViewportController } from '../renderer/ViewportController.ts';
import type { LayerVisibility, VisualPreset } from '../renderer/types.ts';

type VendorFullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  mozFullScreenEnabled?: boolean;
  msFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
  mozCancelFullScreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
};

type VendorFullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

function hasDomFullscreenElement(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as VendorFullscreenDocument;
  return Boolean(
    doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement,
  );
}

export function detectFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const byElement = hasDomFullscreenElement();
  const byDisplayMode =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: fullscreen)').matches;
  return byElement || byDisplayMode;
}

export interface UseFullscreenAndHotkeysArgs {
  mountedRef: MutableRefObject<boolean>;
  resizeCanvasesRef: MutableRefObject<(() => void) | null>;
  renderSceneFrameRef: MutableRefObject<(alpha: number, nowSec: number, forceRedraw?: boolean) => void>;
  lastRenderAlphaRef: MutableRefObject<number>;
  aboutOpenRef: MutableRefObject<boolean>;
  metaOpenRef: MutableRefObject<boolean>;
  onboardingVisibleRef?: MutableRefObject<boolean>;
  glassModeRef: MutableRefObject<boolean>;
  selectedCreatureIdRef: MutableRefObject<number | null>;
  visualPresetRef: MutableRefObject<VisualPreset>;
  followSelectedRef: MutableRefObject<boolean>;
  viewportRef: MutableRefObject<ViewportController | null>;
  setFollowSelected: (follow: boolean) => void;
  closeAboutModal: (restoreFocus?: boolean) => void;
  closeMetaPanel: (restoreFocus?: boolean) => void;
  handleDismissOnboarding?: () => void;
  handleToggleAbout: () => void;
  handleToggleGlass: () => void;
  selectCreatureById: (id: number | null) => void;
  handleTogglePause: () => void;
  handleStepOnce: () => void;
  handleReset: () => void;
  handleResetView: () => void;
  handleToggleMinimap: () => void;
  handleZoomStep: (factor: number) => void;
  pauseTourOnUserAction: (silent?: boolean) => void;
  handleToggleLayer: (key: keyof LayerVisibility) => void;
  handleVisualPresetChange: (next: VisualPreset) => void;
  handleToggleTour: () => void;
  handleNextTourShot: () => void;
  handleToggleSlowMo: () => void;
  handleStepSpeed: (delta: -1 | 1) => void;
  handleToggleAudioMute: () => void;
  showToast: (msg: string) => void;
}

export function useFullscreenAndHotkeys({
  mountedRef,
  resizeCanvasesRef,
  renderSceneFrameRef,
  lastRenderAlphaRef,
  aboutOpenRef,
  metaOpenRef,
  onboardingVisibleRef,
  glassModeRef,
  selectedCreatureIdRef,
  visualPresetRef,
  followSelectedRef,
  viewportRef,
  setFollowSelected,
  closeAboutModal,
  closeMetaPanel,
  handleDismissOnboarding,
  handleToggleAbout,
  handleToggleGlass,
  selectCreatureById,
  handleTogglePause,
  handleStepOnce,
  handleReset,
  handleResetView,
  handleToggleMinimap,
  handleZoomStep,
  pauseTourOnUserAction,
  handleToggleLayer,
  handleVisualPresetChange,
  handleToggleTour,
  handleNextTourShot,
  handleToggleSlowMo,
  handleStepSpeed,
  handleToggleAudioMute,
  showToast,
}: UseFullscreenAndHotkeysArgs) {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => detectFullscreenActive());
  const isFullscreenRef = useRef<boolean>(isFullscreen);
  isFullscreenRef.current = isFullscreen;
  const syncResizeRafRef = useRef<number | null>(null);

  const handleToggleFullscreen = useCallback(async () => {
    const doc = document as VendorFullscreenDocument;
    const rootEl = document.documentElement as VendorFullscreenElement;
    const action = resolveFullscreenToggleAction(
      hasDomFullscreenElement(),
      detectFullscreenActive(),
    );
    try {
      if (action === 'exit-dom') {
        if (doc.exitFullscreen) {
          await Promise.resolve(doc.exitFullscreen());
        } else if (doc.webkitExitFullscreen) {
          await Promise.resolve(doc.webkitExitFullscreen());
        } else if (doc.mozCancelFullScreen) {
          await Promise.resolve(doc.mozCancelFullScreen());
        } else if (doc.msExitFullscreen) {
          await Promise.resolve(doc.msExitFullscreen());
        }
        setIsFullscreen(detectFullscreenActive());
      } else if (action === 'browser-native-hint') {
        showToast('Browser fullscreen active: press F11 to exit.');
        return;
      } else if (
        doc.fullscreenEnabled === false &&
        doc.webkitFullscreenEnabled !== true &&
        doc.mozFullScreenEnabled !== true &&
        doc.msFullscreenEnabled !== true
      ) {
        showToast('Fullscreen is unavailable or blocked in this frame - press F11.');
        return;
      } else if (rootEl.requestFullscreen) {
        await Promise.resolve(rootEl.requestFullscreen());
        setIsFullscreen(detectFullscreenActive());
      } else if (rootEl.webkitRequestFullscreen) {
        await Promise.resolve(rootEl.webkitRequestFullscreen());
        setIsFullscreen(detectFullscreenActive());
      } else if (rootEl.mozRequestFullScreen) {
        await Promise.resolve(rootEl.mozRequestFullScreen());
        setIsFullscreen(detectFullscreenActive());
      } else if (rootEl.msRequestFullscreen) {
        await Promise.resolve(rootEl.msRequestFullscreen());
        setIsFullscreen(detectFullscreenActive());
      } else {
        showToast('Fullscreen API unavailable in this browser - press F11.');
      }
    } catch {
      setIsFullscreen(detectFullscreenActive());
      showToast('Fullscreen request blocked - press F11.');
    }
  }, [showToast]);

  const handleToggleFullscreenClick = useCallback(() => {
    void handleToggleFullscreen();
  }, [handleToggleFullscreen]);

  useEffect(() => {
    const syncFullscreenLayout = () => {
      setIsFullscreen(detectFullscreenActive());
      resizeCanvasesRef.current?.();
      renderSceneFrameRef.current(lastRenderAlphaRef.current, performance.now() / 1000, true);
      if (syncResizeRafRef.current !== null) {
        cancelAnimationFrame(syncResizeRafRef.current);
      }
      syncResizeRafRef.current = requestAnimationFrame(() => {
        syncResizeRafRef.current = null;
        if (!mountedRef.current) return;
        setIsFullscreen(detectFullscreenActive());
        resizeCanvasesRef.current?.();
        renderSceneFrameRef.current(lastRenderAlphaRef.current, performance.now() / 1000, true);
      });
    };

    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: fullscreen)')
        : null;
    document.addEventListener('fullscreenchange', syncFullscreenLayout);
    document.addEventListener('webkitfullscreenchange', syncFullscreenLayout);
    document.addEventListener('mozfullscreenchange', syncFullscreenLayout);
    document.addEventListener('MSFullscreenChange', syncFullscreenLayout);
    window.addEventListener('resize', syncFullscreenLayout);
    mql?.addEventListener?.('change', syncFullscreenLayout);
    return () => {
      if (syncResizeRafRef.current !== null) {
        cancelAnimationFrame(syncResizeRafRef.current);
        syncResizeRafRef.current = null;
      }
      document.removeEventListener('fullscreenchange', syncFullscreenLayout);
      document.removeEventListener('webkitfullscreenchange', syncFullscreenLayout);
      document.removeEventListener('mozfullscreenchange', syncFullscreenLayout);
      document.removeEventListener('MSFullscreenChange', syncFullscreenLayout);
      window.removeEventListener('resize', syncFullscreenLayout);
      mql?.removeEventListener?.('change', syncFullscreenLayout);
    };
  }, [lastRenderAlphaRef, mountedRef, renderSceneFrameRef, resizeCanvasesRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) {
        return;
      }
      const target = e.target as HTMLElement | null;

      if (e.key === 'F11') {
        if (!hasDomFullscreenElement() && detectFullscreenActive()) {
          return;
        }
        e.preventDefault();
        void handleToggleFullscreen();
        return;
      }

      if (e.key === 'Escape') {
        if (aboutOpenRef.current) {
          closeAboutModal(true);
          return;
        }
        if (metaOpenRef.current) {
          closeMetaPanel(true);
          return;
        }
        if (onboardingVisibleRef?.current && handleDismissOnboarding) {
          handleDismissOnboarding();
          return;
        }
        if (target && target.tagName === 'SELECT') {
          target.blur();
          return;
        }
        if (glassModeRef.current) {
          e.preventDefault();
          handleToggleGlass();
          return;
        }
        if (hasDomFullscreenElement()) {
          e.preventDefault();
          void handleToggleFullscreen();
          return;
        }
        if (selectedCreatureIdRef.current !== null) {
          selectCreatureById(null);
          return;
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (e.repeat && e.key !== '.') {
        return;
      }

      if (shouldIgnoreGlobalShortcut(target, e.key)) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        handleToggleAbout();
        return;
      }

      if (aboutOpenRef.current) {
        return;
      }

      if (e.code === 'Space') {
        if (
          target &&
          target.closest('button, a, [role="button"], summary, input[type="checkbox"], input[type="radio"]')
        ) {
          return;
        }
        e.preventDefault();
        handleTogglePause();
      } else if (e.key === '.') {
        e.preventDefault();
        handleStepOnce();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleReset();
      } else if (e.key === '0') {
        e.preventDefault();
        handleResetView();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleToggleMinimap();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomStep(1.25);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomStep(0.8);
      } else if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        pauseTourOnUserAction();
        followSelectedRef.current = false;
        setFollowSelected(false);
        const step = 80;
        const dx = e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0;
        const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
        viewportRef.current?.panBy(dx, dy);
      } else if (e.key === '1') {
        handleToggleLayer('nutrients');
      } else if (e.key === '2') {
        handleToggleLayer('pheromones');
      } else if (e.key === '3') {
        handleToggleLayer('hazard');
      } else if (e.key === '4') {
        handleToggleLayer('contours');
      } else if (e.key === '5') {
        handleToggleLayer('grid');
      } else if (e.key === '6') {
        handleToggleLayer('creatures');
      } else if (e.key === '7') {
        handleToggleLayer('sensorRays');
      } else if (e.key === '8') {
        handleToggleLayer('objects');
      } else if (e.key === '9') {
        handleToggleLayer('signals');
      } else if (e.key === 'h' || e.key === 'H') {
        handleToggleLayer('particles');
      } else if (e.key === 'k' || e.key === 'K') {
        handleToggleLayer('temperature');
      } else if (e.key === 't' || e.key === 'T') {
        handleToggleLayer('terrain');
      } else if (e.key === 'v' || e.key === 'V') {
        const order: VisualPreset[] = ['cinematic', 'scientific', 'turbo'];
        const nextIdx = (order.indexOf(visualPresetRef.current) + 1) % order.length;
        handleVisualPresetChange(order[nextIdx]);
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        handleToggleGlass();
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        handleToggleTour();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleNextTourShot();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        handleToggleSlowMo();
      } else if (e.key === '[') {
        e.preventDefault();
        handleStepSpeed(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        handleStepSpeed(1);
      } else if (e.key === 'u' || e.key === 'U') {
        e.preventDefault();
        handleToggleAudioMute();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void handleToggleFullscreen();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    aboutOpenRef,
    closeAboutModal,
    closeMetaPanel,
    followSelectedRef,
    glassModeRef,
    handleReset,
    handleResetView,
    handleStepOnce,
    handleToggleAbout,
    handleToggleFullscreen,
    handleToggleGlass,
    handleToggleLayer,
    handleToggleMinimap,
    handleTogglePause,
    handleToggleTour,
    handleNextTourShot,
    handleToggleSlowMo,
    handleStepSpeed,
    handleToggleAudioMute,
    handleVisualPresetChange,
    handleZoomStep,
    metaOpenRef,
    pauseTourOnUserAction,
    selectCreatureById,
    setFollowSelected,
    viewportRef,
    visualPresetRef,
  ]);

  return {
    isFullscreen,
    isFullscreenRef,
    handleToggleFullscreenClick,
  };
}
