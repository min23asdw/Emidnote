import { useTranslation } from 'react-i18next';
import { Scale } from 'lucide-react';
import { Card, CardTitle } from '@/components/ui/card';
import { Rich } from '@/features/import/guide/GuidePieces';

interface Section {
  id: string;
  title: string;
  items: string[];
}

/**
 * Privacy Notice, Terms of Use and the Dime! disclaimer on one page (spec §14), linked from the footer. The text
 * lives in legal.{th,en}.json; "**bold**" marks the key words.
 */
export function LegalPage() {
  const { t } = useTranslation();
  const sections = t('legal.sections', { returnObjects: true }) as Section[];
  return (
    <article className="mx-auto max-w-3xl space-y-4" data-testid="legal">
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Scale className="size-6 text-primary" aria-hidden /> {t('legal.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('legal.updated')}</p>
        <p className="text-sm">{t('legal.lead')}</p>
      </header>
      <nav aria-label={t('legal.toc')} className="flex flex-wrap gap-2 text-sm">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded-full bg-muted px-3 py-1 hover:bg-border">
            {s.title}
          </a>
        ))}
      </nav>
      {sections.map((s) => (
        <Card key={s.id} id={s.id} className="scroll-mt-32 space-y-3">
          <CardTitle>{s.title}</CardTitle>
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            {s.items.map((item, i) => (
              <li key={i}>
                <Rich text={item} />
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </article>
  );
}
