import { current, produce } from 'immer';
import {
  ADS,
  CARD_RARITIES,
  COSMETICS,
  DAILY_ALL_CLEAR_REWARDS,
  ENEMIES,
  ENEMY_DROP_CHANCE,
  PRODUCTS,
  QUESTS,
  RARITIES,
  RELICS,
  SKILLS,
  SLOTS,
  WORLDS,
  UPGRADES,
  getForgeCost,
} from '../data/definitions';
import type { CurrencyType, QuestDefinition, UpgradeDefinition } from '../types/game';
import { OK, fail, type Action, type ActionResult, type FxEvent, type SoundId, type ToastTone } from './actions';
import { applyTokenRegen, isBetterScore, isMinigameUnlocked, minigameDef, minigamePayout } from './arcade';
import { CACHE_PICKS, DIG_TILES, VEIN_SECONDS, applyPickRegen, heapScraps, rollLayer } from './dig';
import { rollCard, rollItem, temperItem } from './loot';
import { computeOfflineReward } from './offline';
import { bumpCounter, canClaimAllClear, canClaimQuest, canPetAbsorb, replaceImpossibleDailies } from './quests';
import { pick, type Rng } from './rng';
import {
  AUTO_ATTACK_UNLOCK_LEVEL,
  BOSS_FIGHT_SECONDS,
  CARD_COLLECTION_CAP,
  DIG_UNLOCK_LEVEL,
  PICK_CAP,
  GEAR_STORAGE_CAP,
  ECLIPSE_UNLOCK_LEVEL,
  PROCESSED_TRANSACTIONS_KEPT,
  REVIEW_COOLDOWN_MS,
  REVIEW_MAX_ASKS,
  TOKEN_CAP,
  WORLD_BOSS_EVERY,
  WORLD_TWO_FIRST_LEVEL,
  freshDaily,
  freshTapGuard,
  type GameState,
} from './state';
import {
  PET_ABSORB_CAP,
  bossEssence,
  enemyHpFor,
  essencePerKill,
  petDisplayName,
  petLevelFromXp,
  petStage,
  selectStats,
  skillStat,
  selectCanTemper,
  uncelebratedWorld,
  worldForLevel,
  type Stats,
} from './stats';
import { registerTap } from './tapGuard';

interface ReduceContext {
  now: number;
  /** Local calendar date (YYYY-MM-DD); dailies roll over when it changes. */
  today: string;
  rng: Rng;
}

interface ReduceOutput {
  state: GameState;
  fx: FxEvent[];
  result: ActionResult;
}

const COMBO_WINDOW_MS = 1500;
const MAX_AUTO_HITS_PER_TICK = 20;
/** Tuning constants the screens also quote, so copy and rules cannot drift apart. */
export const PET_XP_PER_KILL = 3;
export const RELIC_DROP_CHANCE = 0.25;
export const FROSTLING_DROP_CHANCE = 0.15;
const BOSS_TOKEN_CHANCE = 0.1;
/** Each point of card vigor adds this much to the absorbing pet's bonus. */
export const VIGOR_TO_BONUS = 0.002;
const ECLIPSE_COMMIT_GUARD_MS = 3000;
const DAY_MS = 24 * 3600 * 1000;

/** The immer draft of the state: handlers mutate it. */
type D = GameState;

interface Ctx extends ReduceContext {
  fx: FxEvent[];
  /** Stats as of the start of the action, taken again after a boss kill: the next level can be a new world. */
  stats: Stats;
}

const sound = (c: Ctx, id: SoundId) => c.fx.push({ type: 'sound', id });
const toast = (c: Ctx, text: string, tone: ToastTone) =>
  c.fx.push({ type: 'toast', text, tone });
const haptic = (d: D, c: Ctx, strength: 'light' | 'medium' | 'heavy') => {
  if (d.settings.hapticsEnabled) c.fx.push({ type: 'haptic', strength });
};

/** Comboed manual taps add up to +25% damage: +2% per 3 consecutive taps. */
export function comboBonus(count: number): number {
  return Math.min(0.25, Math.floor(count / 3) * 0.02);
}

export function eclipsePayout(state: GameState): number {
  if (state.peakRunLevel < ECLIPSE_UNLOCK_LEVEL) return 0;
  const base = Math.floor(Math.pow(state.peakRunLevel / 10, 1.6));
  return Math.max(1, Math.round(base * (1 + skillStat(state, 'crystal_gain'))));
}

const upgradePrice = (def: UpgradeDefinition, level: number) => Math.round(def.baseCost * Math.pow(def.costGrowth, level));

export function upgradeCost(level: number, id: string, count = 1): number {
  const def = UPGRADES.find((u) => u.id === id);
  if (!def) return Infinity;
  let total = 0;
  for (let i = 0; i < count; i++) total += upgradePrice(def, level + i);
  return total;
}

