import { CARD_RARITIES, COSMETICS, PETS, PRODUCTS, QUESTS, RELICS, SKILLS, SLOTS, UPGRADES, WORLDS } from '../data/definitions';
import type { Card, CurrencyType, Item, ItemRarity, OwnedPet, OwnedRelic } from '../types/game';
import { withFreshEnemy } from './reducer';
import type { Rng } from './rng';
import {
  CARD_COLLECTION_CAP,
  PICK_CAP,
  WORLD_THREE_FIRST_LEVEL,
  WORLD_TWO_FIRST_LEVEL,
  DEFAULT_CURRENCIES,
  DEFAULT_SETTINGS,
  PROCESSED_TRANSACTIONS_KEPT,
  REVIEW_MAX_ASKS,
  SAVE_VERSION,
  TOKEN_CAP,
  createInitialState,
  freshDaily,
  freshUi,
  localDateKey,
  type DigFind,
  type CombatMode,
  type GameState,
  type ShopSlice,
} from './state';
import { DIG_TILES } from './dig';
import { PET_ABSORB_CAP, uncelebratedWorld } from './stats';

/** The key predates the versioned format; a `version` field inside tells the formats apart. */
export const SAVE_KEY = 'vanta_eclipse_save_v1';
/** The last save that loaded successfully, kept in case the main one is ever corrupted. */
export const BACKUP_KEY = 'vanta_eclipse_save_backup';
/** A one-time copy of an original v1 save, taken before it is first migrated. */
export const PREMIGRATION_KEY = 'vanta_eclipse_save_v1_premigration';
/** Tutorial flags lived under their own key before v2. */
export const LEGACY_TUTORIAL_KEY = 'vanta_eclipse_tutorials';

export interface SaveStorage {
  get(key: string): string | null;
  /** False when nothing was written (storage full or unavailable). */
  set(key: string, value: string): boolean;
  remove(key: string): void;
}

export const localStorageAdapter: SaveStorage = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  },
  remove: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      // ignore
    }
  },
};

type Loose = Record<string, unknown>;

const isObj = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, min = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : fallback;
const int = (v: unknown, fallback: number, min = 0): number => Math.floor(num(v, fallback, min));
const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const uniq = <T,>(xs: T[]) => Array.from(new Set(xs));

const DIG_FINDS = new Set(['stone', 'scraps', 'essence', 'picks', 'chest', 'stairs']);
const VALID_SLOTS = new Set(SLOTS.map((s) => s.id));
const VALID_SKILLS = new Map(SKILLS.map((s) => [s.id, s.maxLevel]));
const VALID_UPGRADES = new Map(UPGRADES.map((u) => [u.id, u.maxLevel]));
const VALID_PETS = new Set(PETS.map((p) => p.id));
const VALID_RELICS = new Set(RELICS.map((r) => r.id));
const VALID_COSMETICS = new Set(COSMETICS.map((c) => c.id));
const VALID_CARD_RARITIES = new Set(CARD_RARITIES.map((r) => r.id));
const NON_CONSUMABLES = new Set(PRODUCTS.filter((p) => !p.consumable).map((p) => p.id));
const LIFETIME_QUESTS = new Set(QUESTS.filter((q) => q.kind !== 'DAILY').map((q) => q.id));
const DAILY_QUESTS = new Set(QUESTS.filter((q) => q.kind === 'DAILY').map((q) => q.id));

/** Keeps the finite numbers above zero: quest counters, item affixes. */
function cleanPositive(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObj(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'number' && Number.isFinite(x) && x > 0) out[k] = x;
  return out;
}

function cleanLevels(v: unknown, valid: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(v)) return out;
  for (const [k, x] of Object.entries(v)) {
    const max = valid.get(k);
    if (max === undefined) continue;
    const lvl = int(x, 0);
    if (lvl > 0) out[k] = max > 0 ? Math.min(max, lvl) : lvl;
  }
  return out;
}

