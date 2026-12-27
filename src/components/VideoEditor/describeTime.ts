import type { usePageText } from '@/i18n/usePageText';

export const describeTime = (t: ReturnType<typeof usePageText>['t'], seconds: number): string => {
  if (seconds < 55) {
    return t('About {count} seconds', { count: Math.max(5, Math.ceil(seconds / 5) * 5) });
  }
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes === 1 ? t('About 1 minute') : t('About {count} minutes', { count: minutes });
};
