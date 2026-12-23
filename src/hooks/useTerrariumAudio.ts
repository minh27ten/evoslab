import { useCallback, useEffect, useRef, useState } from 'react';
import { TerrariumAudioEngine } from '../audio/TerrariumAudioEngine.ts';
import {
  DEFAULT_AUDIO_SETTINGS,
  mergeAudioSettings,
  type AudioSettings,
  type AudioUnlockState,
  type UiAudioCueKind,
} from '../audio/types.ts';

const IGNORED_UNLOCK_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'Escape']);

export interface UseTerrariumAudioArgs {
  initialSettings?: Partial<AudioSettings>;
  showToast: (msg: string) => void;
}

export function useTerrariumAudio({
  initialSettings,
  showToast,
}: UseTerrariumAudioArgs) {
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() =>
    mergeAudioSettings(initialSettings),
  );
  const settingsRef = useRef<AudioSettings>(audioSettings);
  settingsRef.current = audioSettings;

  const [audioUnlockState, setAudioUnlockState] = useState<AudioUnlockState>('locked');
  const audioEngineRef = useRef<TerrariumAudioEngine | null>(null);
  const lastPushedSettingsRef = useRef<AudioSettings>(audioSettings);

  useEffect(() => {
    const engine = new TerrariumAudioEngine({
      initialSettings: settingsRef.current,
      onStateChange: (nextState) => {
        setAudioUnlockState(nextState);
      },
    });
    lastPushedSettingsRef.current = settingsRef.current;
    audioEngineRef.current = engine;
    setAudioUnlockState(engine.getUnlockState());

    if (typeof document !== 'undefined' && document.hidden) {
      engine.setPageHidden(true);
    }

    const onVisibilityChange = () => {
      engine.setPageHidden(document.hidden);
    };

    const tryAutoUnlock = (e: Event) => {
      if (settingsRef.current.muted || document.hidden) return;
      const state = engine.getUnlockState();
      if (state === 'running' || state === 'unavailable') return;
      const target = e.target;
      if (target instanceof Element && target.closest('[data-audio-mute-toggle="true"]')) {
        return;
      }
      if (e.type === 'keydown') {
        const ke = e as KeyboardEvent;
        if (IGNORED_UNLOCK_KEYS.has(ke.key) || ke.key === 'u' || ke.key === 'U') {
          return;
        }
      }
      engine.unlock(true);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pointerdown', tryAutoUnlock, true);
    window.addEventListener('keydown', tryAutoUnlock, true);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointerdown', tryAutoUnlock, true);
      window.removeEventListener('keydown', tryAutoUnlock, true);
      engine.dispose();
      audioEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const prev = lastPushedSettingsRef.current;
    if (
      prev.muted === audioSettings.muted &&
      prev.masterVolume === audioSettings.masterVolume &&
      prev.ambientVolume === audioSettings.ambientVolume &&
      prev.bioVolume === audioSettings.bioVolume &&
      prev.uiVolume === audioSettings.uiVolume
    ) {
      return;
    }
    lastPushedSettingsRef.current = audioSettings;
    audioEngineRef.current?.setSettings(audioSettings);
  }, [audioSettings]);

  const playUiCue = useCallback((kind: UiAudioCueKind, brushSubKind?: string) => {
    audioEngineRef.current?.playUiCue(kind, performance.now(), brushSubKind);
  }, []);

  const handleToggleAudioMute = useCallback(() => {
    const prev = settingsRef.current;
    const nextMuted = !prev.muted;
    const next: AudioSettings = { ...prev, muted: nextMuted };
    settingsRef.current = next;
    lastPushedSettingsRef.current = next;
    setAudioSettings(next);

    const engine = audioEngineRef.current;
    if (!engine) return;

    if (nextMuted) {
      engine.setSettings(next);
      showToast('Sound muted (U)');
    } else {
      engine.setSettings(next);
      const state = engine.getUnlockState();
      if ((state === 'locked' || state === 'suspended') && !document.hidden) {
        engine.unlock(false);
      }
      engine.playUiCue('toggle_on', performance.now(), undefined, 0.06);
      showToast('Sound enabled (U)');
    }
  }, [showToast]);

  const handleAudioSettingsChange = useCallback((patch: Partial<AudioSettings>) => {
    const prev = settingsRef.current;
    const next = mergeAudioSettings({ ...prev, ...patch });
    settingsRef.current = next;
    lastPushedSettingsRef.current = next;
    setAudioSettings(next);

    const engine = audioEngineRef.current;
    if (!engine) return;
    engine.setSettings(next);

    const anyVolPositive =
      next.masterVolume > 0 ||
      next.ambientVolume > 0 ||
      next.bioVolume > 0 ||
      next.uiVolume > 0;
    const state = engine.getUnlockState();
    if (
      !next.muted &&
      anyVolPositive &&
      (state === 'locked' || state === 'suspended') &&
      typeof document !== 'undefined' &&
      !document.hidden
    ) {
      engine.unlock(false);
    }
  }, []);

  const handleResetAudioSettings = useCallback(() => {
    const next: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };
    settingsRef.current = next;
    lastPushedSettingsRef.current = next;
    setAudioSettings(next);
    const engine = audioEngineRef.current;
    if (engine) {
      engine.setSettings(next);
      const state = engine.getUnlockState();
      if ((state === 'locked' || state === 'suspended') && typeof document !== 'undefined' && !document.hidden) {
        engine.unlock(false);
      }
      engine.playUiCue('click', performance.now());
    }
    showToast('Audio mixer reset to defaults.');
  }, [showToast]);

  return {
    audioEngineRef,
    audioSettings,
    audioUnlockState,
    playUiCue,
    handleToggleAudioMute,
    handleAudioSettingsChange,
    handleResetAudioSettings,
  };
}
