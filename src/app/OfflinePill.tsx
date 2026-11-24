import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Follows the browser's online state (initial value from navigator.onLine). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Calm reassurance while offline: everything is stored on this device, so nothing is lost. */
export function OfflinePill() {
  const { t } = useTranslation();
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="status"
      className="pointer-events-auto rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-md"
      data-testid="offline-pill"
    >
      {t('app.offline')}
    </div>
  );
}
