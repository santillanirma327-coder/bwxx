/** Real source projections and successful-action counters. The caller owns persistence. */
import type {GameContext} from '../types.ts';
import {assertHeroProgressSave} from './heroProgressValidation.ts';
import {assertDungeonProgressState} from './dungeonProgressValidation.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {assertTravelProgressSave} from './travelState.ts';
import {endlessFloorsFromSave} from './progress.ts';
import {sevenGoalCatalog, sevenGoalWindow, type GoalCatalog, type GoalTask} from './sevenGoalRules.ts';
import {sevenGoalState, saveSevenGoal, goalCounterNames, type SevenGoalSave} from './sevenGoalState.ts';
import type {Player} from '../player.ts';
import {markSystemDirty} from './systemSync.ts';

type Row = Record<string, any>;
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, min = 0): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= 0x7fffffff;
const fail = (): never => {throw Error('七日目标进度来源异常，请保留原档修复');};
const contexts=new WeakMap<Player,GameContext>();
export function bindSevenGoal(ctx:GameContext):void {if(ctx.session.player)contexts.set(ctx.session.player,ctx);}
function field(raw: Row | undefined, key: string): number {
  const n = raw?.[key]; if (n === undefined) return 0; if (!int(n)) fail(); return n;
}
function scalarSource(raw: unknown, fields: string[]): void {
  if (raw === undefined) return; if (!object(raw)) fail(); for (const name of fields) field(raw,name);
}

/** No get/defaults or peek-only shortcuts: cold SQL and legitimate pending both participate. */
export function sevenGoalProgress(ctx: GameContext, save: SevenGoalSave, catalog = sevenGoalCatalog(ctx.world.deps.data)): Map<number, number> {
  const p=ctx.session.player!, data=ctx.world.deps.data;
  assertEconomicState(ctx,['recharge','bag']); p.assertModuleSource('bag');p.assertModuleSource('recharge');
  const heroes=heroSource(ctx);assertDungeonProgressState(p);p.readValidated('travel',assertTravelProgressSave);
  const hangup=p.readValidated<Row>('hangup', raw=>scalarSource(raw,['passCount']));
  const treasure=p.readValidated<Row>('treasure',raw=>scalarSource(raw,['accDraw']));
  for(const key of ['hero','dungeon','travel','hangup','treasure'] as const)p.assertModuleSource(key);
  const dungeon=p.read<Row>('dungeon'), travel=p.read<Row>('travel'), recharge=p.read<Row>('recharge');
  let weapon=0;
  for(const item of p.read<Row>('bag')?.items??[]) if(data.record<Row>('item_data','get_data',item.base_id)?.group===11) {
    const lev=item.lev??item.exattr?.find((a:Row)=>a.type===2)?.value??0;
    if(!int(lev)||lev>0&&!data.record('hero_weapon_data','strengthen',lev))fail(); weapon=Math.max(weapon,lev);
  }
  const cum=recharge?.vip_cum??{}, current=new Map<number,number>();
  for(const task of catalog.tasks) {
    let n: number;
    switch(task.type) {
      case 30:n=save.logins.includes(task.day)?1:0;break;
      case 31:n=field(recharge,'total_yuan');break;
      case 22:n=field(hangup,'passCount');break;
      case 1:if(!int(p.lev,1))fail();n=p.lev;break;
      case 20:n=endlessFloorsFromSave(dungeon);break;
      case 21:n=field(dungeon?.trial,dungeon?.trial?.verifiedBest===undefined?'best':'verifiedBest');break;
      case 26:n=task.target===1?save.counters.warRecruit??0:field(cum,'recruitFamous');break;
      case 24:n=field(cum,'arenaFight');break;
      case 29:n=save.counters[task.target===5?'heroFuse5':'heroFuse6']??0;break;
      case 34:n=travel?.finished.length??0;break;
      case 35:n=save.counters.travelPurple??0;break;
      case 36:n=save.counters.travelRefresh??0;break;
      case 37:n=weapon;break;
      case 32:n=save.counters.guildFete??0;break;
      case 15:n=field(cum,'guildDungeon');break;
      case 38:n=save.counters.trialDispatch??0;break;
      case 39:n=field(treasure,'accDraw');break;
      case 59:n=save.counters.mazeEvents??0;break;
      case 5:n=heroes.filter((h:Row)=>h.lev>=task.target!).length;break;
      case 9:n=heroes.filter((h:Row)=>h.star>=task.target!).length;break;
      default:fail();
    }
    if(!int(n))fail(); current.set(task.id,Math.min(task.value,Math.max(n,save.tasks[task.id]?.progress??0)));
  }
  return current;
}