/** How many levels of an upgrade the player can buy now (respecting maxLevel), and the total cost. */
export function affordableUpgrades(
  state: GameState,
  id: string,
  want: number | 'max',
): { count: number; cost: number; limit: number } {
  const def = UPGRADES.find((u) => u.id === id);
  if (!def) return { count: 0, cost: 0, limit: 0 };
  const lvl = state.upgrades[id] || 0;
  const room = def.maxLevel > 0 ? Math.max(0, def.maxLevel - lvl) : Infinity;
  const limit = Math.min(room, want === 'max' ? 1000 : want);
  let count = 0;
  let cost = 0;
  while (count < limit) {
    const next = upgradePrice(def, lvl + count);
    if (state.currencies.essence < cost + next) break;
    cost += next;
    count++;
  }
  return { count, cost, limit: Number.isFinite(limit) ? limit : count };
}

export function skillCost(state: GameState, id: string): number {
  const def = SKILLS.find((s) => s.id === id);
  if (!def) return Infinity;
  return Math.round(def.baseCost * Math.pow(def.costGrowth, state.skills[id] || 0));
}

export function skillBlocker(state: GameState, id: string): string | null {
  const def = SKILLS.find((s) => s.id === id);
  if (!def) return 'unknown';
  if ((state.skills[id] || 0) >= def.maxLevel) return 'max_level';
  if (def.prereqId && !state.skills[def.prereqId]) return 'prereq';
  if (state.currencies.void_crystals < skillCost(state, id)) return 'not_enough';
  return null;
}

/**
 * Whether a stored day still stands. A clock set back by a day must not hand out a second set,
 * but a date further ahead came from a wrong clock and must not lock the player out until then.
 */
function isDayCurrent(date: string, today: string): boolean {
  const ahead = Date.parse(date) - Date.parse(today);
  return ahead >= 0 && ahead <= DAY_MS;
}

/** Ad offers keep their daily cap even with Remove Ads; Remove Ads only skips the video. */
export function adWatchesToday(state: GameState, placementId: string, today: string): number {
  const w = state.shop.adWatches[placementId];
  return w && isDayCurrent(w.date, today) ? w.count : 0;
}

/**
 * The boss fight is held while something covers the arena: a minigame, the Welcome-back report,
 * the world-unlock celebration or a guide tip. Held means the timer stops AND nothing hits the boss, so the
 * fight can be neither lost nor won behind a screen.
 */
function isBossHeld(state: GameState): boolean {
  return (
    state.combat.mode === 'BOSS_FIGHT' &&
    (state.ui.activeRun !== null ||
      state.ui.pendingOffline !== null ||
      state.ui.worldUnlockModal !== null ||
      state.ui.guideOpen)
  );
}

// ---------------------------------------------------------------- currency

function addCurrency(d: D, currency: CurrencyType, amount: number) {
  if (!(amount > 0) || !Number.isFinite(amount)) return;
  d.currencies[currency] = (d.currencies[currency] || 0) + amount;
  if (currency === 'essence') bumpCounter(d, 'essence_earned', amount);
  if (currency === 'void_crystals') bumpCounter(d, 'crystals_earned', amount);
}

function spend(d: D, currency: CurrencyType, amount: number): boolean {
  if (!(amount >= 0) || !Number.isFinite(amount)) return false;
  if ((d.currencies[currency] || 0) < amount) return false;
  d.currencies[currency] -= amount;
  return true;
}

/** Explicit rewards (quests, purchases, ads) may overflow the meter; regen and boss drops may not. */
function grantTokens(d: D, amount: number, respectCap: boolean) {
  const before = d.arcade.tokens;
  d.arcade.tokens = respectCap ? Math.max(before, Math.min(TOKEN_CAP, before + amount)) : before + amount;
}

function grantQuestReward(d: D, quest: Pick<QuestDefinition, 'rewardKind' | 'rewardAmount'>) {
  switch (quest.rewardKind) {
    case 'ESSENCE':
      addCurrency(d, 'essence', quest.rewardAmount);
      break;
    case 'CRYSTALS':
      addCurrency(d, 'void_crystals', quest.rewardAmount);
      break;
    case 'SHARDS':
      addCurrency(d, 'astral_shards', quest.rewardAmount);
      break;
    case 'TOKENS':
      grantTokens(d, quest.rewardAmount, false);
      break;
  }
}

// ---------------------------------------------------------------- combat

function spawnEnemy(d: D, c: Ctx, level: number, isBoss: boolean) {
  const world = worldForLevel(level);
  const defId = isBoss
    ? world.bossIds[Math.floor((level - 1) / 10) % world.bossIds.length]
    : pick(c.rng, world.enemyIds);
  const hp = enemyHpFor(level, defId, isBoss);
  d.combat.enemy = { defId, level, maxHp: hp, hp, isBoss };
  d.combat.bossTimeLeft = BOSS_FIGHT_SECONDS;
  c.fx.push({ type: 'spawn', isBoss });
}

function startBoss(d: D, c: Ctx, gateLevel: number) {
  d.combat.mode = 'BOSS_FIGHT';
  d.combat.level = gateLevel;
  d.peakRunLevel = Math.max(d.peakRunLevel, gateLevel);
  d.lifetimePeakLevel = Math.max(d.lifetimePeakLevel, gateLevel);
  spawnEnemy(d, c, gateLevel, true);
  sound(c, 'boss_warn');
  haptic(d, c, 'medium');
}

