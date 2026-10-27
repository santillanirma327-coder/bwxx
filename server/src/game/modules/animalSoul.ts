import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { Player } from '../player.ts'; import type { HeroSave } from './hero.ts';
import { HeroModule } from './hero.ts'; import { BagModule, StorageType, BAG_VOLUME } from './bag.ts'; import { pushRoleData } from './role.ts';
import { removeItemById } from '../services/item.ts'; import { addByLabel, getByLabel } from '../services/wallet.ts';
import { animalSoulActive, animalSoulList, type AnimalSoulSave } from '../services/animalSoulState.ts';
import { sendBagError } from './error.ts';
import { resourceLabelOfItem } from '../services/attrs.ts';
class AnimalSoulError extends Error {}
function integer(v: unknown, min = 0, max = 0x7fffffff): number {
 if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) throw new AnimalSoulError('兽灵参数或存档无效'); return v;
}
function checked(ctx: GameContext): AnimalSoulSave {
 const p = ctx.session.player!, old = p.read<AnimalSoulSave>('animalSoul'); if (!old) return { owned: {} };
 if (!old.owned || typeof old.owned !== 'object' || Array.isArray(old.owned)) throw new AnimalSoulError('兽灵拥有记录无效');
 const seen = new Set<number>(), heroes = p.read<HeroSave>('hero')?.heroes ?? [];
 for (const [id, e] of Object.entries(old.owned)) {
  if (String(integer(Number(id), 1)) !== id || !ctx.world.deps.data.record('animal_soul_data', '2', id) || !e) throw new AnimalSoulError('兽灵记录无效');
  integer(e.expire); integer(e.hero_id); integer(e.red, 0, 1);
  if (e.hero_id && (seen.has(e.hero_id) || !heroes.some(h => h.id === e.hero_id))) throw new AnimalSoulError('兽灵武将引用冲突');
  if (e.hero_id) seen.add(e.hero_id);
 }
 return structuredClone(old);
}
function gate(ctx: GameContext) {
 const lev = ctx.world.deps.data.record<any>('animal_soul_data', '1', 'open_lev')?.val;
 if (!Number.isSafeInteger(lev) || ctx.session.player!.lev < lev) throw new AnimalSoulError('10级开启兽灵');
}
function changed(ctx: GameContext, save: AnimalSoulSave, ids: number[], expired = false) {
 const p = ctx.session.player!;
 new HeroModule().pushList(ctx.session); pushRoleData(ctx.session);
 for (const id of new Set(ids)) {
  const entry = save.owned[id], hero = p.read<HeroSave>('hero')?.heroes.find(h => h.id === entry?.hero_id);
  ctx.session.send(20702, { type: expired || !animalSoulActive(entry, ctx.world.now()) ? 1 : 0, soul_id: id, expire: entry?.expire ?? 0, hero_id: hero?.id ?? 0, base_id: hero?.base_id ?? 0, red_dot_status: entry?.red ?? 0 });
 }
 p.afterCommit(() => ctx.world.invalidateRank?.());
}
function atomic(ctx: GameContext, body: (ctx: GameContext) => void, bag = false) {
 const p = ctx.session.player!, original = ctx.session, session = Object.create(original);
 session.send = (cmd: number, value: Record<string, unknown>) => { const copy = structuredClone(value); p.afterCommit(() => original.send(cmd, copy)) };
 try { p.commitMutation(() => body({ ...ctx, session })); }
 catch (error) {
  ctx.world.log.error('兽灵保存失败 rid=' + p.rid + ': ' + String(error));
  if (bag) sendBagError(ctx, 2150031); else original.send(ctx.cmd, { res: 0, msg: error instanceof AnimalSoulError ? error.message : '兽灵保存失败，请重试' });
 }
}
/** The native gp34 action always uses exactly one selected instance. */
export function useAnimalSoul(ctx: GameContext): void {
 if (!ctx.session.player) return;
 atomic(ctx, ctx => {
  const p = ctx.session.player!, data = ctx.world.deps.data; gate(ctx);
  const id = integer(ctx.data.id, 1); if (ctx.data.quantity !== 1) throw new AnimalSoulError('请逐个使用兽灵道具');
  const bag = p.read<any>('bag'), items = bag?.items;
  if (!Array.isArray(items) || new Set(items.map(i => i.id)).size !== items.length) throw new AnimalSoulError('背包实例无效');
  if (items.length + BAG_VOLUME > 32767) throw new AnimalSoulError('背包空间异常，请先整理物品');
  for (const i of items) { integer(i.id, 1); integer(i.base_id, 1); integer(i.num, 1); integer(i.bind, 0, 1); }
  const item = items.find(i => i.id === id), row = item && data.record<any>('animal_soul_data', '3', item.base_id), cfg = item && data.record<any>('item_data', 'get_data', item.base_id);
  if (!item || !row || row.item_id !== item.base_id || cfg?.group !== 34 || cfg.use_type !== 1 || item.lev || (item.exattr?.length ?? 0)) throw new AnimalSoulError('兽灵道具不存在或已培养');
  for (const h of p.read<HeroSave>('hero')?.heroes ?? []) for (const [key, list] of Object.entries(h)) if (key.endsWith('_list') && key !== 'field_list' && Array.isArray(list) && list.some((e: any) => e.id === id)) throw new AnimalSoulError('道具正在使用');
  const save = checked(ctx), soul = integer(row.soul_id, 1), seconds = integer(row.time), now = integer(ctx.world.now()), previous = save.owned[soul];
  if (!data.record('animal_soul_data', '2', soul)) throw new AnimalSoulError('兽灵原配置缺失');
  const active = animalSoulActive(previous, now);
  if (active && previous.expire === 0) {
   const rows = row.return && typeof row.return === 'object' ? Object.values<any>(row.return) : [];
   if (rows.length !== 1 || rows[0].type !== 'gain' || rows[0].label !== 'item' || ![2, 4].includes(rows[0].base_id)) throw new AnimalSoulError('重复兽灵返还配置无效');
   const reward = rows[0], label = resourceLabelOfItem(reward.base_id), amount = integer(reward.num, 1);
   if (label !== 'gold' && label !== 'coin') throw new AnimalSoulError('重复兽灵资源映射无效');
   integer(getByLabel(p, label) + amount, 0, 0xffffffff); if (!addByLabel(p, label, amount)) throw new AnimalSoulError('返还失败');
  } else {
   // Local duration policy: add the original duration to the later of now and remaining expiry.
   const expire = seconds === 0 ? 0 : integer(Math.max(now, active ? previous.expire : 0) + seconds);
   save.owned[soul] = { expire, hero_id: active ? previous.hero_id : 0, red: 1 };
  }
  if (!removeItemById(p, id, 1)) throw new AnimalSoulError('兽灵道具不足');
  p.set('animalSoul', save); ctx.session.send(17000, new BagModule().payload(p, StorageType.backpack)); changed(ctx, save, [soul]);
 }, true);
}
/** Tick and login cleanup never grants items, and only notifies after a durable expiry. */
export function settleAnimalSoul(ctx: GameContext, notify = true): void {
 const p = ctx.session.player; if (!p) return;
 const save = p.read<AnimalSoulSave>('animalSoul');
 const ids = Object.entries(save?.owned ?? {}).filter(([, e]) => Number.isSafeInteger(e?.expire) && e.expire > 0 && e.expire <= ctx.world.now()).map(([id]) => Number(id));
 if (!ids.length) return;
 const original = ctx.session, session = Object.create(original); session.send = (cmd: number, value: Record<string, unknown>) => { const copy = structuredClone(value); p.afterCommit(() => original.send(cmd, copy)) };
 try { p.commitMutation(() => { const next = checked(ctx); for (const id of ids) delete next.owned[id]; p.set('animalSoul', next); if (notify) changed({ ...ctx, session }, next, ids, true) }); }
 catch (error) { ctx.world.log.error('兽灵到期保存失败，将重试: ' + String(error)); }
}
export class AnimalSoulModule implements GameModule {
 readonly name = 'animalSoul';
 register(reg: ModuleRegistrar): void {
  reg.on(20700, ctx => { if (ctx.session.player) ctx.session.send(20700, { active_list: animalSoulList(ctx.world.deps.data, ctx.session.player, ctx.world.now()) }) });
  reg.on(20701, ctx => this.mutate(ctx)); reg.on(20704, ctx => this.mutate(ctx));
  reg.on(20703, ctx => {
   const p = ctx.session.player; if (!p) return;
   if (!Object.values(p.read<AnimalSoulSave>('animalSoul')?.owned ?? {}).some(e => e?.red === 1)) { ctx.session.send(20703, {}); return }
   atomic(ctx, ctx => { const save = checked(ctx); for (const e of Object.values(save.owned)) e.red = 0; p.set('animalSoul', save); ctx.session.send(20703, {}) });
  });
 }
 onEnter(ctx: GameContext): void { const p = ctx.session.player; if (!p) return; settleAnimalSoul(ctx, false); ctx.session.send(20700, { active_list: animalSoulList(ctx.world.deps.data, p, ctx.world.now()) }) }
 private mutate(ctx: GameContext): void {
  if (!ctx.session.player) return;
  atomic(ctx, ctx => {
   gate(ctx); const p = ctx.session.player!, id = integer(ctx.data.hero_id, 1), heroes = p.read<HeroSave>('hero')?.heroes ?? [], matches = heroes.filter(h => h.id === id);
   if (matches.length !== 1) throw new AnimalSoulError('武将不存在或实例重复');
   const hero = matches[0]; if (hero.replace_status || p.read<any>('general')?.pending?.[id] !== undefined) throw new AnimalSoulError('请先保存或取消武将置换');
   const save = checked(ctx), now = ctx.world.now(), old = Object.entries(save.owned).find(([, e]) => e.hero_id === id), ids: number[] = [];
   if (ctx.cmd === 20704) {
    if (!old) throw new AnimalSoulError('该武将未佩戴兽灵');
    if (!animalSoulActive(old[1], now)) delete save.owned[old[0]];
    else { old[1].hero_id = 0; old[1].red = 0; }
    ids.push(Number(old[0]));
   }
   else {
    const soul = integer(ctx.data.soul_id, 1), entry = save.owned[soul];
    if (!ctx.world.deps.data.record('animal_soul_data', '2', soul) || !animalSoulActive(entry, now)) throw new AnimalSoulError('兽灵未激活或已经到期');
    if (old && Number(old[0]) !== soul) {
     if (!animalSoulActive(old[1], now)) delete save.owned[old[0]];
     else { old[1].hero_id = 0; old[1].red = 0; }
     ids.push(Number(old[0]));
    }
    entry.hero_id = id; entry.red = 0; ids.push(soul);
   }
   p.set('animalSoul', save); changed(ctx, save, ids); ctx.session.send(ctx.cmd, { res: 1, msg: '' });
  });
 }
}
