import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

/** Pixels from the viewport edge where a drag starts scrolling the page. */
const EDGE = 80;
const LIFT = 'scale(1.02)';
const SETTLE_MS = 220;
const EASE = 'cubic-bezier(.2,.8,.2,1)';

interface Session {
  id: string;
  el: HTMLElement;
  /** Where the pointer grabbed the tile, from its top-left corner. */
  offX: number;
  offY: number;
  px: number;
  py: number;
  /** Set when the pointer moved or the page scrolled: only then is the tile under it looked up again. */
  dirty: boolean;
  /** The tile last swapped with: no swap again until the pointer has left it (stops two tiles flipping back and forth). */
  last: string | null;
  raf: number;
  cleanup(): void;
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface TileDrag {
  /** The tile being dragged, if any. */
  dragId: string | null;
  /** Put on each tile: starts a drag (mouse anywhere on the tile, touch and pen only from `[data-drag-handle]`). */
  onPointerDown(e: PointerEvent<HTMLElement>, id: string): void;
}

/**
 * Drag-to-arrange for a grid of `[data-tile]` elements: the grabbed tile lifts and follows the pointer, the others
 * slide out of its way (FLIP), and the page scrolls near the viewport edges. The tile is moved with a transform
 * written straight to the DOM, so the charts inside never re-render while it moves. `onMove` reorders the layout
 * whenever the pointer enters another tile; `layoutKey` must change whenever the arrangement does.
 */
export function useTileDrag(
  gridRef: RefObject<HTMLElement | null>,
  layoutKey: string,
  onMove: (id: string, targetId: string) => void,
  /** Called once when a drag ends: the place to save the arrangement. */
  onDrop: () => void,
): TileDrag {
  const [dragId, setDragId] = useState<string | null>(null);
  const session = useRef<Session | null>(null);
  const settleTimer = useRef<number | undefined>(undefined);
  const onMoveRef = useRef(onMove);
  const onDropRef = useRef(onDrop);
  const positions = useRef(new Map<string, { x: number; y: number }>());

  useEffect(() => {
    onMoveRef.current = onMove;
    onDropRef.current = onDrop;
  });

  /** Keeps the dragged tile under the pointer: its slot moves as the layout changes, the pointer doesn't. */
  const place = useCallback(() => {
    const s = session.current;
    const grid = gridRef.current;
    if (!s || !grid) return;
    const g = grid.getBoundingClientRect();
    const x = s.px - g.left - s.offX - s.el.offsetLeft;
    const y = s.py - g.top - s.offY - s.el.offsetTop;
    s.el.style.transform = `translate3d(${x}px, ${y}px, 0) ${LIFT}`;
  }, [gridRef]);

  // FLIP: tiles that changed place slide from where they were. offsetLeft/Top ignore scrolling and transforms.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const animate = !reducedMotion();
    const next = new Map<string, { x: number; y: number }>();
    grid.querySelectorAll<HTMLElement>('[data-tile]').forEach((el) => {
      const id = el.dataset.tile!;
      const pos = { x: el.offsetLeft, y: el.offsetTop };
      next.set(id, pos);
      const prev = positions.current.get(id);
      if (!prev || id === session.current?.id || (prev.x === pos.x && prev.y === pos.y)) return;
      if (animate && typeof el.animate === 'function') {
        el.animate([{ transform: `translate(${prev.x - pos.x}px, ${prev.y - pos.y}px)` }, { transform: 'none' }], {
          duration: SETTLE_MS,
          easing: EASE,
        });
      }
    });
    positions.current = next;
    place();
  }, [gridRef, layoutKey, place]);

  const end = useCallback(() => {
    const s = session.current;
    if (!s) return;
    cancelAnimationFrame(s.raf);
    s.cleanup();
    session.current = null;
    // Settle into the slot from wherever it was dropped.
    const el = s.el;
    el.style.transition = reducedMotion() ? '' : `transform ${SETTLE_MS}ms ${EASE}`;
    el.style.transform = '';
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      el.style.transition = '';
    }, SETTLE_MS);
    setDragId(null);
    onDropRef.current();
  }, []);

  useEffect(
    () => () => {
      end();
      window.clearTimeout(settleTimer.current);
    },
    [end],
  );

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>, id: string) => {
      if (e.button !== 0 || session.current) return;
      const target = e.target as HTMLElement;
      if (target.closest('button, a, input, select')) return;
      if (e.pointerType !== 'mouse' && !target.closest('[data-drag-handle]')) return;
      e.preventDefault();
      const el = e.currentTarget;
      const r = el.getBoundingClientRect();
      // Each frame: scroll near the edges, follow the pointer, and move into the tile under it.
      function frame() {
        const s = session.current;
        const grid = gridRef.current;
        if (!s || !grid) return;
        const scroll =
          s.py < EDGE
            ? -Math.ceil((EDGE - s.py) / 4)
            : s.py > window.innerHeight - EDGE
              ? Math.ceil((s.py - window.innerHeight + EDGE) / 4)
              : 0;
        if (scroll) {
          window.scrollBy(0, scroll);
          s.dirty = true;
        }
        s.raf = requestAnimationFrame(frame);
        if (!s.dirty) return;
        s.dirty = false;
        place();
        let hit: string | null = null;
        for (const other of grid.querySelectorAll<HTMLElement>('[data-tile]')) {
          if (other === s.el) continue;
          const o = other.getBoundingClientRect();
          if (s.px >= o.left && s.px <= o.right && s.py >= o.top && s.py <= o.bottom) {
            hit = other.dataset.tile!;
            break;
          }
        }
        if (hit !== s.last) {
          s.last = hit;
          if (hit) onMoveRef.current(s.id, hit);
        }
      }
      const move = (ev: globalThis.PointerEvent) => {
        if (!session.current) return;
        session.current.px = ev.clientX;
        session.current.py = ev.clientY;
        session.current.dirty = true;
      };
      const userSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
      session.current = {
        id,
        el,
        offX: e.clientX - r.left,
        offY: e.clientY - r.top,
        px: e.clientX,
        py: e.clientY,
        dirty: false,
        last: null,
        raf: requestAnimationFrame(frame),
        cleanup: () => {
          document.body.style.userSelect = userSelect;
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', end);
          window.removeEventListener('pointercancel', end);
        },
      };
      setDragId(id);
    },
    [end, gridRef, place],
  );

  return { dragId, onPointerDown };
}
