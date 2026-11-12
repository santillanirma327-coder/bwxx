/** Complete original catalogs and an explicitly local one-off registration window. No player writes. */
import type {GameData} from '../../data/configLoader.ts';
import type {Descriptor} from './rewards.ts';

type Row = Record<string, any>;
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown, min = 1, max = 0x7fffffff): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const fail = (): never => {throw Error('七日目标配置或期限异常');};
const taskTypes = new Set([1,5,9,15,20,21,22,24,26,29,30,31,32,34,35,36,37,38,39,59]);
const targetTypes = new Set([5,9,26,29,35]);
export interface GoalTask {id: number; day: number; type: number; triggers: number[]; target?: number; value: number; previous?: number; next?: number; rewards: Descriptor[]}
export interface GoalGift {id: number; day: number; limit: number; price: number; originalPrice: number; rewards: Descriptor[]}
export interface GoalChest {id: number; required: number; rewards: Descriptor[]}
export interface GoalDay {day: number; tasks: number[]; gifts: number[]; tabs: number[]}
export interface GoalCatalog {days: GoalDay[]; tasks: GoalTask[]; gifts: GoalGift[]; chests: GoalChest[]}

function ids(value: unknown): number[] {
  if (typeof value !== 'string' || !/^[1-9]\d*(,[1-9]\d*)*$/.test(value)) fail();
  const list = value.split(',').map(Number);
  if (list.some(n => !integer(n)) || new Set(list).size !== list.length) fail();
  return list;
}
function link(value: unknown): number | undefined {if (value === '') return; if (!integer(value)) fail(); return value;}
function triggers(value: unknown): number[] {
  if (integer(value)) return [value];
  if (typeof value !== 'string' || !/^[1-9]\d*(;[1-9]\d*)+$/.test(value)) fail();
  const list = value.split(';').map(Number);
  if (list.some(n => !integer(n)) || new Set(list).size !== list.length) fail();
  return list;
}
function gains(data: GameData, raw: unknown): Descriptor[] {
  if (!object(raw) || !Object.keys(raw).length) fail();
  return Object.entries(raw).map(([key, d]) => {
    if (!/^(0|[1-9]\d*)$/.test(key) || !object(d) || d.type !== 'gain' || d.label !== 'item' ||
        !integer(d.base_id) || !integer(d.num) || d.bind !== 1 || !data.record('item_data', 'get_data', d.base_id)) fail();
    return {type: 'gain', label: 'item', base_id: d.base_id, bind: 1, num: d.num};
  });
}
function price(raw: unknown): number {
  if (!object(raw) || Object.keys(raw).length !== 1) fail();
  const d = Object.values(raw)[0];
  if (!object(d) || d.type !== 'loss' || d.label !== 'item' || d.base_id !== 2 || d.bind !== 1 || !integer(d.num, 0)) fail();
  return d.num;
}
export function sevenGoalCatalog(data: GameData): GoalCatalog {
  const days: GoalDay[] = data.records<Row>('seven_day_goal_data', '1').map(row => {
    if (!integer(row.day, 1, 7)) fail();
    const tabs = ids(row.tab_id);
    if (!tabs.some(n => n < 100) || !tabs.some(n => n >= 100)) fail();
    return {day: row.day, tasks: ids(row.task_list), gifts: ids(row.gift_list), tabs};
  }).sort((a,b) => a.day-b.day);
  if (days.length !== 7 || days.some((day,i) => day.day !== i+1)) fail();
  const taskDays = new Map<number, GoalDay>(), giftDays = new Map<number, GoalDay>();
  for (const day of days) {
    for (const id of day.tasks) {if (taskDays.has(id)) fail(); taskDays.set(id, day);}
    for (const id of day.gifts) {if (giftDays.has(id)) fail(); giftDays.set(id, day);}
  }
  const tasks: GoalTask[] = data.records<Row>('seven_day_goal_data', '2').map(row => {
    const day = taskDays.get(row.task_id);
    if (!integer(row.task_id) || !day || !day.tabs.includes(row.goal_type) || !integer(row.goal_type, 100) || !taskTypes.has(row.task_type) ||
        !integer(row.value) || row.value !== row.client_value || ![1,2].includes(row.update_type)) fail();
    if (targetTypes.has(row.task_type) && !integer(row.target)) fail();
    return {id: row.task_id, day: day.day, type: row.task_type, triggers: triggers(row.trigger_type), target: targetTypes.has(row.task_type) ? row.target : undefined,
      value: row.value, previous: link(row.pre_id), next: link(row.after_id), rewards: gains(data, row.award)};
  }).sort((a,b) => a.id-b.id);
  if (tasks.length !== taskDays.size || tasks.length > 32767 || new Set(tasks.map(t => t.id)).size !== tasks.length) fail();
  const byTask = new Map(tasks.map(task => [task.id, task]));
  for (const task of tasks) {
    if (task.previous !== undefined && byTask.get(task.previous)?.next !== task.id || task.next !== undefined && byTask.get(task.next)?.previous !== task.id) fail();
    const seen = new Set<number>(); let node: GoalTask | undefined = task;
    while (node) {if (seen.has(node.id)) fail(); seen.add(node.id); node = node.next === undefined ? undefined : byTask.get(node.next);}
  }
  const gifts: GoalGift[] = data.records<Row>('seven_day_goal_data', '3').map(row => {
    const day = giftDays.get(row.gift_id), cost = price(row.current_price), original = price(row.origin_price);
    if (!integer(row.gift_id) || !day || row.day !== day.day || !integer(row.buy_times, 1, 32767) || original < cost ||
        (day.gifts[0] === row.gift_id ? cost !== 0 : cost === 0)) fail();
    return {id: row.gift_id, day: day.day, limit: row.buy_times, price: cost, originalPrice: original, rewards: gains(data, row.award)};
  }).sort((a,b) => a.id-b.id);
  if (gifts.length !== giftDays.size || new Set(gifts.map(gift => gift.id)).size !== gifts.length) fail();
  const chests: GoalChest[] = data.records<Row>('seven_day_goal_data', '4').map(row => {
    if (!integer(row.id) || !integer(row.num, 1, 32767)) fail();
    return {id: row.id, required: row.num, rewards: gains(data, row.award)};
  }).sort((a,b) => a.id-b.id);
  if (chests.length !== 4 || chests.some((chest,i) => chest.id !== i+1 || i > 0 && chest.required <= chests[i-1].required)) fail();
  return {days, tasks, gifts, chests};
}

/** Seven unlock days plus one claim day, in Shanghai calendar days; never a rolling renewal. */
export function sevenGoalWindow(created: number, now: number) {
  if (!integer(created, 0) || !integer(now, 0, Number.MAX_SAFE_INTEGER) || now < created) fail();
  const start = Math.floor((created+28800)/86400)*86400-28800, end = start+8*86400;
  if (!integer(end)) fail();
  return {created, start, end, day: Math.min(7, Math.floor((now-start)/86400)+1), active: now < end};
}