/** Moves the climb to `level`. Every tenth level is a boss gate and starts the fight. */
function enterLevel(d: D, c: Ctx, level: number) {
  const prevPeak = d.peakRunLevel;
  d.peakRunLevel = Math.max(d.peakRunLevel, level);
  d.lifetimePeakLevel = Math.max(d.lifetimePeakLevel, level);
  // The first time, the guide's AUTO-ATTACK tip says it; the toast covers every later run.
  if (
    prevPeak < AUTO_ATTACK_UNLOCK_LEVEL &&
    d.peakRunLevel >= AUTO_ATTACK_UNLOCK_LEVEL &&
    !(d.skills['eternal_reflex'] > 0) &&
    d.tutorialsSeen['auto']
  ) {
    toast(c, 'AUTO-ATTACK ONLINE: your strikes now continue on their own', 'rare');
  }
  if (
    prevPeak < ECLIPSE_UNLOCK_LEVEL &&
    d.peakRunLevel >= ECLIPSE_UNLOCK_LEVEL &&
    (d.tutorialsSeen['eclipse'] || d.eclipseCount > 0)
  ) {
    toast(c, 'THE ECLIPSE AWAITS: collapse this run into permanent power', 'rare');
  }
  if (level % 10 === 0) {
    startBoss(d, c, level);
  } else {
    d.combat.mode = 'NORMAL';
    d.combat.level = level;
    spawnEnemy(d, c, level, false);
  }
}

/** A failed or abandoned boss drops the player to farm the level below the gate. */
function leaveBoss(d: D, c: Ctx, timedOut: boolean) {
  const farmLevel = d.combat.level - 1;
  d.combat.mode = 'FARM_MODE';
  d.combat.level = farmLevel;
  spawnEnemy(d, c, farmLevel, false);
  sound(c, 'fail');
  // A setback, not a failure: neutral tone, and it says how to get past the wall.
  toast(
    c,
    timedOut ? 'THE BOSS ENDURES: upgrade, equip gear, then CHALLENGE BOSS' : 'RETREATED: farming below the gate',
    'info',
  );
}

/** Salvages the weakest stored gear beyond the cap, for its normal scraps. Returns the ids that went. */
function trimStorage(d: D): Set<number> {
  const excess = d.inventory.length - GEAR_STORAGE_CAP;
  if (excess <= 0) return new Set();
  // Storage is newest first, so reversed, ties go to the oldest. Loading a save renumbers ids.
  const weakest = [...d.inventory]
    .reverse()
    .sort((a, b) => a.rarity - b.rarity || a.itemLevel - b.itemLevel)
    .slice(0, excess);
  for (const i of weakest) addCurrency(d, 'void_scraps', RARITIES[i.rarity].salvageYield);
  const gone = new Set(weakest.map((i) => i.id));
  d.inventory = d.inventory.filter((i) => !gone.has(i.id));
  return gone;
}

function dropItem(d: D, c: Ctx, source: 'enemy' | 'boss' | 'world_boss', level: number) {
  const item = rollItem(c.rng, { id: d.nextId++, level, source });
  d.inventory.unshift(item);
  bumpCounter(d, 'items_dropped', 1);
  c.fx.push({ type: 'drop', rarity: item.rarity });
  const rarity = RARITIES[item.rarity];
  const slot = SLOTS.find((s) => s.id === item.slot)?.displayName ?? item.slot;
  const name = `${rarity.displayName.toUpperCase()} ${slot.toUpperCase()}`;
  if (trimStorage(d).has(item.id)) {
    toast(c, `STORAGE FULL: ${name} salvaged`, 'info');
    return;
  }
  toast(c, `${name} acquired`, item.rarity >= 3 ? 'rare' : 'loot');
  if (item.rarity >= 2) haptic(d, c, item.rarity >= 4 ? 'heavy' : 'light');
}

function givePetXp(d: D, c: Ctx, petId: string, xp: number) {
  const pet = d.pets[petId];
  if (!pet) return;
  const before = petLevelFromXp(petId, pet.xp);
  pet.xp += xp;
  const after = petLevelFromXp(petId, pet.xp);
  if (petStage(petId, after) > petStage(petId, before)) {
    toast(c, `${petDisplayName(petId, before).toUpperCase()} EVOLVED INTO ${petDisplayName(petId, after).toUpperCase()}`, 'rare');
    sound(c, 'fanfare');
  }
}

/** Opens every world that starts at or below `level` and is not open yet this run. */
function unlockWorlds(d: D, c: Ctx, level: number) {
  for (const { id, firstLevel } of WORLDS) {
    if (firstLevel > level || d.unlockedWorlds.includes(id)) continue;
    d.unlockedWorlds.push(id);
    if (firstLevel === WORLD_TWO_FIRST_LEVEL) {
      d.relicsAwakened = true;
      if (!d.pets['ember']) d.pets['ember'] = { xp: 0, seen: false, absorbed: 0 };
      if (!d.activePetId) d.activePetId = 'ember';
    }
    d.ui.worldUnlockModal = id;
    sound(c, 'fanfare');
    c.fx.push({ type: 'save' });
  }
}