function cleanItem(v: unknown, nextId: () => number, forcedSlot?: string): Item | null {
  if (!isObj(v)) return null;
  const slot = forcedSlot ?? str(v.slot, '');
  if (!VALID_SLOTS.has(slot) || (forcedSlot && v.slot !== undefined && v.slot !== forcedSlot)) return null;
  const rarity = Math.min(4, int(v.rarity, 0)) as ItemRarity;
  return { id: nextId(), slot, rarity, itemLevel: int(v.itemLevel, 1, 1), affixes: cleanPositive(v.affixes), seen: v.seen !== false };
}

function cleanCard(v: unknown, nextId: () => number, now: number): Card | null {
  if (!isObj(v)) return null;
  const rarity = str(v.rarity, 'common');
  return {
    id: nextId(),
    bossId: str(v.bossId, 'unknown'),
    bossName: str(v.bossName, 'Unknown'),
    rarity: VALID_CARD_RARITIES.has(rarity) ? rarity : 'common',
    level: int(v.level, 1, 1),
    power: int(v.power, 1, 1),
    vigor: int(v.vigor, 1, 1),
    obtainedAt: num(v.obtainedAt, now),
  };
}

/**
 * Maps the original flat v1 save (written by the AI Studio build) onto the v2 shape. It is
 * deliberately conservative:
 *  - minigame records are dropped: v1 recorded losses and kept some of them backwards;
 *  - "purchases" of Remove Ads / Starter Pack are dropped: v1 granted them without payment.
 *    Their contents (crystals, tokens, the Ember Trail) stay with the player.
 */
function fromV1(v1: Loose, now: number, today: string): Loose {
  const purchased = strArr(v1.purchasedProducts);
  const sameDay = typeof v1.lastDailyDate === 'string' && v1.lastDailyDate >= today;
  return {
    version: SAVE_VERSION,
    currencies: v1.currencies,
    combat: { mode: 'NORMAL', level: v1.enemyLevel },
    peakRunLevel: v1.peakRunLevel,
    lifetimePeakLevel: v1.lifetimePeakLevel,
    eclipseCount: v1.eclipseCount,
    unlockedWorlds: v1.unlockedWorlds,
    upgrades: v1.upgradeLevels,
    equipped: v1.equipped,
    inventory: v1.inventory,
    cards: v1.cards,
    pets: v1.ownedPets,
    activePetId: v1.activePetId,
    relicsAwakened: v1.relicsAwakened,
    relics: v1.ownedRelics,
    activeRelicId: v1.activeRelicId,
    skills: v1.skillLevels,
    arcade: { tokens: v1.tokens, regenAnchor: v1.timestamp, records: {} },
    quests: {
      counters: v1.questCounters,
      claimed: v1.claimedQuests,
      daily: sameDay
        ? {
            date: v1.lastDailyDate,
            ids: v1.activeDailyIds,
            counters: v1.dailyQuestCounters,
            claimed: v1.dailyClaimedQuests,
            allClearClaimed: v1.dailyAllClearClaimed,
          }
        : undefined,
    },
    shop: {
      entitlements: [],
      ownedCosmetics: purchased.filter((p) => VALID_COSMETICS.has(p)),
      activeCosmeticId: v1.activeCosmeticId,
      adWatches: v1.adWatchCounts,
      processedTransactions: [],
    },
    settings: v1.settings,
    savedAt: num(v1.timestamp, now),
  };
}

