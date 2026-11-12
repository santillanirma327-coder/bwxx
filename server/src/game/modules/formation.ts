/**
 * 阵容 / 布阵系统（协议段 140xx，最小可玩闭环 P1 的第 5 项）。
 *
 *   14012 S{type, sign} -> R{type, sign, pos_list[{pos,id}], assist_list[], hp_list[]}
 *     客户端进场请求 type=base(1), sign=hangup，出战阵容为空则战斗无队伍
 *
 * 存档结构: FormationSave { pos: { "位置": 武将实例id } }
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { findHero, getHeroes, HeroModule } from './hero.ts';
import { pushRoleData } from './role.ts';
import { markSystemDirty } from '../services/systemSync.ts';
/** 客户端错误码推送（R12199，MIGRATE-3.1） */
import { sendError } from './error.ts';
import { ErrorCode } from '../../core/errorCode.ts';
import { mazeEmbattle } from './activity/secret.ts';
import { getDungeonSave } from '../services/dungeonState.ts';
import {heroLinkConflict} from '../services/heroLinkState.ts';
import { assertFormationProgressState } from '../services/formationProgressValidation.ts';
import {mirrorFormationPacket} from '../services/duanMirrorTeams.ts';
import {WARLORDS_FORMATION_TYPE,warlordsFormationPacket,saveWarlordsTeam} from '../services/warlordsTeams.ts';

export interface FormationSave {
  /** 上阵位置 -> 武将实例 id（**主阵容**，`sign = hangup(1)`） */
  pos: Record<string, number>;
  /** Trial uses type=7/sign=0, which otherwise aliases the main formation. */
  trial?: Record<string, number>;
  /**
   * ★★★ **按 `sign` 分开存的其它阵容**（2026-10-04 新增）。
   *
   * 客户端在**军团副本 / 军团 BOSS / 竞技场**等玩法里会打开同一个布阵界面，
   * `S14010.sign`是EmbattleConst.embattleSecType：军团副本4、BOSS挑战5、抢夺6。
   * embattleType的10/14/15是另一组枚举，不能当sign。
   *
   * 原来 `onSave` **不分 sign，一律写主阵容** ⇒ 玩家为军团副本点一次「保存」，
   * **主阵容就被改成副本那 3 个人**（主线/挂机/战力全跟着变）—— 这是真数据损坏。
   * 现在：`sign == 1` 才写主阵容，其它 sign 写进这里，互不干扰。
   */
  bySign?: Record<string, Record<string, number>>;
}

export function getFormation(player: Player): FormationSave {
  assertFormationProgressState(player);
  return player.get<FormationSave>('formation', () => ({ pos: {} }));
}

export function getTrialFormation(player: Player): Record<string, number> {
  return getDungeonSave(player).endlessRun?.positions ?? getFormation(player).trial ?? getFormation(player).pos;
}

/**
 * ★★ 取某个 `sign` 的阵容（**主阵容 = `FormationSign.hangup(1)`**）。
 *
 * 非主阵容**没存过就回退主阵容** —— 客户端 `openEmbattle` 期望拿到一套可编辑的阵容，
 * 回空会让玩家每次都要重新上阵（而且 `18053` 会因"请先布阵"被拒）。
 */
export function getFormationFor(player: Player, sign: number): Record<string, number> {
  const save = getFormation(player);
  const s = Number(sign) || 0;
  /** ★ 0（武将面板「布阵」）与 1（主线/挂机）都是主阵容 */
  if (isMainSign(s)) return save.pos;
  return save.bySign?.[String(s)] ?? save.pos;
}

/**
 * `S14010` 收到的阵容该写哪里 —— **主阵容认 `sign = 0` 和 `1`**，其余按 sign 分开存。
 * 返回**实际写入的那张表**（直接把 `next` 写进去即可）。
 */
export function formationSlotFor(save: FormationSave, sign: number): Record<string, number> {
  const s = Number(sign) || 0;
  if (isMainSign(s)) return save.pos;
  save.bySign ??= {};
  save.bySign[String(s)] ??= {};
  return save.bySign[String(s)];
}

/** 站位枚举（与客户端一致，用于区分基础阵容/竞技场/跨服等） */
export const FormationType = {
  base: 1,
} as const;

export const FormationSign = {
  hangup: 1,
} as const;

