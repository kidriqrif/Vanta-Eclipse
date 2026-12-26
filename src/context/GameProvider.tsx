import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import type { FxEvent } from '../game/actions';
import { BACKUP_KEY, SAVE_KEY, deserialize, keepDeviceShop, loadGame, localStorageAdapter, serialize, writeSave } from '../game/save';
import { createInitialState, type GameState } from '../game/state';
import { withFreshEnemy } from '../game/reducer';
import { selectHasRemovedAds } from '../game/selectors';
import { createGameStore, type GameStore } from '../game/store';
import { ControlsContext, StoreContext, type GameControls } from '../hooks/useGame';
import { runBackHandler } from '../hooks/useBackHandler';
import { audio } from '../services/audio';
import { impact } from '../services/haptics';
import { ads } from '../services/ads';
import { syncPurchases } from '../hooks/useMonetization';

const TICK_MS = 100;
const AUTOSAVE_MS = 5000;
const MIN_AWAY_FOR_OFFLINE_MS = 60_000;
const PURCHASE_SYNC_MIN_GAP_MS = 60_000;
/**
 * The id of the page that owns the save. On the web two tabs share one localStorage; the newest
 * claims the save and an older tab stops instead of overwriting newer progress with stale state.
 */
const OWNER_KEY = 'vanta_eclipse_owner';

/** An owner of Remove Ads never sees an ad, so the ad SDK is not even started for them. */
function startAds(store: GameStore) {
  if (!selectHasRemovedAds(store.getState())) void ads.init();
}

function newTabId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface Session {
  store: GameStore;
  tabId: string;
  /** The owner id this page expects in storage: its own, or whatever was there if its claim could not be written. */
  owner: string | null;
  /** A toast from the provider itself, shown like the reducer's. */
  warn: (text: string) => void;
}

function createSession(): Session {
  const now = Date.now();
  const loaded = loadGame(localStorageAdapter, now, Math.random);
  const base = createGameStore(loaded.state, { now: Date.now, rng: Math.random });
  const fxListeners = new Set<(fx: FxEvent) => void>();
  const store: GameStore = {
    ...base,
    onFx: (l) => {
      fxListeners.add(l);
      const off = base.onFx(l);
      return () => {
        fxListeners.delete(l);
        off();
      };
    },
  };
  // Offline earnings are granted at load, before the player can act.
  store.dispatch({ type: 'APPLY_OFFLINE', secondsAway: (now - loaded.state.savedAt) / 1000 });
  const tabId = newTabId();
  return {
    store,
    tabId,
    owner: localStorageAdapter.set(OWNER_KEY, tabId) ? tabId : localStorageAdapter.get(OWNER_KEY),
    warn: (text) => fxListeners.forEach((l) => l({ type: 'toast', text, tone: 'warn' })),
  };
}

/**
 * Owns the one game store and everything that drives it: the tick, autosave, app lifecycle
 * (background → save and silence; resume → offline earnings), the Android back button, and the
 * reducer's side effects (sound, haptics). Screens read state through the hooks in useGame.ts.
 */