function onKill(d: D, c: Ctx) {
  const enemy = d.combat.enemy;
  const level = enemy.level;
  c.fx.push({ type: 'kill', isBoss: enemy.isBoss });
  sound(c, 'enemy_death');
  bumpCounter(d, 'kills', 1);
  if (d.activePetId) givePetXp(d, c, d.activePetId, PET_XP_PER_KILL);

  if (enemy.isBoss) {
    sound(c, 'boss_defeat');
    haptic(d, c, 'heavy');
    bumpCounter(d, 'boss_wins', 1);
    addCurrency(d, 'essence', bossEssence(level, c.stats.essenceMultiplier));

    const card = rollCard(c.rng, {
      id: d.nextId++,
      level,
      bossId: enemy.defId,
      bossName: ENEMIES[enemy.defId].displayName,
      now: c.now,
    });
    d.cards.unshift(card);
    d.cards.splice(CARD_COLLECTION_CAP);
    const cardRarity = CARD_RARITIES.find((r) => r.id === card.rarity);
    toast(c, `${(cardRarity?.displayName ?? card.rarity).toUpperCase()} CARD: ${card.bossName.toUpperCase()}`, 'loot');

    if (level >= WORLD_TWO_FIRST_LEVEL && d.relicsAwakened && c.rng() < RELIC_DROP_CHANCE) {
      const unowned = RELICS.filter((r) => !d.relics.some((o) => o.id === r.id));
      if (unowned.length > 0) {
        const relic = pick(c.rng, unowned);
        d.relics.unshift({ id: relic.id, seen: false });
        toast(c, `RELIC FOUND: ${relic.displayName.toUpperCase()}`, 'rare');
        sound(c, 'loot');
      }
    }
    if (level >= WORLD_TWO_FIRST_LEVEL && !d.pets['frostling'] && c.rng() < FROSTLING_DROP_CHANCE) {
      d.pets['frostling'] = { xp: 0, seen: false, absorbed: 0 };
      toast(c, 'A FROSTLING HAS CHOSEN YOU', 'rare');
      sound(c, 'fanfare');
    }
    if (c.rng() < BOSS_TOKEN_CHANCE) grantTokens(d, 1, true);
    dropItem(d, c, level % WORLD_BOSS_EVERY === 0 ? 'world_boss' : 'boss', level);

    unlockWorlds(d, c, level + 1);
    enterLevel(d, c, level + 1);
    c.stats = selectStats(current(d));
    return;
  }

  addCurrency(d, 'essence', essencePerKill(level, c.stats.essenceMultiplier));
  if (c.rng() < ENEMY_DROP_CHANCE) dropItem(d, c, 'enemy', level);

  if (d.combat.mode === 'FARM_MODE') spawnEnemy(d, c, level, false);
  else enterLevel(d, c, level + 1);
}

function applyHit(d: D, c: Ctx, opts: { auto: boolean; x?: number; y?: number; combo?: number }) {
  const s = c.stats;
  const crit = c.rng() < s.critChance;
  const bossMult = d.combat.enemy.isBoss ? s.bossDamageMultiplier : 1;
  const combo = opts.auto ? 0 : comboBonus(opts.combo ?? 0);
  const amount = Math.max(1, Math.round(s.tapDamage * (crit ? s.critDamage : 1) * bossMult * (1 + combo)));

  c.fx.push({ type: 'hit', amount, crit, auto: opts.auto, x: opts.x, y: opts.y });
  sound(c, crit ? 'crit_hit' : 'tap_hit');
  if (crit && !opts.auto) haptic(d, c, 'light');

  d.combat.enemy.hp -= amount;
  if (d.combat.enemy.hp <= 0) {
    d.combat.enemy.hp = 0;
    onKill(d, c);
  }
}

// ---------------------------------------------------------------- handlers

