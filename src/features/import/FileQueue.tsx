import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import type { FileState } from '@/import/coordinator';
import type { QueueEntry } from './importService';

const TONE: Record<FileState, BadgeTone> = {
  queued: 'neutral',
  reading: 'info',
  parsing: 'info',
  ok: 'positive',
  warn: 'warn',
  error: 'negative',
  duplicate: 'neutral',
  unsupported: 'accent',
  skipped: 'neutral',
  failed: 'negative',
};

/** Problems first, then active files; capped so a 1,000-file batch never renders 1,000 rows. */
const ORDER: FileState[] = [
  'error',
  'failed',
  'warn',
  'parsing',
  'reading',
  'skipped',
  'unsupported',
  'duplicate',
  'queued',
  'ok',
];
const MAX_ROWS = 60;

export function FileQueue({ entries, states }: { entries: QueueEntry[]; states: Map<string, FileState> }) {
  const { t } = useTranslation();
  const counts = new Map<FileState, number>();
  for (const e of entries) {
    const s = states.get(e.key) ?? 'queued';
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const rows = [...entries]
    .map((e) => ({ ...e, state: states.get(e.key) ?? ('queued' as FileState) }))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))
    .slice(0, MAX_ROWS);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2" data-testid="queue-counts">
        {ORDER.filter((s) => counts.get(s)).map((s) => (
          <Badge key={s} tone={TONE[s]} data-state={s}>
            {t(`import.state.${s}`)} <span className="num ml-1">{counts.get(s)}</span>
          </Badge>
        ))}
      </div>
      {rows.length > 0 && (
        <ul className="mt-3 max-h-72 divide-y overflow-auto rounded-lg border text-sm">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="truncate">{r.fileName}</span>
              <Badge tone={TONE[r.state]}>{t(`import.state.${r.state}`)}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