/** Turns any parsed save (current or migrated) into a valid GameState. Never throws. */
export function sanitize(raw: Loose, now: number, rng: Rng, legacyTutorials?: Loose): GameState {
  const base = createInitialState(now);
  const today = localDateKey(now);
  let counter = 1;
  const nextId = () => counter++;

  const currencies = { ...DEFAULT_CURRENCIES };
  if (isObj(raw.currencies)) {
    for (const k of Object.keys(DEFAULT_CURRENCIES) as CurrencyType[]) currencies[k] = num(raw.currencies[k], 0);
  }

  const equipped: Record<string, Item> = {};
  if (isObj(raw.equipped)) {
    for (const [slot, v] of Object.entries(raw.equipped)) {
      const item = cleanItem(v, nextId, slot);
      if (item) equipped[slot] = item;
    }
  }
  const inventory = (Array.isArray(raw.inventory) ? raw.inventory : [])
    .map((v) => cleanItem(v, nextId))
    .filter((x): x is Item => !!x);
  const cards = (Array.isArray(raw.cards) ? raw.cards : [])
    .map((v) => cleanCard(v, nextId, now))
    .filter((x): x is Card => !!x)
    .slice(0, CARD_COLLECTION_CAP);

  const pets: Record<string, OwnedPet> = {};
  if (isObj(raw.pets)) {
    for (const [id, v] of Object.entries(raw.pets)) {
      if (!VALID_PETS.has(id) || !isObj(v)) continue;
      pets[id] = { xp: num(v.xp, 0), seen: v.seen !== false, absorbed: Math.min(PET_ABSORB_CAP, num(v.absorbed, 0)) };
    }
  }
  const relics: OwnedRelic[] = [];
  for (const r of Array.isArray(raw.relics) ? raw.relics : []) {
    const id = isObj(r) ? str(r.id, '') : '';
    if (VALID_RELICS.has(id) && !relics.some((x) => x.id === id)) relics.push({ id, seen: r.seen !== false });
  }

  const activePetId = typeof raw.activePetId === 'string' && pets[raw.activePetId] ? raw.activePetId : null;
  const activeRelicId = relics.find((r) => r.id === raw.activeRelicId)?.id ?? null;

  const combatRaw = isObj(raw.combat) ? raw.combat : {};
  let mode: CombatMode = combatRaw.mode === 'FARM_MODE' || combatRaw.mode === 'BOSS_FIGHT' ? combatRaw.mode : 'NORMAL';
  let level = int(combatRaw.level, 1, 1);
  const peakRunLevel = Math.max(level, int(raw.peakRunLevel, 1, 1));
  const lifetimePeakLevel = Math.max(peakRunLevel, int(raw.lifetimePeakLevel, 1, 1));

  const arcadeRaw = isObj(raw.arcade) ? raw.arcade : {};
  const records: Record<string, number> = {};
  if (isObj(arcadeRaw.records)) {
    for (const [k, v] of Object.entries(arcadeRaw.records)) if (typeof v === 'number' && Number.isFinite(v)) records[k] = v;
  }

  const questsRaw = isObj(raw.quests) ? raw.quests : {};
  const dailyRaw = isObj(questsRaw.daily) ? questsRaw.daily : null;
  // A saved day that is today, or "later" because the clock was set back, is kept as is: only a
  // forward date change starts a fresh set.
  const savedDate = dailyRaw && typeof dailyRaw.date === 'string' ? dailyRaw.date : '';
  const dailyIds = strArr(dailyRaw?.ids).filter((id) => DAILY_QUESTS.has(id));
  const daily =
    dailyRaw && savedDate >= today
      ? {
          date: savedDate,
          ids: dailyIds.length > 0 ? dailyIds : freshDaily(savedDate).ids,
          counters: cleanPositive(dailyRaw.counters),
          claimed: uniq(strArr(dailyRaw.claimed).filter((id) => DAILY_QUESTS.has(id))),
          allClearClaimed: dailyRaw.allClearClaimed === true,
        }
      : freshDaily(today);

  const reviewRaw = isObj(raw.review) ? raw.review : {};
  const shopRaw = isObj(raw.shop) ? raw.shop : {};
  const ownedCosmetics = uniq(['trail_void', ...strArr(shopRaw.ownedCosmetics).filter((c) => VALID_COSMETICS.has(c))]);
  const activeCosmeticId = str(shopRaw.activeCosmeticId, 'trail_void');
  const adWatches: GameState['shop']['adWatches'] = {};
  if (isObj(shopRaw.adWatches)) {
    for (const [k, v] of Object.entries(shopRaw.adWatches)) {
      if (isObj(v) && typeof v.date === 'string') adWatches[k] = { date: v.date, count: int(v.count, 0) };
    }
  }

  const settings = { ...DEFAULT_SETTINGS };
  if (isObj(raw.settings)) {
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof typeof DEFAULT_SETTINGS)[]) {
      const v = raw.settings[k];
      if (typeof v === typeof DEFAULT_SETTINGS[k]) (settings as Record<string, unknown>)[k] = typeof v === 'number' ? Math.min(1, Math.max(0, v)) : v;
    }
  }

  const tutorialsSeen: Record<string, boolean> = {};
  for (const src of [legacyTutorials, raw.tutorialsSeen]) {
    if (isObj(src)) for (const [k, v] of Object.entries(src)) if (v === true) tutorialsSeen[k] = true;
  }

  const unlockedWorlds = uniq(['dark_forest', ...strArr(raw.unlockedWorlds).filter((w) => WORLDS.some((x) => x.id === w))]);
  // A run from before the Molten Core existed can already be past its first level.
  if (peakRunLevel >= WORLD_THREE_FIRST_LEVEL && !unlockedWorlds.includes('molten_core')) unlockedWorlds.push('molten_core');
  // A save without the Dig is from before enemies grew tougher from the second world on. A run past there
  // could no longer win, so it goes back to where that starts. The best level stays, and so does what an Eclipse pays.
  if (!isObj(raw.dig) && level > WORLD_TWO_FIRST_LEVEL) {
    level = WORLD_TWO_FIRST_LEVEL;
    mode = 'NORMAL';
  }

  const digRaw = isObj(raw.dig) ? raw.dig : {};
  const tiles = (Array.isArray(digRaw.tiles) ? digRaw.tiles : []).map((t) => {
    const find = isObj(t) ? str(t.find, 'stone') : 'stone';
    return { find: (DIG_FINDS.has(find) ? find : 'stone') as DigFind, dug: isObj(t) && t.dug === true };
  });
  // A damaged layer is rolled again; without its one stairway it could never be left.
  const wholeLayer = tiles.length === DIG_TILES && tiles.filter((t) => t.find === 'stairs').length === 1;

  const state: GameState = {
    ...base,
    currencies,
    combat: { ...base.combat, mode, level },
    peakRunLevel,
    lifetimePeakLevel,
    eclipseCount: int(raw.eclipseCount, 0),
    unlockedWorlds,
    upgrades: cleanLevels(raw.upgrades, VALID_UPGRADES),
    equipped,
    inventory,
    cards,
    pets,
    activePetId,
    relicsAwakened: raw.relicsAwakened === true || unlockedWorlds.includes('frozen_ruins') || relics.length > 0,
    relics,
    activeRelicId,
    skills: cleanLevels(raw.skills, VALID_SKILLS),
    arcade: { tokens: Math.min(99, int(arcadeRaw.tokens, TOKEN_CAP)), regenAnchor: Math.min(num(arcadeRaw.regenAnchor, now), now), records },
    dig: {
      depth: int(digRaw.depth, 1, 1),
      picks: Math.min(99, int(digRaw.picks, PICK_CAP)),
      regenAnchor: Math.min(num(digRaw.regenAnchor, now), now),
      tiles: wholeLayer ? tiles : [],
    },
    quests: {
      counters: cleanPositive(questsRaw.counters),
      daily,
      claimed: uniq(strArr(questsRaw.claimed).filter((id) => LIFETIME_QUESTS.has(id))),
    },
    shop: {
      entitlements: uniq(strArr(shopRaw.entitlements).filter((e) => NON_CONSUMABLES.has(e))),
      ownedCosmetics,
      activeCosmeticId: ownedCosmetics.includes(activeCosmeticId) ? activeCosmeticId : 'trail_void',
      adWatches,
      processedTransactions: uniq(strArr(shopRaw.processedTransactions)).slice(-PROCESSED_TRANSACTIONS_KEPT),
    },
    review: {
      // A last ask stamped in the future (clock set back) counts as now, so the cooldown still holds.
      lastAskedAt: Math.min(num(reviewRaw.lastAskedAt, 0), now),
      asked: Math.min(REVIEW_MAX_ASKS, int(reviewRaw.asked, 0)),
    },
    settings,
    tutorialsSeen,
    nextId: counter,
    savedAt: Math.min(num(raw.savedAt, now), now),
    ui: {
      ...freshUi(),
      // A world unlocked but never celebrated (the app closed before CONTINUE) is celebrated now.
      worldUnlockModal: uncelebratedWorld({ unlockedWorlds, tutorialsSeen }),
    },
  };
  return withFreshEnemy(state, rng);
}

