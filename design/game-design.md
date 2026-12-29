# Vanta Eclipse — Game Design

The design intent behind the build: what the game is, what each stage of a
player's life needs, and the accessibility bar every screen must meet. The
rules themselves live in code (`src/game/`) and are unit-tested; this file is
the *why*. When code and this file disagree on a number, the code wins.

## Identity

A commercial incremental RPG that blends clicker, idle, RPG and minigame
mechanics. Dark fantasy tone, mobile-first, built for years of content
updates.

- **Platform:** Android (Google Play) first; the same code runs as a web
  build. Steam and iOS are possible later; neither is set up.
- **Engine:** React 18 + TypeScript on Vite, packaged for Android with
  Capacitor 8. The game was built in Godot, ported to Unity, then to React;
  the old engines live only in git history.
- **Orientation:** portrait, one column at most 448 CSS px wide, inside the
  safe-area insets. Tablets may also be held sideways: arena left, tabs right.
- **Audience:** idle-game players (Cookie Clicker, AdVenture Capitalist,
  Melvor Idle) who also want light RPG progression.

## Core loop

```
Tap enemies -> gain Essence -> upgrade stats -> collect gear -> beat bosses
-> unlock worlds and mechanics -> Eclipse (prestige) -> stronger -> repeat
```

Target feel: a small reward every 1–3 minutes of active play, and a
meaningful one every time the player returns after time away.

| Currency | Role |
| --- | --- |
| Eclipse Essence | Main currency: kills, minigames; spent on upgrades. Reset by an Eclipse. |
| Void Crystals | Prestige currency: Ascendant Powers (permanent skills). |
| Void Scraps | From salvaged gear; spent at the forge and on tempering. |
| Astral Shards | Cosmetics only. Earned from quests; also sold. Never power. |

**Monetization stance.** Player-friendly. Rewarded videos are opt-in
bonuses on top of something already earned, each with a daily cap; one
banner; one-time purchases (Remove Ads, Starter Pack, shards for cosmetics).
No mechanic is ever pay-gated, and there are no interstitials or forced ads.

**Review prompt.** The game may ask for a Play Store review at most three
times, starting from lifetime level 25 and at least 60 days apart, and only in
a calm moment: never during a boss, a minigame, a dialog, a guide tip or the
Eclipse flash. Play decides whether its card shows, and a no is silent.

## Worlds

Each world spans 50 levels with its own enemy roster and essence multiplier.
A boss guards every 10th level on a 60-second timer; failing drops the player
to farm the level below with a CHALLENGE BOSS button. Each world's level-50
boss is its world boss and opens the next world.

Shipped: **Dark Forest** (1–50; auto-attack at 5, Arcade at 20, Eclipse at
50), **Frozen Ruins** (51–100; companions and relics awaken here) and
**Molten Core** (101 onward, with no upper end until World 4 exists; tempering
awakens here and stays through every Eclipse). Planned: Astral Temple, Void Dimension (world modifiers), then more
worlds as data.

**Pace.** Every level takes some effort. The first few are quick, so a new
player soon has essence to spend; the effort then grows to its full size at
level 15. Ordinary enemies carry the effort, not the bosses: a boss that is too
strong makes the player wait, a sturdy enemy makes them fight, and it pays more
in return. From level 51 enemy health also compounds by 5% a level, so the climb
needs Eclipses. Simulated players who tap about 3 times a second without a break
and buy well reach level 5 in half a minute, level 51 in about 20 minutes and
level 101 in about 3.5 hours with 3 Eclipses. One who leaves the fight to
auto-attack reaches level 51 in just under an hour and level 101 in about 8
hours with 6 Eclipses (one simulated run each). Real players are slower. Auto-attack from level 5 lands two hits a
second, so a player who taps only now and then still passes the level-10 gate
and comes back to offline earnings within the first minutes.

**The Dig** (from level 10, its own tab) is what to do while the climb is slow
or stuck. The fight goes on above it. Each layer hides one stairway, and every
dug tile shows its distance to it, so finding it is a small puzzle; whether to go
down at once or spend picks on the rest of the layer is the choice. It pays
mostly scraps: about 30 to 50 an hour at first, and from depth 40 about 150
going straight down or 230 clearing every layer, against about 250 from
fighting. It is a help at a wall, not a replacement for the fight. It never
pays shards and sells nothing.

Auto-attack stays a Dark Forest level-5 unlock, deliberately early: the first
boss gate is at level 10, and a player who taps only now and then must be able
to get past it and earn while away. Re-gating something players already have
would be a take-back; later worlds bring their own new mechanics instead.

## Player journey

What the player needs at each stage. A screen that serves a stage should
meet its needs.

