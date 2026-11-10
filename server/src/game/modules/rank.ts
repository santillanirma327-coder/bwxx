/**
 * 排行榜（协议 15001）。
 *
 *   S15001 {type, page, num} -> R15001 {type, page, num, total, list[], self_rank, self_val1..4, desc, is_worship}
 *
 * `RankConst.RankType`（客户端硬编码）:
 *   2=战力 3=主线 4=跑男 5=过关斩将 6=军团 7=擂台 8=税收 9=群雄逐鹿 10=快速
 *   11=游历 12=远征 13=冒险 14=吉祥 15=冒险2 16=仙境 17=武将榜 18=跨服武将榜
 *   19=神兽 20=跨服神兽 21~24=四国之路(魏蜀吴群) 25/26=跨服活动
 *   客户端默认展示 `gRankList=[2,3,4,5,6,7]`
 *
 * ★ 数据来源：我们把**所有玩家**（含离线，从 DB 取）排序，而不是只排在线玩家，
 *   否则重启后榜单会空。实现方式见 `world.rankSnapshot()`（role 模块提供角色摘要缓存）。
 *   目前实现的榜：**2 战力 / 3 主线 / 4 过关斩将 / 5 守卫荆州 / 6 军团 / 7 擂台**，其余返回空列表（客户端会显示"暂无数据"）。
 *
 * `looks` 要带上（客户端用头像/头像框渲染每行），所以行数据里附 `buildLooks(player)`。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { buildLooks } from './role.ts';
import { computeFightCapacity } from './role.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { addRes, getWallet } from '../services/wallet.ts';
import { pushGainPopup } from '../services/rewards.ts';
import { getDungeonSave } from '../services/dungeonState.ts';
import { artifactCollectionScore, heroCollectionScore, compareCollection, crossRankUnlocked } from '../services/crossRank.ts';
import type { CollectionScore, RankExtra } from '../services/crossRank.ts';
import { rankDetailsHidden } from '../services/systemSettings.ts';
import { quickRanked, quickTerm } from '../services/quickActivity.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import {enqueueRankQuery} from '../services/rankQueryBatch.ts';

/** 客户端 `RankConst.RankType` */
export const RANK_TYPE = {
  fc: 2,
  campaign: 3,
  /** 4 = 过关斩将**普通**（过关斩将面板左侧「排行前三」发的就是它） */
  runningMan: 4,
  /** 5 = 守卫荆州，独立历史最高关数 */
  endlessTrial: 5,
  guild: 6,
  arena: 7,
  /** 25 = 过关斩将**困难**（`hard_tower_data` 的层数） */
  ggzj: 25,
} as const;

/** 一页多少条 */
const PAGE_SIZE = 20;
/** 每次膜拜给的声望 */
const WORSHIP_PRESTIGE = 50;
const WORSHIP_TYPES = new Set<number>([2,3,4,5,6,18,20]);
const FULL_SCORE_TYPES = new Set<number>([21,22,23,24]);

/** 膜拜记录（每榜每天一次） */
export interface WorshipSave {
  /** 上次记录的日期（YYYY-MM-DD），跨天清空 */
  day: string;
  /** 今天已膜拜的榜类型 */
  types: number[];
}

export function getWorshipSave(player: Player): WorshipSave {
  return player.get<WorshipSave>('rankWorship', () => ({ day: '', types: [] }));
}

function worshipDay(ctx: GameContext): string {
  return new Date((ctx.world.now()+8*3600)*1000).toISOString().slice(0,10);
}

interface RankRow {
  rank: number;
  id: number;
  role_id: number;
  name: string;
  zone_id: number;
  platform: string;
  lev: number;
  career: number;
  sex: number;
  image: number;
  looks: { key: number; val: number; str: string }[];
  val1: number;
  val2: number;
  val3: number;
  val4: number;
  desc: string;
  extra: RankExtra[];
}

/** 榜单里的一个条目（来自 world 的玩家摘要） */
export interface RankEntry {
  player: Player;
  /** 战力 */
  fc: number;
  /** 主线关卡 */
  stage: number;
  /** 擂台积分 */
  arenaPoint: number;
  /** ★ 过关斩将**普通**已通关层数（= `dungeon_data` type 1 里通关的最高层） */
  runningMan: number;
  trialBest?: number;
  /** ★ 过关斩将**困难**已通关层数（`role['rgman'].hard_pass`） */
  ggzj: number;
}

interface ScoredRankEntry {
  e: Pick<RankEntry, 'player'>;
  val1: number;
  desc: string;
}

