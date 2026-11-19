import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, LayoutGrid, Plus, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { moveTile, stepTile, updateTile, type TileDef, type TileWidth } from './tileLayout';
import { useTileLayout } from './useTileLayout';
import { TileChrome } from './TileChrome';
import { useTileDrag } from './useTileDrag';

/**
 * A tile's chart. Memoised on its renderer, which keeps its identity while only the arrangement changes, so moving,
 * resizing or hiding a tile doesn't re-render every chart on the page.
 */
const TileContent = memo(function TileContent({ render }: { render(): ReactNode }) {
  return render();
});

export interface BentoTile extends TileDef {
  /** Shown in edit mode and in the hidden-tiles tray. */
  title: string;
  /** Rendered only while the tile is visible; may return null when it has nothing to show. */
  render(): ReactNode;
}

interface BentoGridProps {
  /** localStorage key; one per page. */
  storageKey: string;
  tiles: readonly BentoTile[];
  testId?: string;
}

// Literal class names, so Tailwind sees them.
const WIDTH_CLASS: Record<TileWidth, string> = {
  4: 'lg:col-span-4',
  6: 'lg:col-span-6',
  8: 'lg:col-span-8',
  12: 'lg:col-span-12',
};

/**
 * A bento grid the user can arrange: drag tiles (or use the arrows) to reorder, pick a size, hide what they don't
 * use. Dense packing lets smaller tiles fill the gaps beside larger ones. The arrangement is kept on this device.
 */
export function BentoGrid({ storageKey, tiles, testId }: BentoGridProps) {
  const { t } = useTranslation();
  // Defs only change when the page's tile list does; titles and renderers are read from `tiles` directly.
  const defsKey = JSON.stringify(tiles.map(({ id, w, tall }) => ({ id, w, tall })));
  const defs = useMemo(() => JSON.parse(defsKey) as TileDef[], [defsKey]);
  const byId = useMemo(() => new Map(tiles.map((x) => [x.id, x])), [tiles]);
  const layout = useTileLayout(storageKey, defs);
  const [editing, setEditing] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const layoutKey = layout.tiles.map((x) => `${x.id}:${x.w}:${+x.tall}:${+x.hidden}`).join(',');
  // While dragging, reorder on screen only; the arrangement is saved once, on drop.
  const { dragId, onPointerDown } = useTileDrag(
    gridRef,
    layoutKey,
    (id, targetId) => layout.update((ts) => moveTile(ts, id, targetId), false),
    () => layout.update((ts) => ts),
  );

  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setEditing(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  const visible = layout.tiles.filter((x) => !x.hidden);
  const hidden = layout.tiles.filter((x) => x.hidden);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {editing && <p className="me-auto text-sm text-muted-foreground">{t('layout.hint')}</p>}
        {editing && (
          <Button variant="ghost" size="sm" onClick={layout.reset} data-testid="bento-reset">
            <RotateCcw className="size-4" aria-hidden /> {t('layout.reset')}
          </Button>
        )}
        <Button
          variant={editing ? 'primary' : 'secondary'}
          size="sm"
          aria-pressed={editing}
          onClick={() => setEditing((v) => !v)}
          data-testid="bento-edit"
        >
          {editing ? <Check className="size-4" aria-hidden /> : <LayoutGrid className="size-4" aria-hidden />}
          {editing ? t('layout.done') : t('layout.customize')}
          {!editing && hidden.length > 0 && (
            <span className="rounded-full bg-card px-1.5 text-xs text-muted-foreground">
              {t('layout.hiddenCount', { count: hidden.length })}
            </span>
          )}
        </Button>
      </div>

      {editing && (
        <section
          className="rounded-card border border-dashed bg-muted/40 p-3"
          aria-label={t('layout.hiddenTitle')}
          data-testid="bento-tray"
        >
          <h2 className="mb-2 text-sm font-medium">{t('layout.hiddenTitle')}</h2>
          {hidden.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('layout.hiddenNone')}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {hidden.map((x) => {
                const title = byId.get(x.id)?.title ?? x.id;
                return (
                  <li key={x.id}>
                    <button
                      type="button"
                      className="inline-flex h-9 items-center gap-1 rounded-full border bg-card px-3 text-sm shadow-sm hover:border-primary hover:text-primary"
                      aria-label={t('layout.show', { title })}
                      onClick={() => layout.update((ts) => updateTile(ts, x.id, { hidden: false }))}
                      data-testid={`bento-show-${x.id}`}
                    >
                      <Plus className="size-4" aria-hidden /> {title}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {visible.length === 0 && !editing && (
        <p className="rounded-card border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t('layout.allHidden')}
        </p>
      )}

      <div
        ref={gridRef}
        className="relative grid grid-cols-1 gap-4 lg:grid-flow-row-dense lg:grid-cols-12"
        data-testid={testId}
      >
        {visible.map((tile, i) => {
          const def = byId.get(tile.id);
          if (!def) return null;
          return (
            <div
              key={tile.id}
              data-tile={tile.id}
              className={cn(
                'flex min-w-0 flex-col',
                WIDTH_CLASS[tile.w],
                tile.tall && 'lg:row-span-2',
                // A tile with nothing to show takes no cell (outside edit mode).
                !editing && '[&:has(>[data-tile-body]:empty)]:hidden',
                editing && 'relative rounded-card bg-card outline-2 outline-offset-2 outline-border outline-dashed',
                editing && (dragId ? 'cursor-grabbing' : 'cursor-grab'),
                // Lifted: floats above the others and follows the pointer (see useTileDrag).
                dragId === tile.id && 'z-30 shadow-2xl outline-solid outline-primary will-change-transform',
              )}
              onPointerDown={editing ? (e) => onPointerDown(e, tile.id) : undefined}
            >
              {editing && (
                <TileChrome
                  tile={tile}
                  title={def.title}
                  first={i === 0}
                  last={i === visible.length - 1}
                  onStep={(dir) => layout.update((ts) => stepTile(ts, tile.id, dir))}
                  onResize={(patch) => layout.update((ts) => updateTile(ts, tile.id, patch))}
                  onHide={() => layout.update((ts) => updateTile(ts, tile.id, { hidden: true }))}
                />
              )}
              <div
                data-tile-body
                className={cn('flex min-h-0 flex-1 flex-col *:flex-1', editing && 'select-none')}
                inert={editing}
              >
                <TileContent render={def.render} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
