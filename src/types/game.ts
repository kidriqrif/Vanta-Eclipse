export type CurrencyType = 'essence' | 'void_crystals' | 'astral_shards' | 'void_scraps';

export interface EnemyDefinition {
  displayName: string;
  texture: string;
  hpMultiplier: number;
  viewScale?: number;
}

export interface WorldDefinition {
  id: string;
  displayName: string;
  firstLevel: number;
  enemyIds: string[];
  bossIds: string[];
  essenceMultiplier: number;
}

export interface UpgradeDefinition {
  id: string;
  displayName: string;
  stat: string;
  modifierType: 'ADDITIVE' | 'PERCENT';
  valuePerLevel: number;
  displayAsPercent: boolean;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
}

/** 0 Common, 1 Rare, 2 Epic, 3 Legendary, 4 Mythic. The affix count is rarity + 1. */
export type ItemRarity = 0 | 1 | 2 | 3 | 4;

export interface SlotDefinition {
  id: string;
  displayName: string;
}

export interface AffixDefinition {
  stat: string;
  label: string;
  /** For the one-line key stat on gear tiles ("+14 TAP"). */
  short: string;
  isPercent: boolean;
  minValue: number;
  maxValue: number;
}

export interface Item {
  id: number;
  slot: string;
  rarity: ItemRarity;
  itemLevel: number;
  affixes: Record<string, number>;
  seen?: boolean;
}

/** A boss-card tier. Its colour is a theme token by name, in CardsCollection, not data. */
export interface CardRarityDefinition {
  id: string;
  displayName: string;
  potency: number;
  dropWeight: number;
}

export interface Card {
  id: number;
  bossId: string;
  bossName: string;
  rarity: string;
  level: number;
  power: number; // Pet XP
  vigor: number; // Permanent Pet Bonus
  obtainedAt: number;
}

export interface RelicDefinition {
  id: string;
  displayName: string;
  sigil: string;
  effectId: string;
  effectValue: number;
  effectDescription: string;
  flavor: string;
}

export interface OwnedRelic {
  id: string;
  seen: boolean;
}

/** A gear rarity. Its colour is the theme token r0–r4 at the same index (src/index.css), not data. */
export interface RarityDefinition {
  displayName: string;
  salvageYield: number;
  /** Scraps to raise an item to the next rarity; 0 for the top one. */
  temperCost: number;
}

export interface PetDefinition {
  id: string;
  stageNames: string[];
  stageSprites: string[];
  evolutionLevels: number[];
  bonusStat: string;
  bonusPerLevel: number;
  maxLevel: number;
}

export interface OwnedPet {
  xp: number;
  seen: boolean;
  absorbed: number;
}

export interface SkillNodeDefinition {
  id: string;
  branch: 'Fortune' | 'Ascendance' | 'Automation' | 'Might';
  displayName: string;
  effectStat: string;
  valuePerLevel: number;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  /** The skill that must be at level 1 or more first. */
  prereqId?: string;
}

export interface MinigameDefinition {
  id: string;
  displayName: string;
  description: string;
  icon: string;
  unlockLevel: number;
  rewardSeconds: number;
  tokenCost: number;
  /** Direction of the best-score record: true when a smaller score is better (moves, ms). */
  lowerIsBetter: boolean;
  /** What the score measures, shown next to the record ("moves", "ms"). */
  scoreUnit: string;
}

type QuestKind = 'CHAIN' | 'DAILY' | 'ACHIEVEMENT';

export interface QuestDefinition {
  id: string;
  displayName: string;
  description: string;
  kind: QuestKind;
  metric: string;
  targetValue: number;
  rewardKind: 'ESSENCE' | 'TOKENS' | 'CRYSTALS' | 'SHARDS';
  rewardAmount: number;
  prereqId?: string;
  category?: 'COMBAT' | 'BOSS' | 'STRIKE' | 'RESOURCE' | 'ARCADE' | 'FORGE';
}

export interface ShopProductDefinition {
  id: string;
  /** Google Play product id. Prices come from the store at runtime, never from here. */
  storeId: string;
  displayName: string;
  description: string;
  /** Consumables (shard packs) can be bought repeatedly; entitlements cannot. */
  consumable: boolean;
  crystals?: number;
  tokens?: number;
  cosmeticId?: string;
  shards?: number;
}

export interface CosmeticDefinition {
  id: string;
  displayName: string;
  /** A #rrggbb colour. */
  trailColor: string;
  shardPrice: number;
}

export interface AdPlacementDefinition {
  id: string;
  displayName: string;
  description: string;
  rewardKind: 'ESSENCE' | 'TOKEN' | 'OFFLINE_DOUBLE';
  rewardAmount: number;
  dailyCap: number;
  contextual?: boolean;
}

export interface GameSettings {
  sfxVolume: number;
  bgmVolume: number;
  sfxMuted: boolean;
  bgmMuted: boolean;
  hapticsEnabled: boolean;
  damageNumbers: boolean;
  screenShake: boolean;
}