export interface LoadResult {
  state: GameState;
  /** Where the state came from: a save, the backup after the main save failed, or a new game. */
  source: 'save' | 'backup' | 'new';
  migratedFromV1: boolean;
}

function parse(raw: string | null): Loose | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Field names only this game writes, in the v1 or the v2 format. One is enough, whatever its value:
 * a damaged save is `sanitize`'s to repair, but `{}` or some other app's JSON is not a save at all.
 */
const SAVE_MARKS = [
  'lifetimePeakLevel',
  'peakRunLevel',
  'eclipseCount',
  'unlockedWorlds',
  'relicsAwakened',
  'activePetId',
  'activeRelicId',
  'enemyLevel',
  'upgradeLevels',
  'tutorialsSeen',
];
const isSave = (v: Loose): boolean =>
  SAVE_MARKS.some((k) => k in v) ||
  (isObj(v.currencies) && Object.keys(DEFAULT_CURRENCIES).some((k) => k in (v.currencies as Loose)));

/** Parses a save string (from storage or an import) into a state, migrating v1. Null if it is not a save. */
export function deserialize(raw: string, now: number, rng: Rng, legacyTutorials?: Loose): { state: GameState; migratedFromV1: boolean } | null {
  const parsed = parse(raw);
  if (!parsed || !isSave(parsed)) return null;
  const isV1 = parsed.version === undefined;
  const loose = isV1 ? fromV1(parsed, now, localDateKey(now)) : parsed;
  return { state: sanitize(loose, now, rng, legacyTutorials), migratedFromV1: isV1 };
}

