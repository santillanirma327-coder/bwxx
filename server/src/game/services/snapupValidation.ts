const DAY = 86400;
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export function snapupWeekStart(now: number): number {
  const day = Math.floor((now + 28800) / DAY), weekday = (new Date(day * DAY * 1000).getUTCDay() + 6) % 7;
  return (day - weekday) * DAY - 28800;
}
export function assertSnapupSave(raw: unknown): void {
  if (raw === undefined) return;
  if (!object(raw) || raw.giftBought !== undefined && (!object(raw.giftBought)
    || Object.values(raw.giftBought).some(v => typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0))
    || raw.snapupWeek !== undefined && (!Number.isSafeInteger(raw.snapupWeek) || raw.snapupWeek < 0 || snapupWeekStart(raw.snapupWeek) !== raw.snapupWeek))
    throw Error('礼包购买记录异常');
}
