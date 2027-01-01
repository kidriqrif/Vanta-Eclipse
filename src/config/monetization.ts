/**
 * Every monetization switch in one place. The AdMob app that owns the units below is the
 * APPLICATION_ID in android/app/src/main/AndroidManifest.xml.
 */

export const ADMOB = {
  bannerAdUnitId: 'ca-app-pub-1979028261942677/6706431880',
  rewardedAdUnitId: 'ca-app-pub-1979028261942677/6427084494',
  /**
   * Serves Google's test ads instead of the units above. Keep true until the production build;
   * clicking your own live ads gets an AdMob account suspended.
   */
  isTesting: true,
};

/**
 * Google Play Billing. Off until the products exist in Play Console (they can be created and
 * license-tested on the closed testing track before production). While off, paid items read
 * "COMING SOON" and nothing is ever granted without a purchase.
 */
export const BILLING_ENABLED = false;
