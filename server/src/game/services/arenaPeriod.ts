/** 本服擂台周约定：北京时间周一00:00开始，计数、宝箱和倒计时共用。 */
const DAY = 86400;
const SHANGHAI_OFFSET = 8 * 3600;

export function arenaDay(now: number): string {
  return new Date((now + SHANGHAI_OFFSET) * 1000).toISOString().slice(0, 10);
}

export function arenaPeriod(now: number): { key: string; start: number; end: number } {
  const localDay = Math.floor((now + SHANGHAI_OFFSET) / DAY);
  const day = new Date(localDay * DAY * 1000);
  const monday = localDay - (day.getUTCDay() + 6) % 7;
  const thursday = new Date((monday + 3) * DAY * 1000);
  const year = thursday.getUTCFullYear();
  const week = Math.ceil(((thursday.getTime() - Date.UTC(year, 0, 1)) / (DAY * 1000) + 1) / 7);
  const start = monday * DAY - SHANGHAI_OFFSET;
  return { key: `${year}-W${String(week).padStart(2, '0')}`, start, end: start + 7 * DAY };
}
