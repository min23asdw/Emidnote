import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ChevronsUpDown, EyeOff, GripVertical } from 'lucide-react';
import { cn } from '@/lib/cn';
import { WIDTHS, type Tile, type TileWidth } from './tileLayout';

const SIZE_LABEL: Record<TileWidth, string> = { 4: 'S', 6: 'M', 8: 'L', 12: 'XL' };

const iconBtn =
  'inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30';

interface TileChromeProps {
  tile: Tile;
  title: string;
  first: boolean;
  last: boolean;
  onStep(dir: -1 | 1): void;
  onResize(patch: Partial<Pick<Tile, 'w' | 'tall'>>): void;
  onHide(): void;
}

/** The bar on top of a tile in edit mode: drag handle, size, order and hide. */
export function TileChrome({ tile, title, first, last, onStep, onResize, onHide }: TileChromeProps) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1 border-b border-dashed px-2 py-1" data-testid={`bento-chrome-${tile.id}`}>
      {/* The handle a finger drags by (touch-none, so it doesn't scroll the page); a mouse can grab anywhere. */}
      <div className="flex min-w-0 flex-1 touch-none items-center gap-1 self-stretch" data-drag-handle>
        <GripVertical className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={title}>
          {title}
        </span>
      </div>
      {/* Below lg every tile is full width: the size controls would do nothing there. */}
      <div
        className="hidden items-center gap-0.5 rounded-lg bg-muted p-0.5 lg:flex"
        role="group"
        aria-label={t('layout.size')}
      >
        {WIDTHS.map((w) => (
          <button
            key={w}
            type="button"
            className={cn(
              'h-7 min-w-7 rounded-md px-1.5 text-xs font-medium text-muted-foreground',
              tile.w === w ? 'bg-card text-foreground shadow-sm' : 'hover:text-foreground',
            )}
            aria-pressed={tile.w === w}
            aria-label={t(`layout.w${w}`)}
            title={t(`layout.w${w}`)}
            onClick={() => onResize({ w })}
          >
            {SIZE_LABEL[w]}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={cn(iconBtn, 'hidden lg:inline-flex', tile.tall && 'bg-muted text-foreground')}
        aria-pressed={tile.tall}
        aria-label={t('layout.tall')}
        title={t('layout.tall')}
        onClick={() => onResize({ tall: !tile.tall })}
      >
        <ChevronsUpDown className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        className={iconBtn}
        disabled={first}
        aria-label={t('layout.moveUp')}
        title={t('layout.moveUp')}
        onClick={() => onStep(-1)}
      >
        <ArrowUp className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        className={iconBtn}
        disabled={last}
        aria-label={t('layout.moveDown')}
        title={t('layout.moveDown')}
        onClick={() => onStep(1)}
      >
        <ArrowDown className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        className={cn(iconBtn, 'hover:bg-danger/10 hover:text-danger')}
        aria-label={t('layout.hide', { title })}
        title={t('layout.hide', { title })}
        onClick={onHide}
        data-testid={`bento-hide-${tile.id}`}
      >
        <EyeOff className="size-4" aria-hidden />
      </button>
    </div>
  );
}