/**
 * ★★★ **`sign = 0`（`embattleSecType.none`）也是主阵容**（2026-10-04 用户实测后定）。
 *
 * 客户端**武将面板的「布阵」按钮**是这么打开的（`main.beautified.js:85982`）：
 * ```js
 * clickBuZhenBtnHandler = function () {
 *   EmbattleCtrl.gInst().openEmbattle(EmbattleConst.embattleType.base)   // ★ 没传第 2 个参数
 * }
 * ```
 * ⇒ `m_embattleSgin` 是 `undefined` ⇒ 发出去的 `S14012/S14010` 里 **`sign = 0`**。
 *
 * 而客户端**完全靠服务端回显的 `sign` 决定按钮和收尾动作**（`udModelIt` 45526）：
 * ```
 * m == base ? (embattleSign == hangup(1) ? 「开始挑战」 : 「保存」) : …
 * executeSaveAction(type, sign) { type==base && sign==hangup(1) && HangupCtrl.reqChanllgeStage() }  // 直接打主线
 * sd14010Hdr: res!=0 && sign 不是任何已知玩法 ⇒ showErrorMsg("保存成功")
 * ```
 * 我们原来 `Number(ctx.data.sign) || hangup` 把 **0 强行改成 1** ⇒ 三个症状一起出现：
 * ① 界面按钮变成「开始挑战」（该是「保存」）；② 点一下**直接把主线打了**；③ **没有「保存成功」提示**。
 *
 * 所以：
 * - **回显**必须原样（0 就是 0）—— 这决定客户端的按钮与收尾动作
 * - **存档**上 0 与 1 都算**主阵容**（都是"编辑主线队伍"这一个东西）
 */
function isMainSign(sign: number): boolean {
  const s = Number(sign) || 0;
  // 用户指定普通过关斩将自动同步主阵容。客户端 runningMan 的 sign 为 3，
  // 查询和保存都使用主阵容，忽略旧 bySign[3]，但不删除历史存档。
  return s === 0 || s === 1 || s === 3;
}

const MAX_POS = 6;

