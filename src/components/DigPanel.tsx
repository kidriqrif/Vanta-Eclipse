import React, { useState } from 'react';
import { ChevronsDown, Gem, Hammer, Lock, Package, Pickaxe, type LucideIcon } from 'lucide-react';
import { DIG_COLS, DIG_TILES, stepsToStairs } from '../game/dig';
import type { ActionResult } from '../game/actions';
import { DIG_UNLOCK_LEVEL, PICK_CAP, PICK_REGEN_MS, type DigFind, type GameState } from '../game/state';
import { useDispatch, useGameState, useNow } from '../hooks/useGame';
import { formatNumber } from '../utils/numberFormat';
import { PanelHeader, TabBody } from './ui';

const selectDig = (s: GameState) => s.dig;
const selectOpen = (s: GameState) => s.lifetimePeakLevel >= DIG_UNLOCK_LEVEL;

const FINDS: Record<DigFind, { name: string; icon: LucideIcon | null; tone: string }> = {
  stone: { name: 'stone', icon: null, tone: 'text-dim border-line' },
  scraps: { name: 'scraps', icon: Hammer, tone: 'text-gold border-gold/50' },
  essence: { name: 'essence', icon: Gem, tone: 'text-neon border-neon/50' },
  picks: { name: 'spare picks', icon: Pickaxe, tone: 'text-toxic border-toxic/50' },
  chest: { name: 'a chest', icon: Package, tone: 'text-purple border-purple/60' },
  stairs: { name: 'the stairs', icon: ChevronsDown, tone: 'text-abyss bg-gold border-gold' },
};

function describe(res: ActionResult): string {
  switch (res.find) {
    case 'scraps':
      return `+${formatNumber(res.value ?? 0)} scraps.`;
    case 'essence':
      return `+${formatNumber(res.value ?? 0)} essence.`;
    case 'picks':
      return `+${formatNumber(res.value ?? 0)} picks.`;
    case 'chest':
      return 'A chest! The gear is in ARMOR.';
    case 'stairs':
      return 'The stairs! Tap them to go down.';
    default:
      return res.ok ? 'Only stone.' : 'Nothing to dig there.';
  }
}

/** Counts down on its own, so the board does not render every second. */
const NextPick: React.FC<{ anchor: number }> = ({ anchor }) => {
  const now = useNow();
  return <>{formatNumber(Math.max(1, Math.ceil((anchor + PICK_REGEN_MS - now) / 1000)))}s</>;
};

/** The DIG tab: a small game for the waits. The fight above it goes on. */
export const DigPanel: React.FC = () => {
  const dispatch = useDispatch();
  const dig = useGameState(selectDig);
  const open = useGameState(selectOpen);
  const [message, setMessage] = useState('Dig. Numbers count the steps to the stairs.');

  const found = dig.tiles.some((t) => t.find === 'stairs' && t.dug);
  const empty = dig.picks < 1;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <PanelHeader
        icon={<Pickaxe size={16} className="text-gold" aria-hidden />}
        tone="gold"
        title={open ? `Depth ${formatNumber(dig.depth)}` : 'Dig'}
        subtitle={
          open ? (
            <span className="block whitespace-normal text-ink" aria-live="polite">
              {empty && !found ? 'Out of picks. They refill on their own.' : message}
            </span>
          ) : (
            `Locked until level ${formatNumber(DIG_UNLOCK_LEVEL)}.`
          )
        }
        right={
          open ? (
            <div className="flex flex-col items-end leading-tight">
              <span className="text-xs font-mono-code font-bold text-gold">
                {formatNumber(dig.picks)} / {formatNumber(PICK_CAP)} <span className="text-[9px] font-tech font-normal text-dim">PICKS</span>
              </span>
              <span className="text-[9px] font-tech text-dim">
                {dig.picks >= PICK_CAP ? 'Full' : <>next in <NextPick anchor={dig.regenAnchor} /></>}
              </span>
            </div>
          ) : undefined
        }
      />

      <TabBody className="!gap-1.5 !p-1.5">
        {!open ? (
          <div className="bg-panel border border-line p-4 flex flex-col items-center gap-2 text-center">
            <Lock size={22} className="text-gold" aria-hidden />
            <p className="text-[11px] font-tech text-ink leading-snug">
              Reach level {formatNumber(DIG_UNLOCK_LEVEL)} to dig for scraps, essence and gear while the fight goes on.
            </p>
          </div>
        ) : (
          <div key={dig.depth} className="animate-fade-in grid grid-cols-6 gap-1" role="group" aria-label={`Layer ${formatNumber(dig.depth)}`}>
            {Array.from({ length: DIG_TILES }, (_, i) => {
              const tile = dig.tiles[i];
              const where = `Row ${Math.floor(i / DIG_COLS) + 1}, column ${(i % DIG_COLS) + 1}`;
              if (!tile?.dug) {
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={empty}
                    aria-label={`${where}: dig`}
                    onClick={() => setMessage(describe(dispatch({ type: 'DIG_TILE', index: i })))}
                    className="h-8 bg-active border border-line border-b-2 transition-colors hover:border-gold/60 active:bg-abyss disabled:opacity-50"
                  />
                );
              }
              const { name, icon: Icon, tone } = FINDS[tile.find];
              if (tile.find === 'stairs') {
                return (
                  <button
                    key={i}
                    type="button"
                    aria-label={`${where}: the stairs, go down`}
                    onClick={() => {
                      if (dispatch({ type: 'DIG_DESCEND' }).ok) setMessage('A fresh layer.');
                    }}
                    className={`h-8 border flex items-center justify-center active:translate-y-px ${tone}`}
                  >
                    <ChevronsDown size={18} aria-hidden />
                  </button>
                );
              }
              const steps = stepsToStairs(dig.tiles, i);
              return (
                <div
                  key={i}
                  role="img"
                  aria-label={`${where}: ${name}${steps > 0 ? `, ${steps} from the stairs` : ''}`}
                  className={`h-8 bg-abyss border flex items-center justify-center gap-1 text-xs font-mono-code font-bold ${tone}`}
                >
                  {Icon && <Icon size={12} aria-hidden />}
                  {steps > 0 && <span className="text-ink">{formatNumber(steps)}</span>}
                </div>
              );
            })}
          </div>
        )}
      </TabBody>
    </div>
  );
};
