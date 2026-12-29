import { App as CapApp } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  AdMob,
  AdmobConsentStatus,
  BannerAdPluginEvents,
  BannerAdPosition,
  BannerAdSize,
  RewardAdPluginEvents,
} from '@capacitor-community/admob';
import { ADMOB } from '../config/monetization';

export type RewardedOutcome = 'rewarded' | 'dismissed' | 'failed' | 'unavailable' | 'busy';

type Listener = () => void;

const BANNER_RETRY_MIN_MS = 30_000;
const BANNER_RETRY_MAX_MS = 5 * 60_000;
/**
 * AdMob's adaptive-banner height in CSS px, estimated until it reports the real one: 50 per 320 of
 * width, at least 50, at most 90 or 15% of the screen height.
 */
const estimateBannerHeight = () => Math.round(Math.max(50, Math.min(window.innerWidth * (50 / 320), 90, window.screen.height * 0.15)));
/** AdMob's plugin says a banner is removed just before it is, and a show in that gap would reuse the old one. */
const BANNER_TURN_MS = 500;
/** How long a rewarded ad may take to load, and then to appear, before the offer gives up. */
const REWARDED_START_TIMEOUT_MS = 60_000;
/** The game is back in front this long and AdMob still has not said the ad closed: it is over. */
const REWARDED_RETURN_GRACE_MS = 3000;

/**
 * AdMob, wrapped so the game never talks to the plugin directly.
 *
 * Order on Android: UMP consent (shows Google's form where the law requires it) → initialize, only
 * if consent allows ads, because the SDK may preload ads as it starts → request ads. Every
 * offer is opt-in and rewarded; nothing is interstitial.
 * On the web there is no ad network: offers are unavailable, except that a dev build
 * (npm run dev) simulates a watch so the flows can be tested in a browser.
 */
class AdsService {
  private initPromise: Promise<void> | null = null;
  /** True once consent has been answered (even if it denied ads); a failed start-up stays false and is retried. */
  private ready = false;
  private listenersAdded = false;
  private sdkStarted = false;
  /** Consent allows ads and the SDK is running. */
  private canRequestAds = false;
  private privacyOptionsRequired = false;
  private rewardedBusy = false;
  /** What the game wants (banner on unless Remove Ads); a hide always wins over a show in flight. */
  private bannerWanted = false;
  private bannerShowing: Promise<void> | null = null;
  private bannerVisible = false;
  private bannerHeight = 0;
  private bannerRetry: ReturnType<typeof setTimeout> | null = null;
  private bannerRetryMs = BANNER_RETRY_MIN_MS;
  private listeners = new Set<Listener>();

  readonly isNative = Capacitor.isNativePlatform();

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private notify() {
    this.listeners.forEach((l) => l());
  }

  /**
   * Height in CSS px kept free for the banner. It stays reserved while a failed banner waits to retry:
   * otherwise every retry would move the tab bar under the player's finger.
   */
  getBannerHeight(): number {
    return this.bannerWanted ? this.bannerHeight : 0;
  }

  isPrivacyOptionsRequired(): boolean {
    return this.privacyOptionsRequired;
  }

  /** Whether a rewarded offer can be attempted right now on this platform. */
  canOfferRewarded(): boolean {
    return (this.isNative && this.canRequestAds) || (!this.isNative && import.meta.env.DEV);
  }

  /**
   * Starts AdMob and asks for consent. Safe to call repeatedly: a start-up that failed (for
   * example offline at launch) is retried on the next call, which the provider makes on resume.
   */
  init(): Promise<void> {
    if (this.ready || !this.isNative) return Promise.resolve();
    if (!this.initPromise) {
      this.initPromise = this.doInit().finally(() => {
        this.initPromise = null;
      });
    }
    return this.initPromise;
  }

