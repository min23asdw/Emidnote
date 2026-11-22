import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Bookmark, CheckCircle2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SheetWizard } from '../useSheetWizard';
import { Group } from './parts';

/** Save the current mapping and formats under a name; saved ones are listed and can be deleted. */
export function TemplateBar({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    await w.actions.save(n);
    setSaved(n);
    setName('');
  };
  return (
    <section className="space-y-3 border-t border-border/70 pt-5" aria-label={t('sheet.template.title')}>
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Bookmark className="size-4 text-muted-foreground" aria-hidden />
        {t('sheet.template.title')}
      </h3>
      <form
        onSubmit={(e) => void onSubmit(e)}
        className="flex items-center gap-1 rounded-2xl bg-muted/60 p-1 ring-1 ring-border/50"
      >
        <input
          className="h-10 min-w-0 flex-1 rounded-xl bg-transparent px-3 text-sm placeholder:text-muted-foreground"
          aria-label={t('sheet.template.name')}
          placeholder={t('sheet.template.name')}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" size="sm" className="h-10 rounded-xl" disabled={!name.trim()}>
          {t('sheet.template.save')}
        </Button>
      </form>
      {saved && (
        <p role="status" className="flex items-center gap-1.5 px-1 text-sm text-positive">
          <CheckCircle2 className="size-4" aria-hidden />
          {t('sheet.template.saved', { name: saved })}
        </p>
      )}
      {w.templates.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">{t('sheet.template.none')}</p>
      ) : (
        <Group>
          {w.templates.map((tpl) => (
            <li key={tpl.id} className="flex items-center justify-between gap-2 py-1 pr-1 pl-4">
              <span className="min-w-0 text-sm break-words">{tpl.name}</span>
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full text-danger hover:bg-danger/10"
                aria-label={t('sheet.template.delete', { name: tpl.name })}
                onClick={() => void w.actions.remove(tpl.id)}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </Group>
      )}
    </section>
  );
}
