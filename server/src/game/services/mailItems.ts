/** Physical mail rewards preserve per-copy instance attributes and commit with their mail marker. */
import type { GameContext } from '../types.ts';
import type { BagSave, ItemStack } from '../modules/initialSave.ts';
import { notifyBagChange, type Exattr } from './item.ts';
import { highestEquipmentId } from './equipmentIds.ts';
import { resourceLabelOfItem } from './attrs.ts';

export interface MailItemGrant {
  base_id: number;
  quantity: number;
  bind: number;
  lev?: number;
  exattr?: Exattr[];
}

const MAX_ID = 0x7fffffff, MAX_ROWS = 0x7fff;
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** R16000 has no lev field: the original native model reads the corresponding exattr. */
export function prepareMailItem(ctx: GameContext, item: MailItemGrant): void {
  if (resourceLabelOfItem(item.base_id)) {
    if (item.lev || item.exattr?.length) throw Error('邮件资源不能携带装备属性');
    return;
  }
  const row = ctx.world.deps.data.record<{group: number}>('item_data', 'get_data', item.base_id);
  if (!row) throw Error('邮件道具配置缺失');
  const levelType = ({3: 2, 11: 2, 22: 3, 25: 7} as Record<number, number>)[row.group];
  const levels = (item.exattr ?? []).filter(a => a.type === levelType).map(a => a.value);
  if (levels.some(value => value !== levels[0])) throw Error('邮件装备等级属性冲突');
  const level = item.lev ?? levels[0] ?? 0;
  if (!Number.isSafeInteger(level) || level < 0 || level > MAX_ROWS) throw Error('邮件装备等级超限');
  if (item.lev !== undefined && levels.length && level !== levels[0]) throw Error('邮件装备等级冲突');
  if ((item.exattr?.length ?? 0) > MAX_ROWS || (item.exattr ?? []).some(a => a.value > MAX_ID || Buffer.byteLength(a.desc, 'utf8') > 0xffff))
    throw Error('邮件装备属性超出背包协议范围');
  if (level && !levels.length) {
    item.exattr ??= [];
    item.exattr.push({type: levelType ?? 2, target: 0, value: level, desc: ''});
  }
  if (item.exattr?.length || item.lev !== undefined) item.lev = level;
}

function rosterFloor(raw: unknown): number {
  if (raw === undefined) return 0;
  if (!object(raw) || !Array.isArray(raw.heroes)) throw Error('邮件相关武将存档异常');
  for (const hero of raw.heroes) {
    if (!object(hero)) throw Error('邮件相关武将存档异常');
    for (const [key, list] of Object.entries(hero)) {
      if (key === 'field_list' || !key.endsWith('_list')) continue;
      if (!Array.isArray(list)) throw Error('邮件相关装备列表异常');
      for (const entry of list) {
        if (!object(entry) || entry.id !== undefined && (!Number.isSafeInteger(entry.id) || entry.id < 1 || entry.id > MAX_ID))
          throw Error('邮件相关装备编号异常');
      }
    }
  }
  return highestEquipmentId(raw);
}

/** Plan all stacks/copies first. There is one bag notification per mail, after the outer commit. */
export function grantMailItems(ctx: GameContext, rewards: readonly MailItemGrant[]): void {
  if (!rewards.length) return;
  const player = ctx.session.player!, repo = ctx.world.deps.repo;
  const existing = player.read<BagSave>('bag');
  const stackPlans = new Map<string, {item?: ItemStack; reward: MailItemGrant; num: number}>();
  const operations: ({item?: ItemStack; reward: MailItemGrant; num: number} | {reward: MailItemGrant})[] = [];
  let slots = 0;
  for (const reward of rewards) {
    if (reward.exattr?.length || reward.lev) { operations.push({reward}); slots += reward.quantity; continue; }
    const key = reward.base_id + ':' + reward.bind;
    let plan = stackPlans.get(key);
    if (!plan) {
      const item = existing?.items.find(i => i.base_id === reward.base_id && i.bind === reward.bind && (i.lev ?? 0) === 0 && (i.exattr === undefined || Array.isArray(i.exattr) && i.exattr.length === 0));
      plan = {item, reward, num: item?.num ?? 0}; stackPlans.set(key, plan);
      operations.push(plan);
      if (!item) slots++;
    }
    plan.num += reward.quantity;
    if (!Number.isSafeInteger(plan.num) || plan.num > MAX_ID) throw Error('邮件道具堆叠数量超限');
  }
  if ((existing?.items.length ?? 0) + slots > MAX_ROWS) throw Error('邮件装备超过背包协议容量');
  let next = existing?.next_id ?? 1000;
  if (slots) {
    const durable = repo.loadModule<unknown>(player.rid, 'hero', undefined);
    if (durable === undefined && repo.listModules(player.rid).includes('hero')) throw Error('邮件相关武将持久存档无法读取');
    const floor = Math.max(highestEquipmentId(undefined, existing), rosterFloor(durable), rosterFloor(player.read('hero')));
    if (!existing) next = Math.max(next, floor + 1);
    if (!Number.isSafeInteger(next) || next <= floor || next + slots > MAX_ID) throw Error('邮件装备编号冲突或已满');
  }
  const bag = existing ?? {items: [], next_id: next};
  for (const plan of operations) {
    if ('num' in plan) {
      if (plan.item) plan.item.num = plan.num;
      else bag.items.push({id: next++, base_id: plan.reward.base_id, bind: plan.reward.bind, num: plan.num});
    } else for (let i = 0; i < plan.reward.quantity; i++) {
      const reward = plan.reward;
      bag.items.push({id: next++, base_id: reward.base_id, bind: reward.bind, num: 1, lev: reward.lev ?? 0, exattr: structuredClone(reward.exattr ?? [])});
    }
  }
  bag.next_id = next;
  if (existing) player.markDirty('bag'); else player.set('bag', bag);
  notifyBagChange(player);
}