function handle(d: D, a: Action, c: Ctx, base: GameState): ActionResult {
  // Dailies roll over before any action is applied, so essence earned offline after midnight
  // counts toward today. From here on read `d`: `base` may still hold yesterday's dailies.
  if (!isDayCurrent(d.quests.daily.date, c.today)) d.quests.daily = freshDaily(c.today);
  replaceImpossibleDailies(d);
  switch (a.type) {
    case 'TICK': {
      const dt = Math.min(1, Math.max(0, a.dtMs / 1000));
      applyTokenRegen(d.arcade, c.now);
      applyPickRegen(d.dig, c.now);
      if (d.ui.combo.count > 0 && c.now - d.ui.combo.lastAt > COMBO_WINDOW_MS) d.ui.combo = { count: 0, lastAt: 0 };

      if (d.combat.mode === 'BOSS_FIGHT' && !isBossHeld(d)) {
        d.combat.bossTimeLeft = Math.max(0, d.combat.bossTimeLeft - dt);
        if (d.combat.bossTimeLeft <= 0) {
          leaveBoss(d, c, true);
          return OK;
        }
      }
      // Auto-attack keeps farming normal enemies behind any screen, but never touches a held boss.
      if (c.stats.autoAttackUnlocked && !isBossHeld(d)) {
        d.combat.autoAcc += dt;
        let hits = 0;
        while (
          d.combat.autoAcc >= c.stats.autoAttackInterval &&
          hits < MAX_AUTO_HITS_PER_TICK &&
          !isBossHeld(d)
        ) {
          d.combat.autoAcc -= c.stats.autoAttackInterval;
          applyHit(d, c, { auto: true });
          hits++;
        }
        // A gate reached mid-tick behind a blocking screen holds from the next hit on.
        if (hits >= MAX_AUTO_HITS_PER_TICK || isBossHeld(d)) d.combat.autoAcc = 0;
      } else {
        d.combat.autoAcc = 0;
      }
      return OK;
    }

    case 'TAP': {
      if (isBossHeld(d)) return fail('busy');
      const r = registerTap(d.ui.tapGuard, c.now, a.x, a.y, a.touch);
      d.ui.tapGuard = r.guard;
      if (r.verdict === 'locked') return fail('locked');
      if (r.verdict === 'flagged') {
        d.ui.combo = { count: 0, lastAt: 0 };
        c.fx.push({ type: 'tapLocked', until: r.guard.lockedUntil, signal: r.signal! });
        sound(c, 'fail');
        return fail('flagged');
      }
      const combo = c.now - d.ui.combo.lastAt > COMBO_WINDOW_MS ? 1 : Math.min(999, d.ui.combo.count + 1);
      d.ui.combo = { count: combo, lastAt: c.now };
      bumpCounter(d, 'taps', 1);
      applyHit(d, c, { auto: false, x: a.x, y: a.y, combo });
      return OK;
    }

    case 'CHALLENGE_BOSS': {
      if (d.combat.mode !== 'FARM_MODE') return fail('not_farming');
      const gate = d.combat.level + 1;
      if (gate % 10 !== 0) return fail('no_gate');
      startBoss(d, c, gate);
      return OK;
    }

    case 'LEAVE_BOSS': {
      if (d.combat.mode !== 'BOSS_FIGHT') return fail('no_boss');
      leaveBoss(d, c, false);
      return OK;
    }

    case 'SET_FARM': {
      if (d.combat.mode === 'BOSS_FIGHT') return fail('in_boss');
      d.combat.mode = a.on ? 'FARM_MODE' : 'NORMAL';
      sound(c, 'click');
      return OK;
    }

    case 'BUY_UPGRADE': {
      const { count, cost, limit } = affordableUpgrades(base, a.id, a.count);
      // A fixed-size buy (x10) is all or nothing; it shrinks only to what maxLevel leaves.
      if (count <= 0 || (a.count !== 'max' && count < limit)) return fail('not_enough');
      if (!spend(d, 'essence', cost)) return fail('not_enough');
      d.upgrades[a.id] = (d.upgrades[a.id] || 0) + count;
      bumpCounter(d, 'upgrades_bought', count);
      sound(c, 'levelup');
      return { ok: true, value: count };
    }

    case 'EQUIP_ITEM': {
      const idx = d.inventory.findIndex((i) => i.id === a.itemId);
      if (idx < 0) return fail('missing');
      const item = d.inventory[idx];
      d.inventory.splice(idx, 1);
      const prev = d.equipped[item.slot];
      if (prev) d.inventory.unshift({ ...prev, seen: true });
      d.equipped[item.slot] = { ...item, seen: true };
      sound(c, 'confirm');
      return OK;
    }

    case 'UNEQUIP_ITEM': {
      const item = d.equipped[a.slot];
      if (!item) return fail('empty');
      delete d.equipped[a.slot];
      d.inventory.unshift({ ...item, seen: true });
      sound(c, 'click');
      return OK;
    }

    case 'SALVAGE_ITEM': {
      const idx = d.inventory.findIndex((i) => i.id === a.itemId);
      if (idx < 0) return fail('missing');
      const yieldScraps = RARITIES[d.inventory[idx].rarity].salvageYield;
      d.inventory.splice(idx, 1);
      addCurrency(d, 'void_scraps', yieldScraps);
      bumpCounter(d, 'salvage', 1);
      sound(c, 'claim');
      return { ok: true, value: yieldScraps };
    }

    case 'SALVAGE_COMMONS': {
      const commons = d.inventory.filter((i) => i.rarity === 0);
      if (commons.length === 0) return fail('none');
      const total = commons.length * RARITIES[0].salvageYield;
      d.inventory = d.inventory.filter((i) => i.rarity !== 0);
      addCurrency(d, 'void_scraps', total);
      bumpCounter(d, 'salvage', commons.length);
      sound(c, 'claim');
      return { ok: true, value: total };
    }

    case 'FORGE_ITEM': {
      if (!SLOTS.some((s) => s.id === a.slot)) return fail('unknown');
      const level = d.combat.level;
      if (!spend(d, 'void_scraps', getForgeCost(level))) return fail('not_enough');
      const item = rollItem(c.rng, { id: d.nextId++, level, source: 'forge', slot: a.slot, seen: true });
      d.inventory.unshift(item);
      bumpCounter(d, 'forge', 1);
      sound(c, 'loot');
      if (item.rarity >= 2) haptic(d, c, item.rarity >= 4 ? 'heavy' : 'light');
      return { ok: true, item };
    }

    case 'TEMPER_ITEM': {
      if (!selectCanTemper(d)) return fail('locked');
      const stored = d.inventory.findIndex((i) => i.id === a.itemId);
      const item = stored >= 0 ? d.inventory[stored] : Object.values(d.equipped).find((i) => i?.id === a.itemId);
      if (!item) return fail('missing');
      const cost = RARITIES[item.rarity].temperCost;
      if (cost <= 0) return fail('max');
      if (!spend(d, 'void_scraps', cost)) return fail('not_enough');
      const better = temperItem(c.rng, item);
      if (stored >= 0) d.inventory[stored] = better;
      else d.equipped[item.slot] = better;
      bumpCounter(d, 'temper', 1);
      sound(c, 'fanfare');
      haptic(d, c, 'heavy');
      return { ok: true, item: better };
    }

    case 'MARK_ITEMS_SEEN':
      for (const i of d.inventory) i.seen = true;
      return OK;
    case 'MARK_RELICS_SEEN':
      for (const r of d.relics) r.seen = true;
      return OK;
    case 'MARK_PETS_SEEN':
      for (const p of Object.values(d.pets)) p.seen = true;
      return OK;

    case 'ABSORB_CARD': {
      const petId = d.activePetId;
      if (!petId || !d.pets[petId]) return fail('no_pet');
      const idx = d.cards.findIndex((cd) => cd.id === a.cardId);
      if (idx < 0) return fail('missing');
      const pet = d.pets[petId];
      if (!canPetAbsorb(petId, pet)) return fail('no_gain');
      const card = d.cards[idx];
      d.cards.splice(idx, 1);
      pet.absorbed = Math.min(PET_ABSORB_CAP, (pet.absorbed || 0) + card.vigor * VIGOR_TO_BONUS);
      givePetXp(d, c, petId, card.power);
      bumpCounter(d, 'cards_absorbed', 1);
      sound(c, 'fanfare');
      return OK;
    }

    case 'SET_ACTIVE_PET': {
      if (!d.pets[a.id]) return fail('not_owned');
      d.activePetId = a.id;
      sound(c, 'confirm');
      return OK;
    }

    case 'SET_ACTIVE_RELIC': {
      if (a.id !== null && !d.relics.some((r) => r.id === a.id)) return fail('not_owned');
      d.activeRelicId = a.id;
      sound(c, a.id ? 'confirm' : 'click');
      return OK;
    }

    case 'BUY_SKILL': {
      const blocker = skillBlocker(base, a.id);
      if (blocker) return fail(blocker);
      if (!spend(d, 'void_crystals', skillCost(base, a.id))) return fail('not_enough');
      d.skills[a.id] = (d.skills[a.id] || 0) + 1;
      bumpCounter(d, 'skills_bought', 1);
      sound(c, 'goal');
      return OK;
    }

    case 'PERFORM_ECLIPSE': {
      if (Math.abs(c.now - d.ui.eclipseAt) < ECLIPSE_COMMIT_GUARD_MS) return fail('busy');
      const payout = eclipsePayout(base);
      if (payout <= 0) return fail('locked');
      addCurrency(d, 'void_crystals', payout);
      d.eclipseCount += 1;
      bumpCounter(d, 'eclipses', 1);
      // RESET: the run economy. Everything else is kept.
      d.currencies.essence = 0;
      d.upgrades = {};
      d.peakRunLevel = 1;
      d.unlockedWorlds = ['dark_forest'];
      d.combat.mode = 'NORMAL';
      d.combat.level = 1;
      d.combat.autoAcc = 0;
      spawnEnemy(d, c, 1, false);
      d.ui.combo = { count: 0, lastAt: 0 };
      d.ui.eclipseAt = c.now;
      sound(c, 'eclipse');
      haptic(d, c, 'heavy');
      c.fx.push({ type: 'eclipse', crystals: payout }, { type: 'save' });
      return { ok: true, value: payout };
    }

    case 'DIG_TILE': {
      if (d.lifetimePeakLevel < DIG_UNLOCK_LEVEL) return fail('locked');
      if (!Number.isInteger(a.index) || a.index < 0 || a.index >= DIG_TILES) return fail('unknown');
      const dig = d.dig;
      applyPickRegen(dig, c.now);
      if (dig.picks < 1) return fail('no_picks');
      if (dig.tiles.length === 0) dig.tiles = rollLayer(c.rng);
      const tile = dig.tiles[a.index];
      if (tile.dug) return fail('dug');
      // Dropping below a full meter starts the refill clock now, never in the past.
      if (dig.picks === PICK_CAP) dig.regenAnchor = c.now;
      dig.picks -= 1;
      tile.dug = true;
      bumpCounter(d, 'tiles_dug', 1);
      let value = 0;
      if (tile.find === 'scraps') addCurrency(d, 'void_scraps', (value = heapScraps(dig.depth)));
      if (tile.find === 'essence') addCurrency(d, 'essence', (value = Math.max(1, Math.round(c.stats.rewardRate * VEIN_SECONDS))));
      if (tile.find === 'picks') dig.picks += value = CACHE_PICKS;
      if (tile.find === 'chest') dropItem(d, c, 'boss', d.combat.level);
      sound(c, tile.find === 'stone' ? 'tap_hit' : tile.find === 'stairs' ? 'goal' : 'loot');
      haptic(d, c, 'light');
      return { ok: true, find: tile.find, value };
    }

    case 'DIG_DESCEND':
      if (!d.dig.tiles.some((t) => t.find === 'stairs' && t.dug)) return fail('no_stairs');
      d.dig.depth += 1;
      d.dig.tiles = [];
      sound(c, 'whoosh');
      return { ok: true, value: d.dig.depth };

    case 'ARCADE_START': {
      const def = minigameDef(a.gameId);
      if (!def) return fail('unknown');
      if (!isMinigameUnlocked(base, def)) return fail('locked');
      if (d.ui.activeRun) return fail('busy');
      applyTokenRegen(d.arcade, c.now);
      if (d.arcade.tokens < def.tokenCost) return fail('no_tokens');
      const wasFull = d.arcade.tokens >= TOKEN_CAP;
      d.arcade.tokens -= def.tokenCost;
      // Dropping below a full meter starts the regen clock now, never in the past.
      if (wasFull && d.arcade.tokens < TOKEN_CAP) d.arcade.regenAnchor = c.now;
      const runId = d.ui.nextRunId++;
      d.ui.activeRun = { runId, gameId: a.gameId };
      sound(c, 'click');
      c.fx.push({ type: 'save' });
      return { ok: true, runId };
    }

    case 'ARCADE_FINISH': {
      // The latch: only the run that is open can finish, and only once.
      const run = d.ui.activeRun;
      if (!run || run.runId !== a.runId) return fail('stale');
      d.ui.activeRun = null;
      const def = minigameDef(run.gameId)!;
      const payout = minigamePayout(c.stats.rewardRate, def, a.won, a.performance);
      addCurrency(d, 'essence', payout);
      bumpCounter(d, 'minigame_played', 1);
      let newRecord = false;
      if (a.won) {
        bumpCounter(d, 'minigame_wins', 1);
        if (isBetterScore(def, a.score, d.arcade.records[def.id])) {
          newRecord = d.arcade.records[def.id] !== undefined;
          d.arcade.records[def.id] = a.score;
        }
      }
      sound(c, a.won ? 'fanfare' : 'claim');
      c.fx.push({ type: 'save' });
      return { ok: true, value: payout, newRecord };
    }

    case 'ARCADE_QUIT': {
      const run = d.ui.activeRun;
      if (!run || run.runId !== a.runId) return fail('stale');
      d.ui.activeRun = null;
      sound(c, 'click');
      return OK;
    }

    case 'CLAIM_QUEST': {
      const quest = QUESTS.find((q) => q.id === a.id);
      if (!quest || !canClaimQuest(d, quest)) return fail('not_ready');
      grantQuestReward(d, quest);
      if (quest.kind === 'DAILY') d.quests.daily.claimed.push(quest.id);
      else d.quests.claimed.push(quest.id);
      sound(c, 'goal');
      return { ok: true, value: quest.rewardAmount };
    }

    case 'CLAIM_ALL_CLEAR': {
      if (!canClaimAllClear(d)) return fail('not_ready');
      for (const reward of DAILY_ALL_CLEAR_REWARDS) grantQuestReward(d, reward);
      d.quests.daily.allClearClaimed = true;
      sound(c, 'fanfare');
      return OK;
    }

    case 'AD_REWARD': {
      const def = ADS.find((x) => x.id === a.placementId);
      if (!def) return fail('unknown');
      const watched = adWatchesToday(base, def.id, c.today);
      if (watched >= def.dailyCap) return fail('capped');
      if (def.rewardKind === 'OFFLINE_DOUBLE') {
        const pending = d.ui.pendingOffline;
        if (!pending || pending.doubled) return fail('nothing_to_double');
        addCurrency(d, 'essence', pending.amount);
        pending.doubled = true;
      } else if (def.rewardKind === 'TOKEN') {
        grantTokens(d, Math.max(1, Math.round(def.rewardAmount)), false);
      } else {
        addCurrency(d, 'essence', Math.round(c.stats.rewardRate * def.rewardAmount));
      }
      // Counted after the grant: a watch that yields nothing never costs an offer.
      d.shop.adWatches[def.id] = { date: c.today, count: watched + 1 };
      sound(c, 'claim');
      c.fx.push({ type: 'save' });
      return OK;
    }

    case 'PURCHASE_GRANTED': {
      const product = PRODUCTS.find((p) => p.id === a.productId);
      if (!product) return fail('unknown');
      if (a.transactionId) {
        if (d.shop.processedTransactions.includes(a.transactionId)) return fail('already_granted');
        d.shop.processedTransactions = [...d.shop.processedTransactions, a.transactionId].slice(-PROCESSED_TRANSACTIONS_KEPT);
      }
      if (!product.consumable) {
        if (d.shop.entitlements.includes(product.id)) return fail('already_owned');
        d.shop.entitlements.push(product.id);
      }
      addCurrency(d, 'astral_shards', product.shards ?? 0);
      addCurrency(d, 'void_crystals', product.crystals ?? 0);
      grantTokens(d, product.tokens ?? 0, false);
      if (product.cosmeticId && !d.shop.ownedCosmetics.includes(product.cosmeticId)) {
        d.shop.ownedCosmetics.push(product.cosmeticId);
      }
      sound(c, 'fanfare');
      c.fx.push({ type: 'save' });
      return OK;
    }

    case 'BUY_COSMETIC': {
      const cos = COSMETICS.find((x) => x.id === a.id);
      if (!cos) return fail('unknown');
      if (!d.shop.ownedCosmetics.includes(a.id)) {
        if (!spend(d, 'astral_shards', cos.shardPrice)) return fail('not_enough');
        d.shop.ownedCosmetics.push(a.id);
        sound(c, 'confirm');
      }
      d.shop.activeCosmeticId = a.id;
      return OK;
    }

    case 'SET_COSMETIC': {
      if (!d.shop.ownedCosmetics.includes(a.id)) return fail('not_owned');
      d.shop.activeCosmeticId = a.id;
      sound(c, 'click');
      return OK;
    }

    case 'UPDATE_SETTINGS': {
      const p = a.partial;
      const clamp01 = (v: unknown, fallback: number) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
      const s = d.settings;
      if ('sfxVolume' in p) s.sfxVolume = clamp01(p.sfxVolume, s.sfxVolume);
      if ('bgmVolume' in p) s.bgmVolume = clamp01(p.bgmVolume, s.bgmVolume);
      for (const k of ['sfxMuted', 'bgmMuted', 'hapticsEnabled', 'damageNumbers', 'screenShake'] as const) {
        if (k in p && typeof p[k] === 'boolean') s[k] = p[k] as boolean;
      }
      return OK;
    }

    case 'APPLY_OFFLINE': {
      const reward = computeOfflineReward(base, a.secondsAway);
      if (!reward) return fail('none');
      addCurrency(d, 'essence', reward.amount);
      const prev = d.ui.pendingOffline;
      d.ui.pendingOffline =
        prev && !prev.doubled
          ? {
              amount: prev.amount + reward.amount,
              secondsAway: prev.secondsAway + reward.secondsAway,
              wasCapped: prev.wasCapped || reward.wasCapped,
              doubled: false,
            }
          : { ...reward, doubled: false };
      return { ok: true, value: reward.amount };
    }

    case 'DISMISS_OFFLINE':
      d.ui.pendingOffline = null;
      return OK;

    case 'CLOSE_WORLD_MODAL':
      // Remembered, so a celebration interrupted by closing the app plays again on the next launch.
      if (d.ui.worldUnlockModal) d.tutorialsSeen[`world:${d.ui.worldUnlockModal}`] = true;
      d.ui.worldUnlockModal = uncelebratedWorld(d);
      return OK;

    case 'MARK_TUTORIAL_SEEN':
      if (typeof a.id !== 'string' || a.id.length === 0 || a.id.length > 64) return fail('invalid');
      d.tutorialsSeen[a.id] = true;
      return OK;

    case 'SET_GUIDE_OPEN':
      d.ui.guideOpen = a.open === true;
      return OK;

    case 'RESET_TUTORIALS':
      // World celebrations stay remembered; everything the guide teaches can play again. A world
      // reached before its flag existed is marked now, so a replay never celebrates it twice.
      for (const k of Object.keys(d.tutorialsSeen)) if (!k.startsWith('world:')) delete d.tutorialsSeen[k];
      for (const w of d.unlockedWorlds) if (w !== 'dark_forest') d.tutorialsSeen[`world:${w}`] = true;
      return OK;

    case 'REVIEW_PROMPTED': {
      const asked = d.review.asked;
      if (asked >= REVIEW_MAX_ASKS) return fail('capped');
      if (asked > 0 && c.now - d.review.lastAskedAt < REVIEW_COOLDOWN_MS) return fail('cooldown');
      d.review.lastAskedAt = c.now;
      d.review.asked = asked + 1;
      return OK;
    }
  }
}

