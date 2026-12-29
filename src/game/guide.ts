import { COSMETICS, MINIGAMES, PETS, SKILLS, UPGRADES, getForgeCost } from '../data/definitions';
import { formatNumber, formatPercent } from '../utils/numberFormat';
import { LOSS_FLOOR } from './arcade';
import { BASE_OFFLINE_CAP_HOURS, BASE_OFFLINE_EFFICIENCY } from './offline';
import { hasClaimableQuest } from './quests';
import {
  FROSTLING_DROP_CHANCE,
  PET_XP_PER_KILL,
  RELIC_DROP_CHANCE,
  affordableUpgrades,
  skillBlocker,
} from './reducer';
import {
  ARCADE_UNLOCK_LEVEL,
  AUTO_ATTACK_UNLOCK_LEVEL,
  BOSS_FIGHT_SECONDS,
  CARD_COLLECTION_CAP,
  DIG_UNLOCK_LEVEL,
  PICK_CAP,
  PICK_REGEN_MS,
  GEAR_STORAGE_CAP,
  ECLIPSE_UNLOCK_LEVEL,
  TOKEN_CAP,
  TOKEN_REGEN_MS,
  WORLD_THREE_FIRST_LEVEL,
  WORLD_TWO_FIRST_LEVEL,
  type GameState,
} from './state';
import { PET_ABSORB_CAP, isAutoAttackUnlocked } from './stats';

/**
 * The guide: one-time tips that teach each system the moment the player first meets it, and a
 * "how it works" card for every tab. Everything here is pure, so what fires when is unit-tested
 * (src/game/__tests__/guide.test.ts). Seen flags live in state.tutorialsSeen:
 *   - a tip's own id ("gear", "cards", ...) once it is acknowledged;
 *   - `tab:<TAB>` once the tab has been opened (clears its NEW marker);
 *   - `help:<TAB>` once its first-visit "how it works" card has been dismissed.
 */

/** The game's tabs. NavigationTabs re-exports this as TabType. */
export type GuideTab = 'UPGRADES' | 'GEAR' | 'JOURNAL' | 'CARDS' | 'PETS' | 'RELICS' | 'ECLIPSE' | 'ARCADE' | 'DIG' | 'SHOP';

/** The tabs that live in the MORE sheet, so copy can say where they are. */
export const MORE_TABS: readonly GuideTab[] = ['DIG', 'CARDS', 'PETS', 'RELICS', 'ECLIPSE', 'SHOP'];

/** The label each tab shows in the nav bar. */
export const TAB_LABEL: Record<GuideTab, string> = {
  UPGRADES: 'UPGRADES',
  GEAR: 'ARMOR',
  JOURNAL: 'CODEX',
  CARDS: 'CARDS',
  PETS: 'BEAST',
  RELICS: 'RELICS',
  ECLIPSE: 'ECLIPSE',
  ARCADE: 'ARCADE',
  DIG: 'DIG',
  SHOP: 'BAZAAR',
};

interface GuideStep {
  /** Stable save key. Never rename one: old saves remember it. */
  id: string;
  title: string;
  lines: string[];
  /** The tab the tip is about; the tip offers to open it. */
  tab?: GuideTab;
  /** True once the player has met the thing this tip teaches. */
  due: (s: GameState) => boolean;
  /** True once the player has clearly learned it already: the tip is skipped, never shown. */
  known?: (s: GameState) => boolean;
}

const count = (s: GameState, metric: string) => s.quests.counters[metric] || 0;
const pct = (v: number) => formatPercent(v, 0).replace(/^\+/, '');
const cheapestTrail = Math.min(...COSMETICS.filter((c) => c.shardPrice > 0).map((c) => c.shardPrice));
const laterGames = [...new Set(MINIGAMES.map((m) => m.unlockLevel).filter((l) => l > ARCADE_UNLOCK_LEVEL))].sort((a, b) => a - b);
const evolveAt = Math.min(...PETS.flatMap((p) => p.evolutionLevels));