  private async doInit() {
    try {
      if (!this.listenersAdded) {
        this.listenersAdded = true;
        await AdMob.addListener(BannerAdPluginEvents.SizeChanged, (size) => {
          this.bannerHeight = size.height || this.bannerHeight;
          this.notify();
        });
        await AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
          this.bannerRetryMs = BANNER_RETRY_MIN_MS;
        });
        // A no-fill destroys the native view; schedule a retry instead of giving up for the session.
        await AdMob.addListener(BannerAdPluginEvents.FailedToLoad, () => {
          this.bannerVisible = false;
          this.scheduleBannerRetry();
        });
        window.screen.orientation.addEventListener('change', () => void this.remakeBanner());
      }
      let info = await AdMob.requestConsentInfo();
      if (!info.canRequestAds && info.isConsentFormAvailable && info.status === AdmobConsentStatus.REQUIRED) {
        info = { ...info, ...(await AdMob.showConsentForm()) };
      }
      // The enum is not re-exported from the package root; its value is the string 'REQUIRED'.
      this.privacyOptionsRequired = String(info.privacyOptionsRequirementStatus) === 'REQUIRED';
      await this.applyConsent(info.canRequestAds);
      this.ready = true;
    } catch (err) {
      console.warn('AdMob start-up failed; it will be retried', err);
      this.canRequestAds = false;
    }
    this.notify();
    if (this.ready && this.bannerWanted) void this.showBanner();
  }

  /** Starts the SDK the first time consent allows ads: at launch, or later from the privacy options. */
  private async applyConsent(canRequest: boolean) {
    if (canRequest && !this.sdkStarted) {
      await AdMob.initialize({ initializeForTesting: ADMOB.isTesting });
      this.sdkStarted = true;
    }
    this.canRequestAds = canRequest;
  }

  /** Lets the player revisit their consent choice (required by UMP where it applies). */
  async showPrivacyOptions(): Promise<void> {
    if (!this.isNative) return;
    try {
      await AdMob.showPrivacyOptionsForm();
      await this.applyConsent((await AdMob.requestConsentInfo()).canRequestAds);
      this.notify();
      if (this.canRequestAds && this.bannerWanted) void this.showBanner();
    } catch (err) {
      console.warn('Privacy options form failed', err);
    }
  }

  private showBannerIn(ms: number) {
    this.bannerRetry = setTimeout(() => {
      this.bannerRetry = null;
      if (this.bannerWanted) void this.showBanner();
    }, ms);
  }

  private scheduleBannerRetry() {
    if (!this.bannerWanted || this.bannerRetry) return;
    this.showBannerIn(this.bannerRetryMs);
    this.bannerRetryMs = Math.min(this.bannerRetryMs * 2, BANNER_RETRY_MAX_MS);
  }

  showBanner(): Promise<void> {
    this.bannerWanted = true;
    if (!this.bannerShowing) {
      this.bannerShowing = this.doShowBanner().finally(() => {
        this.bannerShowing = null;
      });
    }
    return this.bannerShowing;
  }

  private async doShowBanner() {
    await this.init();
    if (!this.bannerWanted || !this.isNative || !this.canRequestAds || this.bannerVisible) return;
    if (!this.bannerHeight) {
      this.bannerHeight = estimateBannerHeight();
      this.notify();
    }
    try {
      await AdMob.showBanner({
        adId: ADMOB.bannerAdUnitId,
        adSize: BannerAdSize.ADAPTIVE_BANNER,
        position: BannerAdPosition.BOTTOM_CENTER,
        margin: 0,
        isTesting: ADMOB.isTesting,
      });
      if (!this.bannerWanted) {
        // Remove Ads arrived while the banner was loading: take it straight down again.
        await AdMob.removeBanner().catch(() => undefined);
        return;
      }
      this.bannerVisible = true;
    } catch (err) {
      console.warn('Banner failed to show', err);
      this.scheduleBannerRetry();
    }
    this.notify();
  }

  /** A banner keeps the width it was made with, so a turned tablet needs a new one. */
  private async remakeBanner() {
    if (this.bannerShowing) await this.bannerShowing;
    if (!this.bannerVisible) return;
    this.bannerVisible = false;
    await AdMob.removeBanner().catch(() => undefined);
    if (this.bannerWanted && !this.bannerRetry) this.showBannerIn(BANNER_TURN_MS);
  }

  async hideBanner(): Promise<void> {
    this.bannerWanted = false;
    this.notify();
    if (this.bannerRetry) {
      clearTimeout(this.bannerRetry);
      this.bannerRetry = null;
    }
    // Let a show in flight finish first; it sees bannerWanted=false and removes itself.
    if (this.bannerShowing) await this.bannerShowing;
    if (!this.isNative || !this.bannerVisible) return;
    this.bannerVisible = false;
    try {
      await AdMob.removeBanner();
    } catch {
      // already gone
    }
  }

  /**
   * Shows one rewarded video. Resolves 'rewarded' only when AdMob confirms the reward —
   * the caller grants the bonus then, and never before.
   */
  async showRewarded(): Promise<RewardedOutcome> {
    if (this.rewardedBusy) return 'busy';
    if (!this.isNative) {
      if (!import.meta.env.DEV) return 'unavailable';
      this.rewardedBusy = true;
      await new Promise((r) => setTimeout(r, 1200));
      this.rewardedBusy = false;
      return 'rewarded';
    }
    await this.init();
    if (!this.canRequestAds) return 'unavailable';

    this.rewardedBusy = true;
    const handles: Promise<PluginListenerHandle>[] = [];
    try {
      return await new Promise<RewardedOutcome>((resolve) => {
        let rewarded = false;
        let shown = false;
        let settled = false;
        const settle = (otherwise: 'dismissed' | 'failed') => {
          settled = true;
          clearTimeout(watchdog);
          resolve(rewarded ? 'rewarded' : otherwise);
        };
        // Guards only against an ad that never starts. Once it is on screen the player may leave to
        // the store and come back minutes later; the listeners below end it then.
        const giveUpLater = () => setTimeout(() => settle('failed'), REWARDED_START_TIMEOUT_MS);
        let watchdog = giveUpLater();
        handles.push(
          AdMob.addListener(RewardAdPluginEvents.Showed, () => {
            shown = true;
            clearTimeout(watchdog);
          }),
          AdMob.addListener(RewardAdPluginEvents.Rewarded, () => {
            rewarded = true;
          }),
          // The reward event can land just after the dismiss on some devices.
          AdMob.addListener(RewardAdPluginEvents.Dismissed, () => void setTimeout(() => settle('dismissed'), 400)),
          AdMob.addListener(RewardAdPluginEvents.FailedToShow, () => settle('failed')),
          // The ad sits above the game's activity, so the game resumes only once the ad is gone. Android
          // can close it with no Dismissed event (the game reopened from its icon, singleTask).
          CapApp.addListener('resume', () => {
            if (shown) setTimeout(() => settle('dismissed'), REWARDED_RETURN_GRACE_MS);
          }),
        );
        AdMob.prepareRewardVideoAd({ adId: ADMOB.rewardedAdUnitId, isTesting: ADMOB.isTesting })
          .then(async () => {
            if (settled) return; // loaded after the offer gave up: never show it
            clearTimeout(watchdog); // a slow load must not end the offer just as the ad appears
            watchdog = giveUpLater();
            await AdMob.showRewardVideoAd(); // resolves with the reward
            rewarded = true;
          })
          .catch((err) => {
            console.warn('Rewarded ad failed', err);
            settle('failed');
          });
      });
    } finally {
      this.rewardedBusy = false;
      for (const h of handles) h.then((x) => x.remove()).catch(() => undefined);
    }
  }
}

export const ads = new AdsService();
