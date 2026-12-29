import { Capacitor, registerPlugin } from '@capacitor/core';

interface AppReviewPlugin {
  /** Opens the Play in-app review flow. Whether a card shows is up to Google. */
  requestReview(): Promise<void>;
}

const AppReview = registerPlugin<AppReviewPlugin>('AppReview');

/**
 * The Play in-app review flow, wrapped so a missing or failing native side is never an error for
 * the player. Nothing shows on the web build. Play reports nothing about whether a card was shown.
 */
class ReviewService {
  readonly isNative = Capacitor.isNativePlatform();
  private busy = false;

  async request(): Promise<void> {
    if (!this.isNative || this.busy) return;
    this.busy = true;
    try {
      await AppReview.requestReview();
    } catch (err) {
      console.warn('Review prompt unavailable', err);
    } finally {
      this.busy = false;
    }
  }
}

export const review = new ReviewService();