/**
 * The whole game, as a pure function of (state, action, time, randomness). Side effects come
 * back as `fx` for the store to run after committing; the return value of the action comes
 * back as `result`, synchronously, so the UI never has to guess whether a purchase went through.
 */
export function reduce(state: GameState, action: Action, ctx: ReduceContext): ReduceOutput {
  const c: Ctx = { ...ctx, fx: [], stats: selectStats(state) };
  let result: ActionResult = OK;
  const next = produce(state, (d) => {
    result = handle(d, action, c, state);
  });
  return { state: next, fx: c.fx, result };
}

/** Starts a fresh run at level 1 with a real enemy rather than the placeholder. */
export function withFreshEnemy(state: GameState, rng: Rng): GameState {
  return produce(state, (d) => {
    const c: Ctx = { now: 0, today: '', rng, fx: [], stats: selectStats(state) };
    const level = Math.max(1, d.combat.level);
    if (level % 10 === 0) {
      // Never resume straight into a running boss timer (the offline modal may be up):
      // farm below the gate, one tap from CHALLENGE BOSS.
      d.combat.mode = 'FARM_MODE';
      d.combat.level = level - 1;
      spawnEnemy(d, c, level - 1, false);
    } else {
      if (d.combat.mode === 'BOSS_FIGHT') d.combat.mode = 'NORMAL';
      d.combat.level = level;
      spawnEnemy(d, c, level, false);
    }
    d.combat.autoAcc = 0;
    d.ui.tapGuard = freshTapGuard();
  });
}