function heroSource(ctx:GameContext):Row[] {
  const data=ctx.world.deps.data;
  const player=ctx.session.player!,value=player.readValidated<Row>('hero',(raw,previous?:unknown)=>{
    assertHeroProgressSave(raw,previous);if(raw===undefined)return;
    const ids=new Set<number>();
    for(const h of (raw as Row).heroes) {
      const base=data.record<Row>('hero_data','heroBase',h.base_id);
      if(!int(h.id,1)||ids.has(h.id)||!base||!int(h.lev,1)||!int(h.star,1)||h.star>base.max_star)fail();ids.add(h.id);
    }
  });player.assertModuleSource('hero');return value?.heroes??[];
}
/** Capture actual owned-roster maxima before consumption/reset and after successful training/acquisition. */
export function rememberSevenGoalHeroes(player:Player):void {
  const ctx=contexts.get(player);if(!ctx||ctx.session.player!==player)return;
  const catalog=sevenGoalCatalog(ctx.world.deps.data),save=sevenGoalState(ctx,catalog);
  if(!sevenGoalWindow(save.created,save.observed).active)return;
  const heroes=heroSource(ctx);let changed=false;
  for(const task of catalog.tasks)if(task.type===5||task.type===9) {
    const n=Math.min(task.value,heroes.filter(h=>(task.type===5?h.lev:h.star)>=task.target!).length),old=save.tasks[task.id];
    if(n>(old?.progress??0)){save.tasks[task.id]={progress:n,claimed:old?.claimed??false};changed=true;}
  }
  if(changed){saveSevenGoal(ctx,save,catalog);player.afterCommit(()=>markSystemDirty(player,'sevenGoal'));}
}

/** Existing cumulative providers own these changes; capture their real values and refresh the original panel after commit. */
export function observeSevenGoal(ctx:GameContext):void {
  const p=ctx.session.player;if(!p||!ctx.world.modules?.some(m=>m.name==='sevenGoal'))return;
  const catalog=sevenGoalCatalog(ctx.world.deps.data),save=sevenGoalState(ctx,catalog);
  if(sevenGoalWindow(save.created,save.observed).active)captureGoalProgress(save,sevenGoalProgress(ctx,save,catalog));
  saveSevenGoal(ctx,save,catalog);p.afterCommit(()=>markSystemDirty(p,'sevenGoal'));
}

/** Detached evaluation preserves earned progress and never marks future pages claimable. */
export function goalTaskView(task: GoalTask, save: SevenGoalSave, progress: ReadonlyMap<number,number>) {
  const period=sevenGoalWindow(save.created,save.observed), claimed=save.tasks[task.id]?.claimed??false;
  const value=progress.get(task.id)??0;
  const chain=task.previous===undefined||save.tasks[task.previous]?.claimed===true;
  return {task_id:task.id,progress:value,status:claimed?2:period.active&&task.day<=period.day&&chain&&value>=task.value?1:0};
}
export function captureGoalProgress(save: SevenGoalSave, progress: ReadonlyMap<number,number>): void {
  for(const [id,n] of progress) if(n>0||save.tasks[id]) save.tasks[id]={progress:Math.max(n,save.tasks[id]?.progress??0),claimed:save.tasks[id]?.claimed??false};
}

/** Successful handlers call inside their existing transaction; disabled until the module is installed. */
export function recordSevenGoal(ctx: GameContext, key: typeof goalCounterNames[number], amount=1): void {
  if(!ctx.session.player||!ctx.world.modules?.some(m=>m.name==='sevenGoal'))return;
  if(!goalCounterNames.includes(key)||!int(amount,1))fail();
  const catalog=sevenGoalCatalog(ctx.world.deps.data), save=sevenGoalState(ctx,catalog);
  if(!sevenGoalWindow(save.created,save.observed).active){saveSevenGoal(ctx,save,catalog);return;}
  const n=(save.counters[key]??0)+amount;if(!int(n))fail();save.counters[key]=n;
  saveSevenGoal(ctx,save,catalog);
  ctx.session.player.afterCommit(()=>markSystemDirty(ctx.session.player!,'sevenGoal'));
}
