import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, FileDown, FileUp, Mail } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';

/**
 * "Import from Outlook" (user feedback): not supported yet. Outlook exports a mailbox as .pst, which EmidNote can't
 * read; the page says so and offers what works today (the PDFs, or e-mails saved as .eml).
 */
export function OutlookGuidePage() {
  const { t } = useTranslation();
  const o = (k: string) => t(`guide.outlook.${k}`);
  const ways = [
    { key: 'pdf', icon: FileDown },
    { key: 'eml', icon: Mail },
  ];
  return (
    <article className="mx-auto max-w-3xl space-y-6" data-testid="outlook-guide">
      <Link to="/import" className="inline-flex min-h-11 items-center gap-1 text-sm text-primary underline">
        <ArrowLeft className="size-4" aria-hidden /> {t('guide.back')}
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold sm:text-3xl">{o('title')}</h1>
          <Badge tone="warn">{o('badge')}</Badge>
        </div>
        <p className="text-lg">{o('lead')}</p>
        <p className="text-muted-foreground">{o('why')}</p>
      </header>

      <section className="space-y-3" aria-labelledby="outlook-ways">
        <h2 id="outlook-ways" className="text-lg font-semibold">
          {o('meanwhile')}
        </h2>
        <ol className="grid gap-3 sm:grid-cols-2">
          {ways.map(({ key, icon: Icon }, i) => (
            <li key={key}>
              <Card className="h-full space-y-2">
                <div className="flex items-center gap-2">
                  <span className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <h3 className="font-semibold">
                    {i + 1}. {o(`${key}.title`)}
                  </h3>
                </div>
                <p className="text-sm text-muted-foreground">{o(`${key}.body`)}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/import"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm"
        >
          <FileUp className="size-4" aria-hidden /> {t('guide.gmail.s11.go')}
        </Link>
        <span className="text-sm text-muted-foreground">
          {o('gmailToo')}{' '}
          <Link to="/import/gmail" className="text-primary underline">
            {o('toGmail')}
          </Link>
        </span>
      </div>
    </article>
  );
}
