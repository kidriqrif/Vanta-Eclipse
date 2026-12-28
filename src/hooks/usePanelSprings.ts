import { useEffect } from 'react';

const REACH_PX = 260;
const LEAN_PX = 110;
/** A damped spring, sampled: out, back past rest, and still. */
const SPRING = Array.from({ length: 14 }, (_, i) => Math.exp(-4.5 * (i / 13)) * Math.sin((i / 13) * 15));

/** Every `[data-spring]` element, with the way and the distance from a point to its middle. */
function neighbours(x: number, y: number, reach: number) {
  return [...document.querySelectorAll<HTMLElement>('[data-spring]')].flatMap((el) => {
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - x;
    const dy = r.top + r.height / 2 - y;
    // Vertical distance from the edge: a wide row is near wherever along it the tap lands.
    const far = Math.hypot(Math.max(0, Math.abs(dx) - r.width / 2), Math.max(0, Math.abs(dy) - r.height / 2));
    const length = Math.hypot(dx, dy) || 1;
    return far < reach ? [{ el, far, ux: dx / length, uy: dy / length }] : [];
  });
}

/**
 * Panels give a little: a tap ripples outward through the ones around it, near before far, and with
 * a mouse the closest lean toward it. At most 3 px, and nothing moves on its own.
 */
export function usePanelSprings() {
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const leaning = new Set<HTMLElement>();
    const ripples = new Set<Animation>();
    let frame = 0;

    const onDown = (e: PointerEvent) => {
      if (still.matches) return;
      for (const { el, far, ux, uy } of neighbours(e.clientX, e.clientY, REACH_PX)) {
        const push = 3 * (1 - far / REACH_PX);
        const ripple = el.animate(
          SPRING.map((k) => ({ transform: `translate(${ux * push * k}px, ${uy * push * k}px)` })),
          { duration: 420, delay: far * 0.6 },
        );
        ripples.add(ripple);
        ripple.onfinish = () => ripples.delete(ripple);
      }
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || still.matches || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const near = neighbours(e.clientX, e.clientY, LEAN_PX);
        for (const el of leaning) if (!near.some((n) => n.el === el)) el.style.translate = '';
        leaning.clear();
        for (const { el, far, ux, uy } of near) {
          const pull = 2 * (1 - far / LEAN_PX);
          el.style.translate = `${-ux * pull}px ${-uy * pull}px`;
          leaning.add(el);
        }
      });
    };
    const onLeave = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      for (const el of leaning) el.style.translate = '';
      leaning.clear();
    };

    const onStill = () => {
      onLeave();
      for (const ripple of ripples) ripple.cancel();
      ripples.clear();
    };

    // Capture: the arena and its buttons stop the event on its way up.
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    still.addEventListener('change', onStill);
    return () => {
      onStill();
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      still.removeEventListener('change', onStill);
    };
  }, []);
}
