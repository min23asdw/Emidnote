import { useState } from 'react';
import * as RadixDialog from '@radix-ui/react-dialog';
import { useTranslation } from 'react-i18next';
import { Coffee, ExternalLink, Heart, X } from 'lucide-react';
import './supportBubble.css';

// A plain link, not Ko-fi's widget: the CSP allows no third-party script and the app makes no requests.
const KOFI_URL = 'https://ko-fi.com/I2I11F95L5';

/**
 * Round button in the bottom-right corner that opens a small chat-style card with the PromptPay QR and a Ko-fi
 * link. The QR is served from the app itself, so nothing reaches a third party until the user taps the link.
 */
export function SupportBubble() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <RadixDialog.Root open={open} onOpenChange={setOpen}>
      <RadixDialog.Trigger
        className="support-fab pointer-events-auto flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground"
        aria-label={t('app.support')}
        title={t('app.support')}
        data-testid="support-open"
      >
        {open ? <X className="size-5" aria-hidden /> : <Coffee className="size-5" aria-hidden />}
      </RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Content
          className="support-pop fixed right-4 bottom-20 z-50 w-[min(18rem,calc(100vw-2rem))] overflow-hidden rounded-card border bg-card shadow-xl"
          data-testid="support"
        >
          <div className="flex items-center gap-3 bg-primary px-4 py-3 text-primary-foreground">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-foreground/20">
              <Coffee className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <RadixDialog.Title className="font-semibold">{t('app.support')}</RadixDialog.Title>
              <RadixDialog.Description className="text-xs opacity-85">{t('app.supportLead')}</RadixDialog.Description>
            </div>
            <RadixDialog.Close
              className="rounded-full p-1 transition hover:bg-primary-foreground/20"
              aria-label={t('app.close')}
            >
              <X className="size-4" aria-hidden />
            </RadixDialog.Close>
          </div>
          <div className="flex flex-col items-center gap-2 p-4 text-sm">
            <img
              src="/promptpay.png"
              alt={t('app.promptpay')}
              width={200}
              height={200}
              className="rounded-lg border"
              data-testid="promptpay-qr"
            />
            <span className="text-xs text-muted-foreground">{t('app.promptpay')}</span>
            <a
              href={KOFI_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="kofi-btn mt-1 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 font-semibold"
              data-testid="support-link"
            >
              <Heart className="size-4 fill-current" aria-hidden />
              {t('app.kofi')}
              <ExternalLink className="size-3.5 opacity-80" aria-hidden />
            </a>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