export const GameProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const sessionRef = useRef<Session | null>(null);
  const session = (sessionRef.current ??= createSession());
  const { store } = session;
  const superseded = useRef(false);
  const [showSuperseded, setShowSuperseded] = useState(false);

  // Dev builds only: a handle for the end-to-end tests (e2e/) and for debugging in the console.
  if (import.meta.env.DEV) (window as unknown as { __vanta?: GameStore }).__vanta = store;

  const dirty = useRef(false);
  const saveFailed = useRef(false);
  const pausedAt = useRef<number | null>(null);

  /** Another tab or window claimed the save: stop ticking and saving here. */
  const supersede = useCallback(() => {
    superseded.current = true;
    pausedAt.current = Date.now();
    audio.suspend();
    setShowSuperseded(true);
  }, []);

  const controls = useMemo<GameControls>(() => {
    const saveNow = () => {
      if (superseded.current) return;
      if (localStorageAdapter.get(OWNER_KEY) !== session.owner) return supersede();
      // The claim at start-up could not be written, and no other tab has claimed since: claim now.
      if (session.owner !== session.tabId && localStorageAdapter.set(OWNER_KEY, session.tabId)) session.owner = session.tabId;
      const saved = session.owner === session.tabId && writeSave(localStorageAdapter, store.getState(), Date.now());
      dirty.current = !saved; // a failed save is tried again by the autosave
      if (saved) saveFailed.current = false;
      else if (!saveFailed.current && pausedAt.current === null && !store.getState().ui.activeRun) {
        // Told once per failure, and only when the player can see it: a minigame covers the toasts.
        saveFailed.current = true;
        session.warn('Could not save. Free up storage; the game keeps trying.');
      }
    };
    /** Swaps in an imported or new game, keeps this device's purchases, then asks Play for anything owned. */
    const replaceGame = (next: GameState) => {
      store.replace(keepDeviceShop(next, store.getState().shop));
      saveNow();
      void syncPurchases(store.dispatch).catch(() => undefined);
    };
    return {
      saveNow,
      exportSave: () => serialize(store.getState(), Date.now()),
      importSave: (raw) => {
        const parsed = deserialize(raw.trim(), Date.now(), Math.random);
        if (!parsed) return false;
        replaceGame(parsed.state);
        return true;
      },
      resetSave: () => {
        localStorageAdapter.remove(SAVE_KEY);
        localStorageAdapter.remove(BACKUP_KEY);
        replaceGame(withFreshEnemy(createInitialState(Date.now()), Math.random));
      },
    };
  }, [session, store, supersede]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === OWNER_KEY && e.newValue !== session.tabId) supersede();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [session, supersede]);

  // Side effects requested by the reducer.
  useEffect(() => {
    return store.onFx((fx: FxEvent) => {
      const s = store.getState().settings;
      if (fx.type === 'sound') audio.play(fx.id);
      else if (fx.type === 'haptic' && s.hapticsEnabled) impact(fx.strength);
      else if (fx.type === 'save') controls.saveNow();
    });
  }, [store, controls]);

  // Audio follows the settings.
  useEffect(() => {
    let last = store.getState().settings;
    audio.setVolumes(last);
    return store.subscribe(() => {
      const s = store.getState().settings;
      if (s !== last) {
        last = s;
        audio.setVolumes(s);
      }
    });
  }, [store]);

  // Mark the save dirty on any change; autosave writes at most every few seconds.
  useEffect(() => {
    const unsub = store.subscribe(() => {
      dirty.current = true;
    });
    const id = setInterval(() => {
      if (dirty.current) controls.saveNow();
    }, AUTOSAVE_MS);
    return () => {
      unsub();
      clearInterval(id);
    };
  }, [store, controls]);

  // The game clock. dt is measured, not assumed; a long stall is capped by the reducer and
  // the rest is paid as offline time on resume.
  useEffect(() => {
    let last = performance.now();
    const id = setInterval(() => {
      const t = performance.now();
      const dt = t - last;
      last = t;
      if (pausedAt.current === null) store.dispatch({ type: 'TICK', dtMs: dt });
    }, TICK_MS);
    return () => clearInterval(id);
  }, [store]);

  // Background / foreground.
  useEffect(() => {
    let lastPurchaseSync = Date.now(); // the start-up effect below syncs at launch
    const onPause = () => {
      if (pausedAt.current !== null) return;
      pausedAt.current = Date.now();
      controls.saveNow();
      audio.suspend();
    };
    const onResume = () => {
      if (superseded.current) return;
      const since = pausedAt.current;
      pausedAt.current = null;
      audio.resume();
      if (since !== null && Date.now() - since >= MIN_AWAY_FOR_OFFLINE_MS) {
        store.dispatch({ type: 'APPLY_OFFLINE', secondsAway: (Date.now() - since) / 1000 });
      }
      // Retry anything that failed at launch (offline, Play unreachable), and pick up a purchase
      // whose payment cleared while the app sat in the background (Google's queryPurchases-on-resume).
      startAds(store);
      if (Date.now() - lastPurchaseSync >= PURCHASE_SYNC_MIN_GAP_MS) {
        lastPurchaseSync = Date.now();
        void syncPurchases(store.dispatch).catch((err) => console.warn('Purchase sync on resume failed', err));
      }
    };
    const onVisibility = () => (document.hidden ? onPause() : onResume());
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPause);

    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    if (Capacitor.isNativePlatform()) {
      handles.push(CapApp.addListener('pause', onPause));
      handles.push(CapApp.addListener('resume', onResume));
      handles.push(
        CapApp.addListener('backButton', () => {
          if (!runBackHandler()) CapApp.minimizeApp().catch(() => undefined);
        }),
      );
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPause);
      for (const h of handles) h.then((x) => x.remove()).catch(() => undefined);
    };
  }, [store, controls]);

  // On the web, Escape does what Android back does: closes the top dialog, leaves a minigame, goes home.
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const onKey = (e: KeyboardEvent) => {
      // A held key repeats; only the press counts, or one hold would unwind every screen.
      if (e.key === 'Escape' && !e.repeat && !e.defaultPrevented) runBackHandler();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Audio may only start after a gesture.
  useEffect(() => {
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  // Ads (consent first) and the store's entitlements.
  useEffect(() => {
    startAds(store);
    // Picks up purchases that cleared while the app was closed, and re-grants entitlements
    // after a reinstall. Silent: the Settings button reports errors when the player asks.
    void syncPurchases(store.dispatch).catch((err) => console.warn('Purchase sync failed; it is retried on resume', err));
  }, [store]);

  return (
    <StoreContext.Provider value={store}>
      <ControlsContext.Provider value={controls}>
        {children}
        {showSuperseded && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Game open elsewhere"
            className="fixed inset-0 z-[200] bg-void/95 flex flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <p className="font-display font-bold text-sm text-gold">OPEN IN ANOTHER TAB</p>
            <p className="font-tech text-xs text-dim max-w-[260px]">
              Vanta Eclipse was opened in another tab or window, so this one has stopped to keep your progress safe.
            </p>
            <button type="button" className="hud-btn px-4 min-h-[44px] text-xs" onClick={() => window.location.reload()}>
              PLAY HERE INSTEAD
            </button>
          </div>
        )}
      </ControlsContext.Provider>
    </StoreContext.Provider>
  );
};
