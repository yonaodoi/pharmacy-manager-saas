import { useEffect, useState } from 'react';
import { fetchBusinessDayInfo, type BusinessDayInfo } from '@/lib/local-db';
import { millisecondsUntilBusinessMidnight } from '@/lib/businessTime';

export function useBusinessDay() {
  const [businessDay, setBusinessDay] = useState<BusinessDayInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let loading = false;
    let timer: number | undefined;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const info = await fetchBusinessDayInfo();
        if (!active) return;
        setBusinessDay((previous) => previous?.businessDate === info.businessDate && previous.businessTimeZone === info.businessTimeZone ? previous : info);
        setError(null);
        timer = window.setTimeout(refresh, Math.max(1000, millisecondsUntilBusinessMidnight(new Date(), info.businessTimeZone) + 500));
      } catch (reason) {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : String(reason));
        timer = window.setTimeout(refresh, 60_000);
      } finally {
        loading = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (timer !== undefined) window.clearTimeout(timer);
      void refresh();
    };
    void refresh();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return { businessDay, error };
}