1. **First launch.** The app opens straight onto combat with one short
   welcome tip. Feel the tone (dark, mysterious, a little grand) within
   seconds and reach the first tap without hunting; the tip dismisses with
   one obvious tap.
2. **First combat.** "Tap the enemy" must teach itself in one or two taps
   (the enemy reacts: flash, shake, a floating number). First kill within
   about ten taps.
3. **First purchase.** After a few kills the first upgrade is affordable.
   The buy button visibly lights up, and the next tap hits harder.
4. **Idle discovery (level 5).** Auto-attack unlocks with a celebratory
   moment, not a silent change. The player understands the game now plays
   without them, well before the first boss gate.
5. **Return session.** Coming back after minutes or days, one clear number
   says what was earned while away, dismissed in one tap. If the offline
   cap cut the reward, say so and say what raises it.
6. **First boss (level 10).** Instantly reads as different and dangerous
   (boss plate, timer). Losing redirects rather than punishes: "grow
   stronger, then come back", with an obvious retry. Winning feels like
   breaking a wall.
7. **World unlock (level 50).** The biggest celebration so far, before play
   continues, followed by a visible change (new enemies, new name).
8. **First gear drop.** Noticeable without interrupting combat. Finding gear
   takes one tap; its power reads at a glance (rarity word, colour, pips, a
   few plain stat lines); equipping makes the next hit visibly bigger.
9. **Gear routine.** Compare, equip, salvage, forge every few minutes.
   Comparing is effortless, salvage can never destroy equipped gear, full
   storage salvages only its weakest item, the forge is a slot machine worth
   pulling, and ignoring gear only slows a player down.
10. **First relic.** A relic is a unique named effect, not a stat stick. One
    is attuned at a time, so the choice matters; swapping is free.
11. **Companion.** A pet levels from kills, evolves at milestones, and its
    bonus is legible. Managing it is a light routine, never required.
12. **First Eclipse and the Arcade.** The Eclipse says exactly what resets
    and what is kept before a two-tap confirm. Minigames are short, always
    pay something, and can be quit with a two-tap QUIT.

## Teaching

How the guide teaches (`src/game/guide.ts`, `docs/ARCHITECTURE.md`):

- **At the moment of need.** A tip appears when the player first meets the
  thing it explains (the first gear drop, the first card, the first boss that
  held), not at a fixed level. Tips about something the player has clearly
  done already are skipped, so a veteran or imported save is never buried.
- **One new thing at a time.** One tip on screen, a few seconds of play between
  tips, never during a running boss timer; an open tip holds a boss fight.
- **Two lines, one obvious exit.** A tip has at most two short lines. A tip
  about a tab names where it is (including "under MORE") and opens it in one
  tap. A double tap on the dialog before it cannot skip it.
- **Durable breadcrumbs.** Badges, NEW markers and the goal strip come from
  state, so a missed tip is never a lost lesson.
- **Always re-readable.** Every screen has a ? with how it works; the first visit
  shows only its first line. Settings → GUIDE lists every tip reached and can
  replay them.

## Accessibility

The committed tier is **Enhanced**. Every UI change is reviewed against it.

**Basic (the floor).**
- Text legible at the default OS scale: nothing below 8 CSS px on a 360 CSS
  px-wide phone.
- Touch targets at least 32 CSS px (1 CSS px is 1 dp in the WebView);
  primary actions nearer 44.
- No state is shown by colour alone: pair colour with text, an icon, a shape
  or motion (a rarity shows its word and pips; a locked item says LOCKED).
- A Vibration setting exists and every haptic respects it.

**Enhanced (required for every feature).**
- **Motion:** ambient motion is slow and small, impacts are short, and neither
  ever blocks or delays input. Texts and buttons do not drift; a tap ripples
  them by 3 px at most, and they settle in under half a second. White flashes
  stay on the enemy, never the whole screen. The OS reduced-motion setting
  stills the camera, enemy, scenery, particles and ripples
  (`src/components/arena/useArenaMotion.ts`) and the bobbing companions and
  relics; tap marks and damage numbers still play; Settings has Screen shake and Damage numbers
  toggles. An in-game Reduce Motion setting does not exist yet.
- **Colour vision:** the non-colour signal alone must carry the state under
  red-green and blue-yellow deficiencies.
- **Numbers:** every amount goes through `src/utils/numberFormat.ts`.
- **Dialogs:** every dialog has one obvious, always-visible way out, and
  Android back closes it.
- **Sound:** every sound cue has a visual or haptic twin, since many players
  play muted.

**Full (not committed).** Complete screen-reader traversal and labels,
adjustable touch-target size, a high-contrast theme, adjustable text scale.
