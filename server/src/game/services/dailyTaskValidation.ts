import type { Player } from '../player.ts';

const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown, max: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

/** Missing legacy fields are allowed; existing claim evidence must not become defaults. */
export function assertDailyTaskSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('日常任务存档异常，请联系管理员修复'); };
  if (!object(raw)) return fail();
  if (raw.day !== undefined && raw.day !== '') {
    if (typeof raw.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.day)) return fail();
    const stamp = Date.parse(raw.day + 'T00:00:00Z');
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== raw.day) return fail();
  }
  if (raw.tasks !== undefined) {
    if (!object(raw.tasks)) return fail();
    for (const [id, task] of Object.entries(raw.tasks)) {
      // 30501/30502 use int32 task IDs and uint16 progress; status is 0/1/2.
      if (!/^[1-9]\d*$/.test(id) || !integer(Number(id), 0x7fffffff)
        || !object(task) || !integer(task.progress, 0xffff) || !integer(task.status, 2)) return fail();
    }
  }
  if (raw.boxes !== undefined && (!Array.isArray(raw.boxes)
    || [...raw.boxes].some((index: unknown) => !integer(index, 3)) || new Set(raw.boxes).size !== raw.boxes.length)) return fail();
}

/** Install before reading, so rejected queries and logins also protect later saves. */
export function assertDailyTaskState(player: Player): void {
  player.readValidated('dailyTask', assertDailyTaskSave);
}
