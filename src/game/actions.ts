import type { GameSettings, Item } from '../types/game';
import type { TapSignal } from './tapGuard';
import type { DigFind } from './state';

/** Every sound effect: an OGG of the same name in public/audio/sfx/. */
export const SOUND_IDS = [
  'tap_hit',
  'crit_hit',
  'enemy_death',
  'boss_defeat',
  'boss_warn',
  'loot',
  'fanfare',
  'levelup',
  'click',
  'confirm',
  'claim',
  'goal',
  'eclipse',
  'fail',
  'whoosh',
] as const;
export type SoundId = (typeof SOUND_IDS)[number];

export type ToastTone = 'info' | 'loot' | 'rare' | 'warn';

/**
 * Side effects requested by the reducer. The store runs them after the state is committed,
 * so nothing with a side effect ever runs inside a React state updater.
 */
export type FxEvent =
  | { type: 'sound'; id: SoundId }
  | { type: 'haptic'; strength: 'light' | 'medium' | 'heavy' }
  | { type: 'hit'; amount: number; crit: boolean; auto: boolean; x?: number; y?: number }
  /** An enemy fell. The next one is already in place when this is delivered. */
  | { type: 'kill'; isBoss: boolean }
  /** A new enemy stepped in, after a kill, a challenge, a retreat or an Eclipse. */
  | { type: 'spawn'; isBoss: boolean }
  | { type: 'drop'; rarity: number }
  | { type: 'toast'; text: string; tone: ToastTone }
  | { type: 'tapLocked'; until: number; signal: TapSignal }
  | { type: 'eclipse'; crystals: number }
  /** Persist now instead of waiting for the autosave (Eclipse, world unlock, purchases). */
  | { type: 'save' };

export type Action =
  | { type: 'TICK'; dtMs: number }
  | { type: 'TAP'; x: number; y: number; touch: boolean }
  | { type: 'CHALLENGE_BOSS' }
  | { type: 'LEAVE_BOSS' }
  | { type: 'SET_FARM'; on: boolean }
  | { type: 'BUY_UPGRADE'; id: string; count: number | 'max' }
  | { type: 'EQUIP_ITEM'; itemId: number }
  | { type: 'UNEQUIP_ITEM'; slot: string }
  | { type: 'SALVAGE_ITEM'; itemId: number }
  | { type: 'SALVAGE_COMMONS' }
  | { type: 'FORGE_ITEM'; slot: string }
  | { type: 'TEMPER_ITEM'; itemId: number }
  | { type: 'MARK_ITEMS_SEEN' }
  | { type: 'MARK_RELICS_SEEN' }
  | { type: 'MARK_PETS_SEEN' }
  | { type: 'ABSORB_CARD'; cardId: number }
  | { type: 'SET_ACTIVE_PET'; id: string }
  | { type: 'SET_ACTIVE_RELIC'; id: string | null }
  | { type: 'BUY_SKILL'; id: string }
  | { type: 'PERFORM_ECLIPSE' }
  | { type: 'DIG_TILE'; index: number }
  | { type: 'DIG_DESCEND' }
  | { type: 'ARCADE_START'; gameId: string }
  | { type: 'ARCADE_FINISH'; runId: number; won: boolean; performance: number; score: number }
  | { type: 'ARCADE_QUIT'; runId: number }
  | { type: 'CLAIM_QUEST'; id: string }
  | { type: 'CLAIM_ALL_CLEAR' }
  | { type: 'AD_REWARD'; placementId: string }
  /** A purchase Google Play confirmed. `transactionId` makes the grant idempotent. */
  | { type: 'PURCHASE_GRANTED'; productId: string; transactionId?: string }
  | { type: 'BUY_COSMETIC'; id: string }
  | { type: 'SET_COSMETIC'; id: string }
  | { type: 'UPDATE_SETTINGS'; partial: Partial<GameSettings> }
  | { type: 'APPLY_OFFLINE'; secondsAway: number }
  | { type: 'DISMISS_OFFLINE' }
  | { type: 'CLOSE_WORLD_MODAL' }
  | { type: 'MARK_TUTORIAL_SEEN'; id: string }
  /** The guide shows or closes a tip (session-only; holds a boss fight while open). */
  | { type: 'SET_GUIDE_OPEN'; open: boolean }
  /** Settings → Guide → REPLAY TIPS: every tip and tab card can show again. */
  | { type: 'RESET_TUTORIALS' }
  /** The in-app review card was requested; starts the cooldown and counts toward the cap. */
  | { type: 'REVIEW_PROMPTED' };

export interface ActionResult {
  ok: boolean;
  /** Why an action was refused, for UI copy ("not_enough", "locked", "capped", ...). */
  reason?: string;
  /** Amount granted or bought (essence paid, upgrade levels bought, scraps gained, ...). */
  value?: number;
  item?: Item;
  find?: DigFind;
  runId?: number;
  newRecord?: boolean;
}

export const OK: ActionResult = { ok: true };
export const fail = (reason: string): ActionResult => ({ ok: false, reason });