export class FormationModule implements GameModule {
  readonly name = 'formation';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S14012, (ctx) => this.onQuery(ctx));
    reg.on(NProto.S14010, (ctx) => this.onSave(ctx));
  }

  /**
   * 14010 保存阵型（客户端点「保存」走的就是它）。
   *   S{type, sign, list[{pos,id}]} -> R{res, msg, sign}
   * ★ 之前遗漏了 14010 保存处理，
   *   导致客户端点保存后服务端什么都没做 —— 阵型不生效、战力不刷新、
   *   主线用的还是旧阵容。
   */
  private onSave(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    if(Number(ctx.data.type)===WARLORDS_FORMATION_TYPE){
      const sign=ctx.data.sign??0;
      try{if(sign!==0)throw Error('逐鹿布阵标识无效');saveWarlordsTeam(ctx,ctx.data.list);}
      catch(error){ctx.world.log.error(`逐鹿共享布阵保存拒绝: ${String(error)}`);ctx.session.send(NProto.R14010,{res:0,msg:error instanceof Error?error.message:'逐鹿布阵保存失败',sign:Number.isInteger(sign)&&Number(sign)>=0&&Number(sign)<=255?sign:0});return;}
      ctx.session.send(NProto.R14010,{res:1,msg:'逐鹿阵容已保存，开赛后调整于下期生效',sign:0});return;
    }
    if(ctx.data.type===39){ctx.session.send(NProto.R14010,{res:0,msg:'镜像布阵请使用专属保存协议',sign:Number(ctx.data.sign)||0});return;}
    /**
     * ★★ **`sign` 原样回显**（不要把 0 改成 1）：客户端 `udModelIt` / `executeSaveAction` /
     *   `sd14010Hdr` 全按它决定「保存」还是「开始挑战」、要不要直接打主线、要不要弹「保存成功」——
     *   详见 `isMainSign` 的长注释。存档上 0 与 1 都算主阵容（`formationSlotFor`）。
     */
    const sign = Number(ctx.data.sign ?? 0);
    const trial = Number(ctx.data.type) === 7;
    const reject = (code: number) => {
      sendError(ctx, code);
      ctx.session.send(NProto.R14010, { res: 0, msg: '阵容无效，请重新布阵', sign: Number.isInteger(sign) && sign >= 0 && sign <= 255 ? sign : 0 });
    };
    if (!Number.isInteger(sign) || sign < 0 || sign > 255 || !Array.isArray(ctx.data.list) || ctx.data.list.length > MAX_POS) {
      reject(ErrorCode.BAD_PARAM);
      return;
    }
    try { assertFormationProgressState(player); }
    catch { reject(ErrorCode.BAD_PARAM); return; }
    const list = ctx.data.list as { pos?: unknown; id?: unknown }[];
    const owned = new Set(getHeroes(player).heroes.map((h) => h.id));
    const next: Record<string, number> = {};
    const seen = new Set<number>();
    for (const it of list) {
      if (!it || typeof it !== 'object') {
        reject(ErrorCode.BAD_PARAM);
        return;
      }
      const pos = toNum(it.pos);
      const id = toNum(it.id);
      if (!Number.isInteger(pos) || pos < 1 || pos > MAX_POS || !Number.isSafeInteger(id) || id <= 0 || next[String(pos)] !== undefined || seen.has(id)) {
        reject(ErrorCode.BAD_PARAM);
        return;
      }
      if (!owned.has(id)) {
        reject(ErrorCode.ITEM_MISSING);
        return;
      }
      next[String(pos)] = id;
      seen.add(id);
    }
    if(heroLinkConflict(ctx.world.deps.data,player,seen)){ctx.session.send(NProto.R14010,{res:0,msg:'羁绊链接的武将不可同时上阵',sign});return;}
    if (trial) {
      const positions = getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000)).endlessRun?.positions;
      const locked = positions && Object.fromEntries(Object.entries(positions).filter(([,id]) => owned.has(id)));
      if (locked && (Object.keys(next).length !== Object.keys(locked).length ||
          Object.entries(locked).some(([pos, id]) => next[pos] !== id))) {
        ctx.session.send(NProto.R14010, { res: 0, msg: '本轮试练塔队伍已锁定，请先退出挑战', sign });
        return;
      }
    }
    /**
     * ★★★ **按 sign 分开存**：军团副本(4) / 军团BOSS(5,6) 等玩法
     * 都走同一个 `S14010`，原来不分 sign 一律覆盖主阵容 —— 玩家为副本保存一次，
     * 主线阵容就被改成副本那几个人（真数据损坏）。详见 `FormationSave.bySign` 的注释。
     */
    try {
      player.commitMutation(() => {
        if (trial) getFormation(player).trial = next;
        else {
          const slot = formationSlotFor(getFormation(player), sign);
          for (const k of Object.keys(slot)) delete slot[k];
          Object.assign(slot, next);
        }
        player.markDirty('formation');
      });
    } catch (e) {
      ctx.world.log.error(`保存阵型失败 rid=${player.rid}: ${(e as Error).message}`);
      ctx.session.send(NProto.R14010, { res: 0, msg: '阵容保存失败，请重试', sign });
      return;
    }
    if (!trial && isMainSign(sign)) { markSystemDirty(player, 'hero'); markSystemDirty(player, 'achieve'); }
    ctx.session.send(NProto.R14010, { res: 1, msg: '', sign });
    ctx.world.log.info(
      `保存阵型 rid=${player.rid} sign=${sign} 上阵 ${Object.keys(next).length} 人: ` +
        Object.entries(next).map(([p, id]) => `${p}->${id}`).join(',')
    );
    // 阵容变了 -> 推送角色数据，客户端战力立即刷新
    pushRoleData(ctx.session);
    /**
     * ★ 这里不要再发 R14012。
     *   14012 是「查询阵型」，客户端收到会切换成战斗准备态（按钮变「开始挑战」）；
     *   在 武将→布阵 页保存时应保持编辑态（按钮是「保存」）。
     */
  }

  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try { assertFormationProgressState(player); }
    catch (error) {
      ctx.world.log.error(`编队登录存档异常，保留原档: ${String(error)}`);
      ctx.session.send(NProto.R14012, { type: FormationType.base, sign: FormationSign.hangup, pos_list: [], assist_list: [], hp_list: [] });
      return;
    }
    const saved=player.read<FormationSave>('formation'),heroes=player.read<{heroes?:{id:number}[]}>('hero')?.heroes??[];
    if((!saved||Object.keys(saved.pos??{}).length===0)&&heroes.length>0){
      const original=ctx.session,session=Object.create(original);
      session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);player.afterCommit(()=>original.send(cmd,copy));};
      try{player.commitMutation(()=>{
        if(this.autoFill(player)){
          // Hero/role entry ran earlier; replace their pre-formation fields and power before announcing this team.
          new HeroModule().pushList(session);pushRoleData(session);
        }
        session.send(NProto.R14012,this.payload(player,FormationType.base,FormationSign.hangup));
      });}catch(error){
        ctx.world.log.error('初始阵容保存失败 rid='+player.rid+': '+String(error));sendError(ctx,2150031);
        original.send(NProto.R14012,{type:FormationType.base,sign:FormationSign.hangup,pos_list:[],assist_list:[],hp_list:[]});
      }
      return;
    }
    ctx.session.send(NProto.R14012, this.payload(player, FormationType.base, FormationSign.hangup));
  }

  private onQuery(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    if(Number(ctx.data.type)===WARLORDS_FORMATION_TYPE){
      try{ctx.session.send(NProto.R14012,warlordsFormationPacket(ctx));}
      catch(error){ctx.world.log.error(`逐鹿共享布阵查询拒绝: ${String(error)}`);ctx.session.send(NProto.R14012,{type:WARLORDS_FORMATION_TYPE,sign:0,pos_list:[],assist_list:[],hp_list:[]});}
      return;
    }
    if(ctx.data.type===39){
      try{ctx.session.send(NProto.R14012,mirrorFormationPacket(ctx));}
      catch(error){ctx.world.log.error(String(error));ctx.session.send(NProto.R14012,{type:39,sign:Number(ctx.data.sign)||0,pos_list:[],assist_list:[],hp_list:[]});}
      return;
    }
    try { assertFormationProgressState(player); }
    catch {
      const byte = (value: unknown) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 255 ? Number(value) : 0;
      ctx.session.send(NProto.R14012, { type: byte(Number(ctx.data.type) || FormationType.base), sign: byte(Number(ctx.data.sign) || 0), pos_list: [], assist_list: [], hp_list: [] });
      return;
    }
    getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    // 客户端只带了 {type, sign}，服务端回同结构 + 站位表
    const type = Number(ctx.data.type) || FormationType.base;
    /**
     * ★★ **原样回显 `sign`**（0 就回 0）。武将面板「布阵」入口发的是 `sign = 0`
     *   （`openEmbattle(base)` 没传 sign），客户端据此显示「保存」并弹「保存成功」；
     *   我们原来把它改成 1 ⇒ 界面变「开始挑战」，一点就**直接把主线打了**。
     */
    const sign = Number(ctx.data.sign) || 0;
    if (type === 25 && sign === 14) {
      ctx.session.send(NProto.R14012, { type, sign, ...mazeEmbattle(ctx, player) });
      return;
    }
    const heroIds = new Set(getHeroes(player).heroes.map((h) => h.id));
    /** ★ 按 sign 取（0/1 = 主阵容；其它玩法没存过会回退主阵容，见 `getFormationFor`） */
    const src = type === 7 ? getTrialFormation(player) : getFormationFor(player, sign);
    const pos_list = Object.entries(src)
      .map(([pos, id]) => ({ pos: Number(pos), id: Number(id) }))
      .filter((p) => heroIds.has(p.id));
    const run = type === 7 ? getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000)).endlessRun : undefined;
    const support = run?.support;
    ctx.session.send(NProto.R14012, {
      type,
      sign,
      pos_list,
      assist_list: support ? [support.panel] : [],
      hp_list: type === 7 ? Object.entries(getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000)).endlessRun?.hp ?? {}).flatMap(([id, hp]) => {
        const maximum = getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000)).endlessRun?.hpMax?.[id];
        // Legacy runs can still report death without inventing a maximum.
        if (!(maximum && maximum > 0) && hp > 0) return [];
        const foreign = support?.unit.id === Number(id);
        return [{ rid: foreign ? support.roleId : player.rid, id: foreign ? support.sourceHeroId : Number(id), hp: hp <= 0 ? 0 : Math.max(1, Math.min(10000, Math.round(hp / maximum! * 10000))) }];
      }) : [],
    });
  }

  /** 空阵容时自动把已有武将按顺序上阵，保证战斗有队伍 */
  autoFill(player: Player): boolean {
    const save = getFormation(player);
    if (Object.keys(save.pos).length > 0) return false;
    const heroes = getHeroes(player).heroes;
    const seen=new Set<number>();
    let pos = 1;
    for (const h of heroes) {
      if (pos > MAX_POS) break;
      if (!Number.isSafeInteger(h.id)||h.id<1||seen.has(h.id)||!findHero(player, h.id)) continue;
      // The reciprocal raw IDs also protect initial fill before a GameData reader is available.
      if(h.link_id&&seen.has(h.link_id)||heroes.some(v=>seen.has(v.id)&&v.link_id===h.id))continue;
      seen.add(h.id);
      save.pos[String(pos++)] = h.id;
    }
    if (pos > 1) player.markDirty('formation');
    return pos>1;
  }

  private payload(player: Player, type: number, sign: number): Record<string, unknown> {
    const save = getFormation(player);
    return {
      type,
      sign,
      pos_list: Object.entries(save.pos).map(([pos, id]) => ({ pos: Number(pos), id: Number(id) })),
      assist_list: [],
      hp_list: [],
    };
  }
}

function toNum(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
