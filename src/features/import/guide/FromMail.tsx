import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Mail } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';

/**
 * On the Import page: where the files come from (user feedback). Two buttons, one per mailbox, each opening its
 * guide; Outlook is marked as not supported yet.
 */
export function FromMail() {
  const { t } = useTranslation();
  const card =
    'flex min-h-16 items-center gap-3 rounded-card border bg-card p-4 shadow-sm transition hover:border-primary/50 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
  return (
    <section className="space-y-3" aria-labelledby="from-mail-title" data-testid="from-mail">
      <div>
        <h2 id="from-mail-title" className="font-semibold">
          {t('guide.fromMail.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('guide.fromMail.lead')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {/* The way most users will take (user feedback: green and inviting, so it is the obvious next click). */}
        <Link
          to="/import/gmail"
          className="group flex min-h-20 items-center gap-3 rounded-card bg-primary p-4 text-primary-foreground shadow-md ring-primary/30 transition hover:-translate-y-0.5 hover:shadow-lg hover:ring-4 focus-visible:ring-4 focus-visible:outline-none"
          data-testid="from-gmail"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-foreground/15">
            <Mail className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2 text-base font-semibold">
              {t('guide.fromMail.gmail')}
              <span className="rounded-full bg-primary-foreground/20 px-2 text-xs font-medium">
                {t('guide.fromMail.recommended')}
              </span>
            </span>
            <span className="block text-sm text-primary-foreground/85">{t('guide.fromMail.gmailSub')}</span>
          </span>
          <ChevronRight className="size-6 shrink-0 transition group-hover:translate-x-1" aria-hidden />
        </Link>
        <Link to="/import/outlook" className={cn(card, 'bg-card/60')} data-testid="from-outlook">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#0a64d6]/10 text-[#0a64d6]">
            <Mail className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              {t('guide.fromMail.outlook')} <Badge tone="warn">{t('guide.fromMail.soon')}</Badge>
            </span>
            <span className="block text-sm text-muted-foreground">{t('guide.fromMail.outlookSub')}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
      </div>
    </section>
  );
}
