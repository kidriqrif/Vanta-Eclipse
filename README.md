# Vanta Eclipse

A portrait idle RPG for Android (Google Play, package
`com.vantrexagames.vantaeclipse`) and the web. The current version is 1.4.0
(Android versionCode 5).

You tap, or let auto-attack fight, to climb levels. Every tenth level is a
60-second boss gate. Kills drop gear and bosses drop cards. Companions level up
from kills and from absorbing cards. Relics drop in the second world. After level 50 the Eclipse
trades the run for permanent crystals. Seven arcade minigames run on a token
meter, and quests and offline earnings fill the time between sessions. The game
plays offline and keeps its progress on the device.

[Architecture](docs/ARCHITECTURE.md) · [Release checklist](production/release-checklist.md) ·
[Project page](https://kidriqrif.github.io/Vanta-Eclipse/)

**History.** The game was written in Godot, ported to Unity, then ported to
React in Google AI Studio. That AI Studio code did not work. It had side
effects inside React state updaters, it paid boss loot for skipping the fight,
and it shipped a fake Play Games login and purchases that were granted without
payment. It has been rebuilt: the rules now live in a pure, unit-tested
reducer, and the screens sit on top of it. Older engine code is in git history
(see `CLAUDE.md`).

## Stack

| | |
| --- | --- |
| UI | React 18, TypeScript 5, Vite 5 |
| Styling | Tailwind CSS v4. The palette is `@theme` tokens in `src/index.css`. |
| Game state | A pure reducer in `src/game/`, using immer |
| Icons and fonts | lucide-react. Orbitron, JetBrains Mono and Share Tech Mono are bundled via @fontsource, with no CDN. |
| Native | Capacitor 8: @capacitor/android, @capacitor/app (lifecycle, back button), @capacitor/haptics |
| Ads | AdMob via @capacitor-community/admob 8: a banner and opt-in rewarded offers, with UMP consent |
| Purchases | Google Play Billing via @capgo/native-purchases, off until `BILLING_ENABLED` is set |
| Tests | Vitest (unit) and Playwright (end-to-end) |

## Getting started

You need Node 22 or newer (the Capacitor 8 CLI requires it).

```bash
npm ci
npm run dev        # http://localhost:3000
```

In a dev build, the rewarded ad offers simulate a short "watch" so their flows
can be tried in a browser. The store is also exposed as `window.__vanta` for
debugging.

| Script | Does |
| --- | --- |
| `npm run dev` | Vite dev server on port 3000 |
| `npm run build` | `tsc --noEmit`, then `vite build` into dist/ |
| `npm run preview` | Serves the production build |
| `npm run typecheck` | `tsc --noEmit` (there is no ESLint) |
| `npm test` | Vitest unit tests |
| `npm run e2e` | Playwright smoke tests |
| `npm run android:sync` | `npm run build`, then `npx cap sync android` |

## Tests

```bash
npm test           # Vitest: the reducer, guide, review prompt, tap guard, save migration, number formatting
npm run e2e        # Playwright: e2e/, against a dev server it starts on port 5173
```

The unit tests run the whole ruleset with a fixed clock and a seeded RNG, and
take about a second. The end-to-end tests drive the game in a Pixel 7 portrait
viewport:

- tapping, and every tab opening;
- boss retreat and challenge;
- the autoclicker lockout;
- v1 save migration and doubled offline earnings;
- billing being off;
- ad caps;
- every arcade game paying exactly once, and a boss held while one is open;
- a second browser tab taking over the save;
- the onboarding guide: tips, opening the tab a tip names, the double-tap
  guard, NEW markers, tips waiting behind Settings, Escape, the goal strip,
  and reading and replaying tips in Settings.

`e2e/store-shots.spec.ts` is skipped unless `CAPTURE=1` is set; then it writes
the eight Play Store screenshots to `production/screenshots/` (1080×1920, no
alpha).

CI (`.github/workflows/ci.yml`) runs the typecheck, the unit tests, the build,
the end-to-end suite and a debug build of the Android app on every push to `main` and every pull request.

To use a browser that is already installed instead of
`npx playwright install chromium`, point `PW_CHROMIUM` at it:

```bash
PW_CHROMIUM=/path/to/chrome npm run e2e
```

## Android build (Google Play)

You need Android Studio and JDK 21; the Android project compiles with Java 21.
It builds with compileSdk 36, targetSdk 36 and minSdk 24.

1. Build the web app and copy it into the native project:

   ```bash
   npm run android:sync
   ```

   This writes the web bundle into the Android assets folder. That folder is
   generated and untracked, so run this before every Android build.

2. Open the project with `npx cap open android`, or open the `android/` folder
   in Android Studio.
3. Use **Build → Generate Signed App Bundle / APK → Android App Bundle**, sign
   with your upload key, and upload the app bundle to a Play Console track. Or
   sign from the command line, below.

### Command-line build

**Without any Android tools:** every CI run on GitHub builds a test app. Sign in,
open Actions, pick the newest green run on `main`, and download
**vanta-test-apk** under Artifacts (kept for 30 days). Unzip it on the phone, open
vanta-test.apk and allow the install. It is called Vanta Test and sits beside the
Play version with its own save. If a newer build refuses to install over it,
export the save in Settings, uninstall and install again: GitHub had dropped the
cached signing key.

The same build runs without Android Studio, which is how it was checked on
2026-10-06. You need JDK 21 and an Android SDK with `platform-tools`,
`platforms;android-36` and `build-tools;36.0.0`, with `ANDROID_HOME` pointing at
it (or `sdk.dir` in android/local.properties, which is gitignored):

```bash
npm run android:sync
cd android
./gradlew assembleDebug      # debug APK, signed with the local debug key
./gradlew bundleRelease      # release bundle for Play, signed if key.properties exists
./gradlew lintDebug          # Android lint
```

On Windows, use `gradlew.bat`. The debug APK is
android/app/build/outputs/apk/debug/app-debug.apk and the bundle is
android/app/build/outputs/bundle/release/app-release.aab.

To sign the bundle, put your **existing** upload key's details in
android/key.properties. Play rejects a bundle signed with any other key.
Keystores and key.properties are gitignored; keep them out of the repo.

```properties
storeFile=C:/keys/vanta-upload.jks
storePassword=...
keyAlias=...
keyPassword=...
```

Only an app that has never been uploaded needs a new key:
`keytool -genkeypair -v -keystore vanta-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`.

If Maven Central answers with HTTP
429 on a cold build, add
`-Dorg.gradle.internal.network.retry.max.attempts=6 -Dorg.gradle.internal.network.retry.initial.backOff=5000`
and rerun; downloads are cached, so each run gets further.

### Android project map

| Path | What it is |
| --- | --- |
| `android/settings.gradle.kts`, `android/build.gradle.kts` | Modules, build tools |
| `android/variables.gradle` | SDK levels and library versions |
| `android/app/build.gradle.kts` | App id, version, signing, dependencies |
| `android/app/src/main/AndroidManifest.xml` | Permissions, the activity, the AdMob and Play Games ids |
| `android/app/src/main/java/com/vantrexagames/vantaeclipse/MainActivity.kt` | Hosts the game, full screen |
| `android/app/src/main/java/com/vantrexagames/vantaeclipse/PlayGamesPlugin.kt` | Play Games placeholder: off until `playGamesId` is set in `android/gradle.properties`, and not called by the game yet |
| `android/app/src/main/java/com/vantrexagames/vantaeclipse/AppReviewPlugin.kt` | Google Play's in-app review sheet, called by `src/services/review.ts` when the game is eligible and calm |

AdMob and Google Play Billing are not in Kotlin: their Capacitor plugins are
driven from `src/services/ads.ts` and `src/services/billing.ts`. A second copy
in Kotlin would start both twice. The app has no C or C++ code, so the 16 KB page
size and 64-bit rules have nothing to act on; CI fails if a dependency ever adds
a native library. `npx cap sync` works with the Kotlin build files, but
`npx cap migrate` (a major Capacitor upgrade) looks for the Groovy names.

To release a new version, bump `versionCode` and `versionName` in
`android/app/build.gradle.kts` and `version` in `package.json`. `vite.config.ts`
exposes the `package.json` version to the app as `__APP_VERSION__`.

**Before the production release** the AdMob IDs, `isTesting` and
`BILLING_ENABLED` change; all of it is in
[production/release-checklist.md](production/release-checklist.md).

## Where the save lives

The save lives in `localStorage` under the key `vanta_eclipse_save_v1`. The
JSON inside carries `version: 2`. Inside the Android app, that storage is the
WebView's, in the app's private data.

The game also keeps two extra copies:

- `vanta_eclipse_save_backup`, the last save that loaded cleanly;
- `vanta_eclipse_save_v1_premigration`, a one-time copy of an original AI
  Studio save, kept before its first migration.

There is no cloud save. The manifest allows Android Auto Backup, so Android may
restore the data on a reinstall or a new phone. The provider can also export
the save as a string and import one (`exportSave` and `importSave` from
`useControls()`), which is the manual way to move progress.

## Project structure

| Path | Contents |
| --- | --- |
| `src/game/` | The ruleset: state, actions, reducer, stats, loot, tap guard, quests, arcade, offline, review eligibility, save, store and RNG. Pure TypeScript with unit tests in `src/game/__tests__/`. |
| `src/context/GameProvider.tsx` | Creates the store and runs the 100 ms tick, autosave, pause and resume, offline earnings, the Android back button, and sound and haptics. It also initialises ads and billing. |
| `src/hooks/` | `src/hooks/useGame.ts` (state selectors, dispatch, fx), `src/hooks/useMonetization.ts` (ad offers, the Play store, restore), `src/hooks/useReviewPrompt.ts` (the periodic review check), `src/hooks/useBackHandler.ts` |
| `src/services/` | AdMob, Play Billing, in-app review, Web Audio and haptics wrappers |
| `src/config/monetization.ts` | Ad unit IDs, `isTesting`, `BILLING_ENABLED` |
| `src/data/definitions.ts` | All content: worlds, enemies, upgrades, gear, relics, pets, skills, minigames, quests, products, cosmetics and ad placements |
| `src/types/game.ts` | Types for the content definitions |
| `src/components/` | Header, combat arena, the data ticker, the guide strip, the tab screens (UPGRADES, ARMOR gear, CODEX journal, cards, BEAST companions, relics, Eclipse, Arcade, the Dig, BAZAAR shop), the modals (settings, Remove Ads, offline rewards, world unlock, onboarding), toasts, the Eclipse overlay, the banner slot and the error screen. A five-slot nav bar plus a MORE sheet reaches every tab. |
| `src/components/arena/` | How the arena moves: camera, impacts, particles, scenery |
| `src/components/minigames/` | The seven arcade games, their contract (`src/components/minigames/types.ts`) and `src/components/minigames/registry.ts` |
| `src/components/ui/` | Shared primitives: `Panel`, `PanelHeader`, `TabBody`, `Button`, `TwoTapButton`, `Modal` |
| `src/utils/numberFormat.ts` | Every player-facing number goes through this |
| `src/index.css` | Tailwind import and the colour tokens |
| `src/assets/gear/` | Gear slot artwork, bundled by Vite |
| `public/` | Sprites (`public/art/`), sounds and music (`public/audio/`), icons, the web manifest and the web-only service worker |
| `e2e/` | Playwright tests |
| `android/` | The Capacitor Android project |
| `design/game-design.md` | Design intent, player journey, accessibility bar |
| `docs/` | `docs/ARCHITECTURE.md`, and the GitHub Pages site: project page and the privacy policy the game links to |
| `production/` | `production/release-checklist.md` (gaps, go-live, device tests), `production/play-console.md` (Play Console answers and listing copy), store icons and screenshots |
| `capacitor.config.ts`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `tsconfig.json` | Tool configuration |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces fit
together and how to add content or a minigame, and
[production/release-checklist.md](production/release-checklist.md) for what is
left before launch.
