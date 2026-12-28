import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { WORLD_THREE_FIRST_LEVEL, WORLD_TWO_FIRST_LEVEL } from '../../game/state';
import { useArcadeOverlayOpen } from '../../hooks/useArcadeOverlay';
import { ArenaMotion, type Picture, type Point } from './motion';
import { paintBack, paintFront, type Scene } from './paint';

interface Fight {
  /** The tap combo: the scene hurries with it. */
  combo: number;
  /** One tier per upgrade. Keep it stable between renders. */
  tiers: number[];
  level: number;
  boss: boolean;
  viewScale: number;
  trailColor: string;
  shake: boolean;
}

const stillQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const onStillChange = (l: () => void) => {
  stillQuery.addEventListener('change', l);
  return () => stillQuery.removeEventListener('change', l);
};

const tokens: Record<string, string> = {};
/** A theme colour by token name, so the canvas matches the rest of the screen. Read once: the theme never changes. */
const token = (name: string) => (tokens[name] ??= getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`));

function sceneFor({ level, boss }: Fight): Scene {
  const world = level >= WORLD_THREE_FIRST_LEVEL ? 'core' : level >= WORLD_TWO_FIRST_LEVEL ? 'ruins' : 'forest';
  return {
    far: token('panel'),
    near: token('active'),
    tip: token({ forest: 'toxic', ruins: 'r1', core: 'amber' }[world]),
    // Embers rise around a boss and in the core; spores drift up in the forest and snow falls in the ruins.
    mote: token(boss ? 'amber' : { forest: 'toxic', ruins: 'ink', core: 'crimson' }[world]),
    sky: ['purple', 'neon', 'amber', 'r1'].map(token),
    engines: engineColors(),
    dark: token('abyss'),
    bright: token('ink'),
    rise: boss ? 0.09 : { forest: 0.02, ruins: -0.035, core: 0.06 }[world],
    world,
  };
}

/** The crystals' colours, in the order of UPGRADES: the same as their icons in the shop. */
const ENGINE_TONES = ['neon', 'purple', 'gold', 'crimson', 'toxic'];
const engineColors = () => ENGINE_TONES.map(token);
/** The combo at which the world is at full speed. */
const FULL_COMBO = 60;

/** The essence counter in the ticker, right below the arena. */
const counter = () => document.querySelector<HTMLElement>('[data-essence]');

const pictures = new Map<string, Picture>();

/** Cuts the sprite on screen into 8 x 8 tiles, once per texture. */
function pictureOf(img: HTMLImageElement | null | undefined): Picture | null {
  if (!img?.complete || !img.naturalWidth) return null;
  const known = pictures.get(img.src);
  if (known) return known;
  const w = img.naturalWidth;
  const canvas = () => {
    const c = document.createElement('canvas');
    c.width = w * 2;
    c.height = w;
    return c;
  };
  const image = canvas();
  const ctx = image.getContext('2d');
  // Read from a second canvas: reading would make the one that is drawn every frame slow.
  const reader = canvas().getContext('2d', { willReadFrequently: true });
  if (!ctx || !reader) return null;
  reader.drawImage(img, 0, 0);
  ctx.drawImage(img, 0, 0);
  ctx.drawImage(img, w, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'white';
  ctx.fillRect(w, 0, w, w);
  const tile = w / 8;
  const tiles: Point[] = [];
  for (let i = 0; i < 64; i++) {
    const at = { x: (i % 8) * tile, y: Math.floor(i / 8) * tile };
    if (reader.getImageData(at.x, at.y, tile, tile).data.some((v, j) => j % 4 === 3 && v > 0)) tiles.push(at);
  }
  const picture = { image, width: w, tile, tiles };
  pictures.set(img.src, picture);
  return picture;
}

const set = (ref: RefObject<HTMLElement | null>, transform: string) => {
  if (ref.current) ref.current.style.transform = transform;
};

/**
 * Runs the arena's motion: one frame loop that writes transforms and two canvases directly, so React
 * does not render per frame. It stops behind a minigame, and never starts when the system asks for
 * reduced motion; hits that arrive meanwhile are dropped, not saved up.
 */
export function useArenaMotion(fight: Fight) {
  const covered = useArcadeOverlayOpen();
  const still = useSyncExternalStore(onStillChange, () => stillQuery.matches);
  const [motion] = useState(() => new ArenaMotion());
  const live = useRef(fight);
  live.current = fight;

  const refs = {
    /** Everything: shakes. */
    layer: useRef<HTMLDivElement>(null),
    grid: useRef<HTMLDivElement>(null),
    /** The target frame: moves with the camera. */
    box: useRef<HTMLDivElement>(null),
    /** The frame's corners. */
    sight: useRef<HTMLDivElement>(null),
    sprite: useRef<HTMLDivElement>(null),
    /** Its top edge is the ground. */
    hud: useRef<HTMLDivElement>(null),
    back: useRef<HTMLCanvasElement>(null),
    front: useRef<HTMLCanvasElement>(null),
  };

  const frame = (dt: number) => {
    const layer = refs.layer.current;
    const box = refs.box.current;
    const back = refs.back.current?.getContext('2d');
    const front = refs.front.current?.getContext('2d');
    if (!layer || !box || !back || !front) return;
    const now = live.current;
    const w = layer.clientWidth;
    const h = layer.clientHeight;
    for (const { canvas } of [back, front]) {
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    }
    // Offsets ignore transforms, so the motion never feeds back into where things are.
    motion.centre = { x: box.offsetLeft + box.offsetWidth / 2, y: box.offsetTop + box.offsetHeight / 2 };
    motion.feet = Math.round(motion.centre.y + (box.offsetHeight * 5 * now.viewScale) / 14);
    motion.ground = (refs.hud.current?.offsetTop ?? h) - 1;
    motion.width = w;
    motion.shakeOn = now.shake;
    motion.drive = Math.min(1, now.combo / FULL_COMBO);
    const scene = sceneFor(now);
    motion.step(dt, now.level, scene.rise);

    const { cam, body, shake, sight, white } = motion;
    // Rounded, so the grid and the frame stay sharp while they drift.
    const px = (v: number) => `${Math.round(v * 4) / 4}px`;
    set(refs.layer, motion.trauma > 0 ? `translate(${px(shake.x)}, ${px(shake.y)}) rotate(${shake.deg}deg)` : '');
    set(refs.grid, `translate(${px(-(((motion.travel + cam.x) * 0.2) % 20))}, ${px(-cam.y * 0.3)})`);
    set(refs.box, still ? '' : `translate(${px(-cam.x)}, ${px(-cam.y)})`);
    set(refs.sight, still ? '' : `scale(${1 + sight})`);
    set(refs.sprite, still ? '' : `translate(${body.x}px, ${body.y}px) rotate(${body.deg}deg) scale(${body.sx}, ${body.sy})`);
    refs.sprite.current?.classList.toggle('sprite-white', white);
    paintBack(back, motion, scene);
    paintFront(front, motion, scene);
    if (motion.banked > 0) {
      motion.banked = 0;
      counter()?.animate([{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' });
    }
    motion.drawn(dt);
  };
  const latest = useRef(frame);
  latest.current = frame;

  const off = covered || still;
  const { tiers } = fight;
  useEffect(() => {
    motion.setTiers(tiers, engineColors());
    if (off) motion.clear();
  }, [motion, tiers, off]);

  useEffect(() => {
    // An effect cut off here must not finish on whichever enemy is there afterwards.
    if (covered || still) motion.clear();
    if (covered) return;
    if (still) {
      const resized = new ResizeObserver(() => latest.current(0));
      if (refs.layer.current) resized.observe(refs.layer.current);
      return () => resized.disconnect();
    }
    let last = performance.now();
    const run = (now: number) => {
      id = requestAnimationFrame(run);
      const dt = (now - last) / 1000;
      // Half the frames when only the ambient motion is on: the game is left open for hours.
      if (motion.calm && dt < 0.028) return;
      last = now;
      latest.current(Math.min(Math.max(dt, 0), 0.05));
    };
    let id = requestAnimationFrame(run);
    return () => cancelAnimationFrame(id);
  }, [covered, still, motion, refs.layer]);

  // Reduced motion: the scenery is drawn, but it stands still.
  useEffect(() => {
    if (!still) return;
    motion.travel = NaN;
    latest.current(0);
  });

  return {
    refs,
    /** The mouse, in arena pixels, or null once it leaves. Fingers do not hover, so they are not followed. */
    point(at: Point | null) {
      if (!off) motion.pointer = at;
    },
    /** `from` is in arena pixels. */
    hit(from: Point, crit: boolean, auto: boolean) {
      if (off) return;
      const { boss, trailColor } = live.current;
      motion.hit({ x: from.x + motion.cam.x, y: from.y + motion.cam.y }, { crit, auto, boss }, {
        strike: trailColor,
        spark: token(crit ? 'gold' : 'hit'),
        dust: token('dim'),
      });
    },
    kill(boss: boolean) {
      if (off) return;
      const box = refs.box.current;
      const size = ((box?.offsetHeight ?? 0) * 5 * live.current.viewScale) / 7;
      motion.kill(boss, pictureOf(refs.sprite.current?.querySelector('img')), size);
      const from = refs.layer.current?.getBoundingClientRect();
      const to = counter()?.getBoundingClientRect();
      if (from && to) motion.pay({ x: to.left + to.width / 2 - from.left, y: from.height }, token('neon'), engineColors());
    },
    spawn(boss: boolean) {
      if (!off) motion.spawn(boss, token('dim'));
    },
    drop(rarity: number) {
      if (!off) motion.drop(token(`r${rarity}`));
    },
  };
}