function joinLevels(levels: number[]): string {
  const parts = levels.map((l) => formatNumber(l));
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * Every tip, in priority order: when several are due at once, the first one here shows first,
 * and the rest wait their turn (see GUIDE_GAP_MS in the OnboardingManager).
 */
export const GUIDE: GuideStep[] = [
  {
    id: 'welcome',
    title: 'WELCOME TO VANTA ECLIPSE',
    lines: [
      'Tap the enemy to strike it. Kills pay essence and take you one level deeper.',
      'Your next goal shows above the tabs. Tap it for the whole path in CODEX.',
    ],
    due: () => true,
    known: (s) => s.lifetimePeakLevel > 5,
  },
  {
    // Kept as "forge" from the first React build, so players who saw it there are not shown it again.
    id: 'forge',
    title: 'BUY YOUR FIRST UPGRADE',
    lines: [
      'You can afford an upgrade. UPGRADES makes every hit stronger.',
      'Stronger hits climb faster. Spend essence whenever it piles up.',
    ],
    tab: 'UPGRADES',
    due: (s) => UPGRADES.some((u) => affordableUpgrades(s, u.id, 1).count > 0),
    known: (s) => count(s, 'upgrades_bought') > 0,
  },
  {
    id: 'bosses',
    title: 'A BOSS IS NEAR',
    lines: [
      `Every 10th level is a boss. Beat it within ${formatNumber(BOSS_FIGHT_SECONDS)} seconds to pass.`,
      'If it holds, farm below, get stronger, then tap CHALLENGE BOSS. Bosses always drop gear and a card.',
    ],
    due: (s) => s.lifetimePeakLevel >= 9,
    known: (s) => count(s, 'boss_wins') > 0,
  },
  {
    // Not "gear": the first React build used that id for a different tip, and old saves carry it.
    id: 'first_gear',
    title: 'YOU FOUND GEAR',
    lines: [
      'Open ARMOR, tap the new item, then EQUIP. Its stats apply at once.',
      'Bosses always drop gear; enemies sometimes do. Gear is kept through an Eclipse.',
    ],
    tab: 'GEAR',
    due: (s) => count(s, 'items_dropped') > 0 || s.inventory.length > 0,
    known: (s) => Object.keys(s.equipped).length > 0,
  },
  {
    id: 'farm',
    title: 'THE BOSS HELD',
    lines: [
      'You are farming the level below the boss. Every kill still pays essence and can drop gear.',
      'Get stronger in UPGRADES and ARMOR, then tap CHALLENGE BOSS. HOLD LEVEL farms whenever you like.',
    ],
    tab: 'UPGRADES',
    due: (s) =>
      s.combat.mode === 'FARM_MODE' && (s.combat.level + 1) % 10 === 0 && s.lifetimePeakLevel > s.combat.level,
    known: (s) => count(s, 'boss_wins') >= 5,
  },
  {
    id: 'codex',
    title: 'A GOAL IS COMPLETE',
    lines: [
      'Claim its reward in CODEX. A ! on CODEX means something is ready.',
      'CHAIN goals guide you step by step; DAILY goals refresh every day.',
    ],
    tab: 'JOURNAL',
    due: hasClaimableQuest,
    known: (s) => s.quests.claimed.length > 0 || s.quests.daily.claimed.length > 0,
  },
  {
    id: 'auto',
    title: 'AUTO-ATTACK ONLINE',
    lines: [
      'You now strike on your own, even on other tabs. Tapping still adds damage.',
      `Offline you earn ${pct(BASE_OFFLINE_EFFICIENCY)} of your rate for up to ${formatNumber(BASE_OFFLINE_CAP_HOURS)} hours. Each run, auto-attack returns at level ${formatNumber(AUTO_ATTACK_UNLOCK_LEVEL)}, or at once with Eternal Reflex.`,
    ],
    due: isAutoAttackUnlocked,
  },
  {
    // Not "cards", for the same reason as first_gear.
    id: 'boss_cards',
    title: 'BOSS CARDS',
    lines: [
      'Every boss drops a card. They wait in CARDS, under MORE.',
      `From level ${formatNumber(WORLD_TWO_FIRST_LEVEL)} a companion can absorb cards to grow faster and stronger.`,
    ],
    tab: 'CARDS',
    due: (s) => s.cards.length > 0,
    known: (s) => count(s, 'cards_absorbed') > 0,
  },
  {
    id: 'salvage',
    title: 'SALVAGE AND FORGE',
    lines: [
      `Salvage spare gear in ARMOR for Void Scraps; equipped gear is safe. Past ${formatNumber(GEAR_STORAGE_CAP)} stored, a drop salvages the weakest.`,
      'Spend scraps at the forge for a new item in a slot you choose.',
    ],
    tab: 'GEAR',
    due: (s) => s.inventory.length >= 4 || s.currencies.void_scraps >= getForgeCost(s.combat.level),
    known: (s) => count(s, 'salvage') > 0 && count(s, 'forge') > 0,
  },
  {
    id: 'dig',
    title: 'SOMETHING BELOW',
    lines: [
      'Stuck or waiting? Open DIG under MORE. The fight goes on while you dig.',
      `Find the stairs in each layer, plus scraps, essence and gear. Picks refill every ${formatNumber(PICK_REGEN_MS / 1000)} seconds up to ${formatNumber(PICK_CAP)}.`,
    ],
    tab: 'DIG',
    due: (s) => s.lifetimePeakLevel >= DIG_UNLOCK_LEVEL,
    known: (s) => count(s, 'tiles_dug') > 0,
  },
  {
    id: 'arcade',
    title: 'THE ARCADE IS OPEN',
    lines: [
      `Short minigames that pay essence. Each costs a token; tokens refill 1 every ${formatNumber(TOKEN_REGEN_MS / 60_000)} minutes up to ${formatNumber(TOKEN_CAP)}.`,
      `A loss still pays, up to ${pct(LOSS_FLOOR)} of a win. More games open at levels ${joinLevels(laterGames)}.`,
    ],
    tab: 'ARCADE',
    due: (s) => s.lifetimePeakLevel >= ARCADE_UNLOCK_LEVEL,
    known: (s) => count(s, 'minigame_played') > 0,
  },
  {
    id: 'eclipse',
    title: 'THE ECLIPSE AWAITS',
    lines: [
      `This run reached level ${formatNumber(ECLIPSE_UNLOCK_LEVEL)}, so ECLIPSE (under MORE) can end it for Void Crystals. Deeper runs pay more.`,
      'You restart at level 1 without essence or upgrades. Gear, cards, companions and relics are kept.',
    ],
    tab: 'ECLIPSE',
    due: (s) => s.peakRunLevel >= ECLIPSE_UNLOCK_LEVEL,
    known: (s) => s.eclipseCount > 0,
  },
  {
    id: 'ruins',
    title: 'A COMPANION JOINS YOU',
    lines: [
      `Ember joins you and raises essence earned. It gains ${formatNumber(PET_XP_PER_KILL)} XP per kill and evolves at level ${formatNumber(evolveAt)}. Meet it in BEAST, under MORE.`,
      `Feed it boss cards in CARDS to grow faster. Bosses here can also drop relics (${pct(RELIC_DROP_CHANCE)} each).`,
    ],
    tab: 'PETS',
    due: (s) => s.relicsAwakened,
  },
  {
    id: 'relic',
    title: 'YOU FOUND A RELIC',
    lines: [
      'A relic is one permanent power. Attune it in RELICS, under MORE.',
      'Only one works at a time; swapping is always free.',
    ],
    tab: 'RELICS',
    due: (s) => s.relics.length > 0,
    known: (s) => s.activeRelicId !== null,
  },
  {
    id: 'powers',
    title: 'ASCENDANT POWERS',
    lines: [
      'Void Crystals buy permanent Ascendant Powers in ECLIPSE, under MORE.',
      'Some powers need another first; the tree shows what each one needs.',
    ],
    tab: 'ECLIPSE',
    due: (s) => s.eclipseCount > 0 || SKILLS.some((k) => skillBlocker(s, k.id) === null),
    known: (s) => count(s, 'skills_bought') > 0,
  },
  {
    id: 'trails',
    title: 'TAP TRAILS',
    lines: [
      'You can afford a tap trail in BAZAAR, under MORE. Trails change how hits look, nothing else.',
      'Shards come from CODEX goals.',
    ],
    tab: 'SHOP',
    due: (s) => s.currencies.astral_shards >= cheapestTrail,
    known: (s) => s.shop.ownedCosmetics.length > 1,
  },
];

export const GUIDE_IDS = GUIDE.map((g) => g.id);

/** Something else owns the screen: a tip may not start now (it waits, it is never lost). */
export function isGuideBlocked(s: GameState): boolean {
  return (
    s.ui.pendingOffline !== null ||
    s.ui.worldUnlockModal !== null ||
    s.ui.activeRun !== null ||
    s.combat.mode === 'BOSS_FIGHT'
  );
}

/** Whether a tip still has something to teach: it is due, unseen, and not already learned. */
export function isGuidePending(s: GameState, step: GuideStep): boolean {
  return !s.tutorialsSeen[step.id] && step.due(s) && !step.known?.(s);
}

/** The tip to show next, or null. Ignores blocking; see isGuideBlocked. */
export function nextGuideStep(s: GameState): GuideStep | null {
  return GUIDE.find((g) => isGuidePending(s, g)) ?? null;
}

/** The tips the player has reached so far (seen, due or already learned), for the Guide in Settings. */
export function reachedGuideSteps(s: GameState): GuideStep[] {
  return GUIDE.filter((g) => s.tutorialsSeen[g.id] || g.due(s));
}

// ------------------------------------------------------------------ tabs

export const tabVisitKey = (tab: GuideTab) => `tab:${tab}`;
export const tabHelpKey = (tab: GuideTab) => `help:${tab}`;

/**
 * Tabs that just started to matter and have not been opened since: they wear a NEW marker
 * (and light the MORE dot) until the player looks.
 */
export function isTabNew(s: GameState, tab: GuideTab): boolean {
  if (s.tutorialsSeen[tabVisitKey(tab)]) return false;
  switch (tab) {
    case 'ARCADE':
      return s.lifetimePeakLevel >= ARCADE_UNLOCK_LEVEL;
    case 'DIG':
      return s.lifetimePeakLevel >= DIG_UNLOCK_LEVEL;
    case 'CARDS':
      return s.cards.length > 0;
    case 'PETS':
      return Object.keys(s.pets).length > 0;
    case 'RELICS':
      return s.relics.length > 0;
    case 'ECLIPSE':
      return isEclipseTabOpen(s);
    case 'SHOP':
      return s.currencies.astral_shards >= cheapestTrail;
    default:
      return false;
  }
}

/** ECLIPSE matters once a run can collapse, or once crystals can buy powers there. */
export function isEclipseTabOpen(s: GameState): boolean {
  return (
    s.peakRunLevel >= ECLIPSE_UNLOCK_LEVEL ||
    s.eclipseCount > 0 ||
    s.currencies.void_crystals > 0 ||
    Object.keys(s.skills).length > 0
  );
}

interface TabHelp {
  title: string;
  lines: string[];
}

/** The "how it works" card of each tab: shown on the first visit, and again from its ? button. */
export const TAB_HELP: Record<GuideTab, TabHelp> = {
  UPGRADES: {
    title: 'HOW UPGRADES WORK',
    lines: [
      'Essence buys upgrades that make every hit stronger. Prices rise with each level.',
      'x1, x10 and x25 buy that many; MAX buys all you can afford. An Eclipse resets upgrades, but its powers are permanent.',
    ],
  },
  GEAR: {
    title: 'HOW ARMOR WORKS',
    lines: [
      'Six slots. Tap a tile or stored item to see its stats and EQUIP it. Rarity pips add stat lines.',
      `Salvage spares for Void Scraps and forge a new item. From level ${formatNumber(WORLD_THREE_FIRST_LEVEL)} you can temper items. Gear is kept through an Eclipse.`,
    ],
  },
  JOURNAL: {
    title: 'HOW THE CODEX WORKS',
    lines: [
      'CHAIN is the path through the game. DAILY gives four new goals a day.',
      'FEATS are lifetime milestones. Tap CLAIM to collect rewards; a ! on CODEX means one is ready.',
    ],
  },
  CARDS: {
    title: 'HOW CARDS WORK',
    lines: [
      'Every boss drops a card; rarer cards are stronger.',
      `An active companion absorbs cards for XP and a permanent bonus, up to +${pct(PET_ABSORB_CAP)} in all. You keep ${formatNumber(CARD_COLLECTION_CAP)} cards; the oldest goes first.`,
    ],
  },
  PETS: {
    title: 'HOW COMPANIONS WORK',
    lines: [
      `Companions awaken in the Frozen Ruins (level ${formatNumber(WORLD_TWO_FIRST_LEVEL)}). The active one gains ${formatNumber(PET_XP_PER_KILL)} XP per kill and evolves at level ${formatNumber(evolveAt)}.`,
      `Only the active companion gives its bonus; switching is free. Bosses from the Frozen Ruins on have a ${pct(FROSTLING_DROP_CHANCE)} chance to bring a second companion.`,
    ],
  },
  DIG: {
    title: 'HOW THE DIG WORKS',
    lines: [
      'Tap a tile to dig. The number is how many steps away the stairs are, along rows and columns.',
      'Go down on finding the stairs, or dig more for scraps first. Each layer hides essence, picks and a gear chest. Depth is kept through an Eclipse.',
    ],
  },
  RELICS: {
    title: 'HOW RELICS WORK',
    lines: [
      `Bosses in the Frozen Ruins and beyond have a ${pct(RELIC_DROP_CHANCE)} chance to drop a relic you lack.`,
      'Each relic is one permanent power. Attune one at a time; swapping is free.',
    ],
  },
  ECLIPSE: {
    title: 'HOW THE ECLIPSE WORKS',
    lines: [
      `From level ${formatNumber(ECLIPSE_UNLOCK_LEVEL)} in a run, collapse it for Void Crystals; deeper runs pay more.`,
      'It resets essence, upgrades and level. Gear, cards, companions, relics and powers are kept.',
      'Spend crystals on Ascendant Powers: permanent bonuses for every later run.',
    ],
  },
  ARCADE: {
    title: 'HOW THE ARCADE WORKS',
    lines: [
      `Each game costs a token; tokens refill 1 every ${formatNumber(TOKEN_REGEN_MS / 60_000)} minutes up to ${formatNumber(TOKEN_CAP)}, even while closed.`,
      `Payouts follow your essence rate and skill; a loss still pays up to ${pct(LOSS_FLOOR)} of a win. QUIT forfeits the run and token.`,
    ],
  },
  SHOP: {
    title: 'HOW THE BAZAAR WORKS',
    lines: [
      'Bonus offers are optional videos with a daily limit. Skipping costs nothing.',
      'Tap trails only change how hits look. They cost Astral Shards from CODEX goals.',
    ],
  },
};
