import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GameProvider } from './context/GameProvider';
import { isTabNew, tabVisitKey } from './game/guide';
import type { GameState } from './game/state';
import { useDispatch, useGameState } from './hooks/useGame';
import { useBackHandler } from './hooks/useBackHandler';
import { useArcadeOverlayOpen } from './hooks/useArcadeOverlay';
import { useReviewPrompt } from './hooks/useReviewPrompt';
import { usePanelSprings } from './hooks/usePanelSprings';
import { Header } from './components/Header';
import { CombatArena } from './components/CombatArena';
import { UpgradeShop } from './components/UpgradeShop';
import { GearPanel } from './components/GearPanel';
import { CardsCollection } from './components/CardsCollection';
import { PetsPanel } from './components/PetsPanel';
import { RelicsPanel } from './components/RelicsPanel';
import { EclipsePanel } from './components/EclipsePanel';
import { DigPanel } from './components/DigPanel';
import { ArcadeHub } from './components/ArcadeHub';
import { JournalPanel, preferCodexSection } from './components/JournalPanel';
import { ShopPanel } from './components/ShopPanel';
import { NavigationTabs, type TabType } from './components/NavigationTabs';
import { BannerSlot } from './components/BannerSlot';
import { SettingsModal } from './components/SettingsModal';
import { NoAdsModal } from './components/NoAdsModal';
import { OfflineRewardsModal } from './components/OfflineRewardsModal';
import { WorldUnlockModal } from './components/WorldUnlockModal';
import { OnboardingManager } from './components/OnboardingManager';
import { ToastHost } from './components/ToastHost';
import { EclipseOverlay } from './components/EclipseOverlay';
import { GuideBar } from './components/GuideBar';
import { Ticker } from './components/Ticker';

const HOME_TAB: TabType = 'UPGRADES';

const TABS: Record<TabType, React.FC> = {
  UPGRADES: UpgradeShop,
  GEAR: GearPanel,
  JOURNAL: JournalPanel,
  CARDS: CardsCollection,
  PETS: PetsPanel,
  RELICS: RelicsPanel,
  ECLIPSE: EclipsePanel,
  ARCADE: ArcadeHub,
  DIG: DigPanel,
  SHOP: ShopPanel,
};

const GameShell: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabType>(HOME_TAB);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [noAdsOpen, setNoAdsOpen] = useState(false);
  /** Bumped to remount the open tab, so a link into it lands where it points even when it is already open. */
  const [deckKey, setDeckKey] = useState(0);
  const openShop = () => {
    setNoAdsOpen(false);
    setActiveTab('SHOP');
  };
  // The goal strip opens CODEX on its CHAIN page, even when CODEX is already open on another page.
  const openGoal = () => {
    preferCodexSection('CHAIN');
    setActiveTab('JOURNAL');
    setDeckKey((k) => k + 1);
  };

  // Android back: from any other tab, back returns home; from home it minimizes the app.
  usePanelSprings();
  useBackHandler(activeTab !== HOME_TAB, () => setActiveTab(HOME_TAB));

  // Looking at a tab clears its NEW marker. A visit before the tab matters marks nothing, so a tab
  // opened early still wears NEW when it unlocks.
  const dispatch = useDispatch();
  const activeTabNew = useGameState(useCallback((s: GameState) => isTabNew(s, activeTab), [activeTab]));
  useEffect(() => {
    if (activeTabNew) dispatch({ type: 'MARK_TUTORIAL_SEEN', id: tabVisitKey(activeTab) });
  }, [activeTabNew, activeTab, dispatch]);

  // While a minigame covers the screen, nothing underneath can be focused or clicked, so keyboard
  // focus can never wander into the nav and switch tabs out from under a running game.
  const arcadeOpen = useArcadeOverlayOpen();
  const shellRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shellRef.current) shellRef.current.inert = arcadeOpen;
  }, [arcadeOpen]);

  useReviewPrompt();

  const ActivePanel = TABS[activeTab];

  return (
    // The native frame: fills the screen, never scrolling, inside the cutout and gesture-bar insets.
    // Absolute, not fixed (like #root): a fixed frame is its own stacking context, and dialogs
    // portaled to the body would then cover the toasts and the full-screen overlays inside it.
    <div ref={shellRef} className="absolute inset-0 overflow-hidden select-none bg-abyss text-ink flex justify-center font-tech safe-top safe-bottom safe-x">
      <div className="relative w-full max-w-md wide:max-w-none h-full flex flex-col bg-void sm:border-x-2 sm:border-line">
        {/* Three fixed zones: the arena (45%), the data ticker (5%) and the tab deck (50%).
            On a tablet held sideways the deck moves to the right of the other two. */}
        <div className="flex-1 min-h-0 grid grid-cols-1 grid-rows-[minmax(0,45fr)_minmax(36px,5fr)_minmax(0,50fr)] wide:grid-cols-[minmax(0,1fr)_28rem] wide:grid-rows-[minmax(0,1fr)_48px]">
          <section aria-label="Arena" className="min-h-0 flex flex-col">
            <Header onOpenSettings={() => setSettingsOpen(true)} onOpenNoAds={() => setNoAdsOpen(true)} />
            <CombatArena />
          </section>
          <Ticker />
          <section aria-label="Tabs" className="min-h-0 flex flex-col bg-void wide:col-start-2 wide:row-start-1 wide:row-span-2 wide:border-l-2 wide:border-line">
            <GuideBar tab={activeTab} onOpenGoal={openGoal} />
            {/* Only the active tab's body scrolls; containment keeps its redraws in here. Not on the
                section: it would clip the MORE menu, which opens upward past the deck. */}
            <main className="flex-1 min-h-0 flex flex-col overflow-hidden [contain:layout_paint]">
              <ActivePanel key={`${activeTab}:${deckKey}`} />
            </main>
            <NavigationTabs activeTab={activeTab} onSelectTab={setActiveTab} />
          </section>
        </div>
        <BannerSlot />

        <ToastHost />
        {/* Dialogs portal to the body, so the one opened last draws on top AND is the one the
            Android back button closes. */}
        {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
        <NoAdsModal isOpen={noAdsOpen} onClose={() => setNoAdsOpen(false)} onOpenShop={openShop} />
        <OfflineRewardsModal />
        <WorldUnlockModal />
        <OnboardingManager onOpenTab={setActiveTab} paused={settingsOpen || noAdsOpen} />
        <EclipseOverlay />
      </div>
    </div>
  );
};

export default function App() {
  return (
    <GameProvider>
      <GameShell />
    </GameProvider>
  );
}