export function loadGame(storage: SaveStorage, now: number, rng: Rng): LoadResult {
  const legacy = parse(storage.get(LEGACY_TUTORIAL_KEY)) ?? undefined;
  const mainRaw = storage.get(SAVE_KEY);
  const main = mainRaw ? deserialize(mainRaw, now, rng, legacy) : null;
  if (main && mainRaw) {
    if (main.migratedFromV1 && !storage.get(PREMIGRATION_KEY)) storage.set(PREMIGRATION_KEY, mainRaw);
    storage.set(BACKUP_KEY, mainRaw);
    return { state: main.state, source: 'save', migratedFromV1: main.migratedFromV1 };
  }
  const backupRaw = storage.get(BACKUP_KEY);
  const backup = backupRaw ? deserialize(backupRaw, now, rng, legacy) : null;
  if (backup) return { state: backup.state, source: 'backup', migratedFromV1: backup.migratedFromV1 };
  const fresh = withFreshEnemy(createInitialState(now), rng);
  return { state: legacy ? { ...fresh, tutorialsSeen: sanitize({}, now, rng, legacy).tutorialsSeen } : fresh, source: 'new', migratedFromV1: false };
}

/** Everything except the session-only `ui` slice, stamped with the save time. */
export function serialize(state: GameState, now: number): string {
  const { ui: _ui, ...persisted } = state;
  return JSON.stringify({ ...persisted, version: SAVE_VERSION, savedAt: now });
}

/** Returns false when the save could not be written. */
export function writeSave(storage: SaveStorage, state: GameState, now: number): boolean {
  return storage.set(SAVE_KEY, serialize(state, now));
}

/** Whether the save in storage, not just the running game, already holds this Google Play purchase. */
export function isPurchaseSaved(storage: SaveStorage, transactionId: string): boolean {
  const shop = parse(storage.get(SAVE_KEY))?.shop;
  return isObj(shop) && strArr(shop.processedTransactions).includes(transactionId);
}

/**
 * Purchases, today's ad counts and review prompt history belong to this device and this Google
 * account, never to a pasted or reset save. A bought pack's trail comes along, because a restore
 * skips a pack already owned; its crystals and tokens were spent or lost with the old save and are
 * not given twice.
 */
export function keepDeviceData(next: GameState, device: Pick<GameState, 'shop' | 'review'>): GameState {
  const { entitlements, processedTransactions, adWatches } = device.shop;
  const bought = PRODUCTS.flatMap((p) => (p.cosmeticId && entitlements.includes(p.id) ? [p.cosmeticId] : []));
  return {
    ...next,
    shop: {
      ...next.shop,
      entitlements,
      processedTransactions,
      adWatches,
      ownedCosmetics: uniq([...next.shop.ownedCosmetics, ...bought]),
    },
    review: { ...device.review },
  };
}
