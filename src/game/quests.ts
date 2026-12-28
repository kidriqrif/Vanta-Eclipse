import { PETS, QUESTS } from '../data/definitions';
import type { OwnedPet, QuestDefinition } from '../types/game';
import { ARCADE_UNLOCK_LEVEL, type GameState } from './state';
import { PET_ABSORB_CAP, petLevelFromXp } from './stats';

/**
 * Current progress toward a quest. This is the single definition used by the claim logic,
 * the Journal and the navigation badge, so what the player sees is what they can claim.
 */
export function getQuestProgress(state: GameState, quest: QuestDefinition): number {
  if (quest.kind === 'DAILY') return state.quests.daily.counters[quest.metric] || 0;
  switch (quest.metric) {
    case 'enemy_level':
      return state.lifetimePeakLevel;
    case 'dig_depth':
      return state.dig.depth;
    case 'relics_owned':
      return state.relics.length;
    case 'pets_owned':
      return Object.keys(state.pets).length;
    case 'skills_bought':
      return Object.values(state.skills).reduce((a, b) => a + (b || 0), 0);
    default:
      return state.quests.counters[quest.metric] || 0;
  }
}

export function isQuestClaimed(state: GameState, quest: QuestDefinition): boolean {
  return quest.kind === 'DAILY'
    ? state.quests.daily.claimed.includes(quest.id)
    : state.quests.claimed.includes(quest.id);
}

/** A chain quest stays locked until the one before it has been claimed. */
export function isQuestLocked(state: GameState, quest: QuestDefinition): boolean {
  return !!quest.prereqId && !state.quests.claimed.includes(quest.prereqId);
}

function isQuestActive(state: GameState, quest: QuestDefinition): boolean {
  return quest.kind !== 'DAILY' || state.quests.daily.ids.includes(quest.id);
}

export function canClaimQuest(state: GameState, quest: QuestDefinition): boolean {
  return (
    isQuestActive(state, quest) &&
    !isQuestClaimed(state, quest) &&
    !isQuestLocked(state, quest) &&
    getQuestProgress(state, quest) >= quest.targetValue
  );
}

/** A pet at its top level with the full card bonus gains nothing more from a card. */
export function canPetAbsorb(petId: string, pet: OwnedPet): boolean {
  const def = PETS.find((p) => p.id === petId);
  return !def || petLevelFromXp(petId, pet.xp) < def.maxLevel || (pet.absorbed || 0) < PET_ABSORB_CAP;
}

function isDailyPossible(state: GameState, quest: QuestDefinition): boolean {
  switch (quest.metric) {
    case 'daily_minigame_played':
    case 'daily_minigame_wins':
      return state.lifetimePeakLevel >= ARCADE_UNLOCK_LEVEL;
    case 'daily_cards_absorbed':
      return Object.entries(state.pets).some(([id, pet]) => canPetAbsorb(id, pet));
    default:
      return true;
  }
}

/**
 * The date alone picks the day's set. A daily this player cannot finish becomes the upgrades
 * daily, which anyone can do. It never goes the other way, so an unlock during the day changes
 * nothing, and a daily that is finished or claimed always stays. Mutates a draft.
 */
export function replaceImpossibleDailies(draft: GameState): void {
  for (const quest of activeDailies(draft)) {
    const done = isQuestClaimed(draft, quest) || getQuestProgress(draft, quest) >= quest.targetValue;
    if (done || isDailyPossible(draft, quest)) continue;
    const daily = draft.quests.daily;
    daily.ids = [...new Set(daily.ids.map((id) => (id === quest.id ? 'd_shopper' : id)))];
  }
}

export function activeDailies(state: GameState): QuestDefinition[] {
  return QUESTS.filter((q) => q.kind === 'DAILY' && state.quests.daily.ids.includes(q.id));
}

/** The all-clear unlocks once every one of today's dailies has been claimed. */
export function canClaimAllClear(state: GameState): boolean {
  const dailies = activeDailies(state);
  return (
    !state.quests.daily.allClearClaimed &&
    dailies.length > 0 &&
    dailies.every((q) => state.quests.daily.claimed.includes(q.id))
  );
}

export function hasClaimableQuest(state: GameState): boolean {
  return QUESTS.some((q) => canClaimQuest(state, q)) || canClaimAllClear(state);
}

/** Adds to a lifetime counter and to today's matching daily counter. Mutates a draft. */
export function bumpCounter(draft: GameState, metric: string, amount = 1): void {
  if (!(amount > 0)) return;
  draft.quests.counters[metric] = (draft.quests.counters[metric] || 0) + amount;
  const dailyKey = `daily_${metric}`;
  draft.quests.daily.counters[dailyKey] = (draft.quests.daily.counters[dailyKey] || 0) + amount;
}