export class RankModule implements GameModule {
  readonly name = 'rank';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S15001, (ctx) => ctx.deferReadQueries && [2, 3, 4, 5, 6, 7, 10, 25, 26].includes(Number(ctx.data.type) || RANK_TYPE.fc)
      ? enqueueRankQuery(ctx, context => this.onQuery(context)) : this.onQuery(ctx));
    reg.on(NProto.S15006, (ctx) => this.onWorship(ctx));
  }

  /**
   * 膜拜榜首（协议 15006）。
   * 客户端成功后会把该榜的 `is_worship` 置 1（红点消失）。
   *
   * ★ 配置里**没有专门的膜拜奖励表**，所以按最贴近设定的做法：**每个榜每天可膜拜一次**，
   *   给 声望（`RES_ATTR.prestige`，即 `arena_data` 里用的那个资源）。
   *   每个榜一次，五个本服按钮独立记录。膜拜对象就是该榜第一名（自己第一时也允许，官方同）。
   */
  private onWorship(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.type);
    if (!Number.isSafeInteger(type) || !WORSHIP_TYPES.has(type)) {
      ctx.session.send(NProto.R15006, { res: 0, msg: '该排行榜不支持膜拜', type });
      return;
    }
    const populated = [18,20].includes(type) ? this.crossRows(ctx,type).length>0
      : type===RANK_TYPE.guild ? this.guildRows(ctx).length>0
      : this.scoredEntries(ctx,type).some(s=>s.e.player.row.zone_id===player.row.zone_id&&
        (![4,5].includes(type)||s.val1>0));
    if(!populated){ctx.session.send(NProto.R15006,{res:0,msg:'该排行榜暂无上榜数据',type});return;}
    const view = previewPlayer(player), save = getWorshipSave(view);
    const day = worshipDay(ctx);
    if (save.day >= day && save.types.includes(type)) {
      ctx.session.send(NProto.R15006, { res: 0, msg: '今天已经膜拜过该榜单了', type });
      return;
    }
    // R12011.prestige is uint32; a rejected grant must leave the board and pending saves untouched.
    const prestige = Number(getWallet(view).res[String(RES_ATTR.prestige)] ?? 0);
    if (!Number.isSafeInteger(prestige) || prestige < 0 || prestige > 0xffffffff - WORSHIP_PRESTIGE) {
      ctx.session.send(NProto.R15006, { res: 0, msg: '声望余额异常或已达上限，请先使用声望', type });
      return;
    }
    try {
      player.commitMutation(() => {
        const save = getWorshipSave(player);
        if (save.day < day) { save.day = day; save.types = []; }
        save.types.push(type);
        player.markDirty('rankWorship');
        addRes(player, RES_ATTR.prestige, WORSHIP_PRESTIGE);
      });
    } catch (error) {
      ctx.world.log.error(`排行榜膜拜保存失败: ${String(error)}`);
      ctx.session.send(NProto.R15006, { res: 0, msg: '膜拜奖励保存失败，请稍后重试', type });
      return;
    }
    ctx.session.send(NProto.R15006, { res: 1, msg: '', type });
    pushGainPopup(ctx.session,{items:[],assets:[{label:'prestige',num:WORSHIP_PRESTIGE}]});
    ctx.world.log.info(`排行榜膜拜 rid=${player.rid} type=${type} 声望+${WORSHIP_PRESTIGE}`);
    ctx.world.invalidateRank();
  }

  /** 取某个榜的排序值；返回 null 表示该榜未实现 */
  private valueOf(type: number, e: RankEntry): { val1: number; desc: string } | null {
    if (type >= 21 && type <= 24) {
      const first = (type + 87) * 10000;
      let pass = 0;
      for (const [key, history] of Object.entries(getDungeonSave(previewPlayer(e.player)).his)) {
        const layer = Number(key) - first;
        if (history.count > 0 && layer > 0 && layer <= 600) pass = Math.max(pass, layer);
      }
      return {val1:pass,desc:`${pass}层`};
    }
    switch (type) {
      case RANK_TYPE.fc:
        return { val1: e.fc, desc: '' };
      case RANK_TYPE.campaign:
        return { val1: e.stage, desc: `${e.stage}关` };
      /**
       * ★★ 过关斩将（普通）= `dungeon_data` type 1 的已通关层数。
       *
       * 过关斩将面板左侧「排行前三」发的就是 `S15001 {type: 4, page: 1, num: 3}`
       * （`RankCtrl.send15001(RankConst.RankType.runningMan, 1, 3, true)`），
       * 客户端 `updateRank` 读 `list[i].name` + `list[i].val1.dataNum`，自己拼「[0]层」
       * —— 所以 **`val1` 必须是层数**，原来这里没有 case（返回 null）→ 榜空 → 永远"暂无"。
       *
       * `endlessTrial`(5) 是独立守卫荆州，必须读取trialBest。
       */
      case RANK_TYPE.runningMan:
        return { val1: e.runningMan, desc: `${e.runningMan}层` };
      case RANK_TYPE.endlessTrial:
        return { val1: e.trialBest ?? 0, desc: `${e.trialBest ?? 0}关` };
      /** 困难模式（`hard_tower_data` 的 1~1200 层） */
      case RANK_TYPE.ggzj:
        return { val1: e.ggzj, desc: `${e.ggzj}层` };
      case RANK_TYPE.arena:
        return { val1: e.arenaPoint, desc: `${e.arenaPoint}分` };
      default:
        return null;
    }
  }

  /** Only compute the score consumed by these boards; other boards retain the full contract. */
  private scoredEntries(ctx: GameContext, type: number): ScoredRankEntry[] {
    if (type === RANK_TYPE.campaign) return ctx.world.rankEntries('campaign').map(e => ({e, val1: e.stage, desc: `${e.stage}关`}));
    if (type === RANK_TYPE.endlessTrial) return ctx.world.rankEntries('trial').map(e => ({e, val1: e.trialBest, desc: `${e.trialBest}关`}));
    if (type === RANK_TYPE.ggzj) return ctx.world.rankEntries('hardTower').map(e => ({e, val1: e.ggzj, desc: `${e.ggzj}层`}));
    if (type === RANK_TYPE.fc) return ctx.world.rankEntries('fc').map(e => ({e, val1: e.fc, desc: ''}));
    if (type === RANK_TYPE.arena) return ctx.world.rankEntries('arena').map(e => ({e, val1: e.arenaPoint, desc: `${e.arenaPoint}分`}));
    if (type === RANK_TYPE.runningMan) return ctx.world.rankEntries('runningMan').map(e => ({e, val1: e.runningMan, desc: `${e.runningMan}层`}));
    if (!FULL_SCORE_TYPES.has(type)) return [];
    return ctx.world.rankEntries().flatMap(e => {
      const value = this.valueOf(type, e);
      return value ? [{e, ...value}] : [];
    });
  }

  private onQuery(ctx: GameContext): void {
    const type = Number(ctx.data.type) || RANK_TYPE.fc;
    const page = Math.max(1, Math.floor(Number(ctx.data.page) || 1));
    const num = Math.max(1, Math.min(50, Math.floor(Number(ctx.data.num) || PAGE_SIZE)));
    const player = ctx.session.player;
    if(type===RANK_TYPE.guild){this.onGuildQuery(ctx,page,num);return;}
    if(type===10){this.onQuickQuery(ctx,page,num);return;}
    if(type===26){this.onYanshanQuery(ctx,page,num);return;}
    if([18,20].includes(type)){this.onCrossQuery(ctx,type,page,num);return;}

    /** 全体玩家（含离线）摘要：world 缓存 + 在线刷新 */
    /** 层数榜：一层都没过的不进榜（否则前三全是「0层」） */
    const isLadder =
      type === RANK_TYPE.runningMan || type === RANK_TYPE.endlessTrial || type === RANK_TYPE.ggzj || type >= 21 && type <= 24;
    const scored = this.scoredEntries(ctx, type).filter(({e, val1}) =>
      (!player || e.player.row.zone_id === player.row.zone_id) && (!isLadder || val1 > 0));
    scored.sort((a, b) => b.val1 - a.val1 || a.e.player.rid - b.e.player.rid);

    const start = (page - 1) * num;
    const slice = scored.slice(start, start + num);
    const list: RankRow[] = slice.map((it, i) => {
      const p = it.e.player;
      return {
        rank: start + i + 1,
        id: p.rid,
        role_id: p.rid,
        name: p.name,
        zone_id: Number(p.row.zone_id ?? 1),
        platform: '',
        lev: Number(p.row.lev ?? 1),
        career: Number(p.row.career ?? 0),
        sex: Number(p.row.sex ?? 1),
        image: 0,
        looks: buildLooks(p),
        val1: it.val1,
        val2: 0,
        val3: 0,
        val4: 0,
        desc: it.desc,
        extra: [],
      };
    });

    let selfRank = 0;
    let selfVal1 = 0;
    let selfDesc = '';
    if (player) {
      const idx = scored.findIndex((s) => s.e.player.rid === player.rid);
      if (idx >= 0) {
        selfRank = idx + 1;
        selfVal1 = scored[idx].val1;
        if (type === RANK_TYPE.campaign) selfDesc = scored[idx].desc;
      }
    }

    /**
     * `is_worship`: 0 = 今天还没膜拜过这个榜（客户端显示红点），1 = 已膜拜。
     * 客户端 `RankModel.scmd15001Handler` 里 `worship_dic[type] = (0 == is_worship)`，
     * 红点状态直接由它决定。
     */
    let worshiped = 0;
    if (player && WORSHIP_TYPES.has(type)) {
      const ws = getWorshipSave(previewPlayer(player));
      const day = worshipDay(ctx);
      if (ws.day >= day && ws.types.includes(type)) worshiped = 1;
    }

    ctx.session.send(NProto.R15001, {
      type,
      page,
      num,
      total: scored.length,
      list,
      self_rank: selfRank,
      self_val1: selfVal1,
      self_val2: 0,
      self_val3: 0,
      self_val4: 0,
      desc: selfDesc,
      is_worship: WORSHIP_TYPES.has(type) && scored.length>0 ? worshiped : 1,
    });
  }

  /** Native flame-path board: difficulty first, then stars; include persisted offline progress. */
  private onYanshanQuery(ctx: GameContext, page: number, num: number): void {
    const player = ctx.session.player;
    const scored = ctx.world.rankEntries('yanshan').flatMap(entry => {
      const p = entry.player;
      if (entry.difficulty === undefined || (player && p.row.zone_id !== player.row.zone_id)) return [];
      return [{ player: p, difficulty: entry.difficulty, stars: entry.stars }];
    }).sort((a, b) => b.difficulty - a.difficulty || b.stars - a.stars || a.player.rid - b.player.rid);
    const start = (page - 1) * num;
    const list: RankRow[] = scored.slice(start, start + num).map((score, i) => {
      const p = score.player;
      return { rank: start + i + 1, id: p.rid, role_id: p.rid, name: p.name, zone_id: p.row.zone_id,
        platform: '', lev: p.lev, career: p.row.career, sex: p.row.sex, image: 0, looks: buildLooks(p),
        val1: score.difficulty, val2: score.stars, val3: 0, val4: 0, desc: '', extra: [] };
    });
    const self = scored.findIndex(score => score.player.rid === player?.rid);
    ctx.session.send(NProto.R15001, { type: 26, page, num, total: scored.length, list, self_rank: self + 1,
      self_val1: self >= 0 ? scored[self].difficulty : 0, self_val2: self >= 0 ? scored[self].stars : 0,
      self_val3: 0, self_val4: 0, desc: '', is_worship: 1 });
  }

  /** Real collection rankings over the local database, with privacy enforced on the wire. */
  private onQuickQuery(ctx:GameContext,page:number,num:number):void{
    const rows=quickRanked(ctx.world,quickTerm(ctx.world));
    const entries=new Map((rows.length?ctx.world.rankEntries('profile'):[]).map(e=>[e.player.rid,e]));
    const list:RankRow[]=rows.slice(0,200).flatMap(row=>{
      const e=entries.get(row.rid);if(!e)return [];
      const p=e.player;
      return[{rank:row.rank,id:p.rid,role_id:p.rid,name:p.name,zone_id:p.row.zone_id,platform:'',
        lev:p.lev,career:p.row.career,sex:p.row.sex,image:0,
        looks:buildLooks(p).map(look=>look.key===3&&!look.val?{...look,val:10501001}:look),
        val1:row.times,val2:0,val3:0,val4:0,desc:'',extra:[]}];
    });
    const own=rows.find(r=>r.rid===ctx.session.player?.rid);
    ctx.session.send(NProto.R15001,{type:10,page,num,total:list.length,list:list.slice((page-1)*num,page*num),
      self_rank:own?.rank??0,self_val1:own?.times??0,self_val2:0,self_val3:0,self_val4:0,desc:'',is_worship:1});
  }

  /** Real collection rankings over the local database, with privacy enforced on the wire. */
  private crossRows(ctx:GameContext,type:number):RankRow[]{
    if(!crossRankUnlocked(ctx.world))return [];
    const scored:{player:Player;score:CollectionScore}[]=[];
    for(const source of ctx.world.crossRankPlayers()){
      const player=source;
      const score=type===18?heroCollectionScore(player,ctx.world.deps.data):artifactCollectionScore(player,ctx.world.deps.data);
      if(score)scored.push({player,score});
    }
    // Stable local entry order is role creation order; no generated players.
    scored.sort((a,b)=>compareCollection(a.score,b.score)||a.player.rid-b.player.rid);
    return scored.slice(0,50).map(({player:p,score},index)=>{
      const hidden=rankDetailsHidden(p,type),looks=buildLooks(p).map(look=>
        look.key===3&&!look.val?{...look,val:10501001}:look);
      return {rank:index+1,id:p.rid,role_id:p.rid,name:p.name,zone_id:p.row.zone_id,platform:'',
        lev:p.lev,career:p.row.career,sex:p.row.sex,image:0,looks,
        val1:score.val1,val2:score.val2,val3:score.val3,
        val4:Math.min(0xffffffff,Math.max(0,Math.trunc(computeFightCapacity(p,ctx.world.deps.data)))),
        desc:hidden?'hidden':'',extra:hidden?[]:score.extra};
    });
  }

  private onCrossQuery(ctx:GameContext,type:number,page:number,num:number):void{
    const rows=this.crossRows(ctx,type),player=ctx.session.player?previewPlayer(ctx.session.player):undefined;
    const own=rows.find(row=>row.id===player?.rid);
    const score=player&&crossRankUnlocked(ctx.world)
      ?(type===18?heroCollectionScore(player,ctx.world.deps.data):artifactCollectionScore(player,ctx.world.deps.data)):null;
    const save=player?getWorshipSave(player):undefined;
    ctx.session.send(NProto.R15001,{type,page,num,total:rows.length,list:rows.slice((page-1)*num,page*num),
      self_rank:own?.rank??0,self_val1:score?.val1??0,self_val2:score?.val2??0,self_val3:score?.val3??0,
      self_val4:own?.val4??0,desc:own?.desc??'',
      is_worship:rows.length&&!(save&&save.day>=worshipDay(ctx)&&save.types.includes(type))?0:1});
  }

  /** Durable guild roster, including offline members; the native panel expects leader identity and total FC. */
  private guildRows(ctx:GameContext):RankRow[]{
    const own=ctx.session.player;if(!own)return [];
    const entries=ctx.world.rankEntries('fc'),byId=new Map(entries.map(e=>[e.player.rid,e]));
    const rows:RankRow[]=[];
    for(const guild of ctx.world.deps.repo.allGuilds()){
      const leader=byId.get(guild.leader_id)?.player;
      if(!leader||leader.row.zone_id!==own.row.zone_id)continue;
      let members:Record<string,{rid:number}>;try{members=JSON.parse(guild.members);}catch{continue;}
      const actual=Object.keys(members).map(id=>byId.get(Number(id))).filter((e):e is (typeof entries)[number]=>!!e&&e.player.row.zone_id===own.row.zone_id&&e.player.row.guild_id===guild.guild_id);
      if(!actual.length)continue;
      const capacity=ctx.world.deps.data.record<{member_num:number}>('guild_data','4',Math.max(1,guild.lev))?.member_num??20;
      rows.push({rank:0,id:guild.guild_id,role_id:leader.rid,name:leader.name,zone_id:own.row.zone_id,platform:'',lev:leader.lev,
        career:leader.row.career,sex:leader.row.sex,image:0,looks:buildLooks(leader),val1:actual.reduce((n,e)=>n+e.fc,0),
        val2:guild.lev,val3:actual.length,val4:capacity,desc:guild.name,extra:[]});
    }
    rows.sort((a,b)=>b.val1-a.val1||a.id-b.id);rows.forEach((row,index)=>row.rank=index+1);return rows;
  }
  private onGuildQuery(ctx:GameContext,page:number,num:number):void{
    const player=ctx.session.player,rows=this.guildRows(ctx),own=rows.find(row=>row.id===player?.row.guild_id),save=player?getWorshipSave(previewPlayer(player)):undefined;
    ctx.session.send(NProto.R15001,{type:RANK_TYPE.guild,page,num,total:rows.length,list:rows.slice((page-1)*num,page*num),
      self_rank:own?.rank??0,self_val1:own?.val1??0,self_val2:own?.val2??0,self_val3:own?.val3??0,self_val4:own?.val4??0,desc:own?.desc??'',
      is_worship:rows.length&&!(save&&save.day>=worshipDay(ctx)&&save.types.includes(RANK_TYPE.guild))?0:1});
  }

  onEnter(_ctx: GameContext): void {
    /* 排行榜只在客户端请求时返回，进场不推 */
  }
}
