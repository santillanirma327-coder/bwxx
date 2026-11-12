/**
 * 账号与角色模块: 心跳、服务器信息、登录、建角、进场、重连。
 *
 * 客户端链路（依据 LoginCtrl / NetMgr 源码）:
 *   连接成功 -> S10012 -> R10012{now, open_time}
 *              S10010(每2s) -> R10010{now}
 *   socketConnectedEvent -> S10000{account,tstamp,ticket,pf,zoneid,channel_reg,dispense,device_id,device_type,sign,cli_ver}
 *              -> R10000{code,msg,roles[],version}
 *   无角色时 -> S10004{realm,career,sex,name,reg_pf,zone_id,sdkuid} -> R10004{code,id,msg,name,pf,zone_id,sex,lev,vip_lev,gold,time}
 *   -> S10006{rid,time,ticket,currentpf} -> R10006{code,msg,timestamp,world_lev}  (重连走 S10007 -> R10007)
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { SessionState } from '../session.ts';
import { buildInitialSave } from './initialSave.ts';
import { settleOnlineGift } from './olgift.ts';
import { getDungeonSave } from '../services/dungeonState.ts';
import { assertHeroProgressState } from '../services/heroProgressValidation.ts';
import { assertBagProgressState } from '../services/welfareValidation.ts';
import { assertFormationProgressState } from '../services/formationProgressValidation.ts';
import { assertTacticsProgressState } from '../services/tacticsProgressValidation.ts';
import { assertWorldDiceProgressState } from '../services/worldDiceProgressValidation.ts';
import { atticState } from '../services/heroAtticState.ts';
import { assertRecruitState } from '../services/recruitState.ts';
import { assertLimitedRecruitState } from '../services/limitedRecruitStateValidation.ts';
import { assertHeroChooseState } from '../services/heroChooseStateValidation.ts';
import { assertNewHeroRecruitState } from '../services/newHeroRecruitStateValidation.ts';
import { assertEastHanState } from '../services/eastHanStateValidation.ts';
import { assertHorseDrawState } from '../services/horseDrawStateValidation.ts';
import {assertQuickActivityState} from '../services/quickActivityStateValidation.ts';
import {assertElrShopState} from '../services/elrShopStateValidation.ts';
import {assertMingzhaoScoreState} from '../services/mingzhaoScoreStateValidation.ts';
import {assertHardTowerQuotaState,hardTowerQuotaLimits} from '../services/hardTowerQuotaStateValidation.ts';
import {assertYanshanState} from '../services/yanshanStateValidation.ts';
import {assertArtifactSearchState} from '../services/artifactSearchStateValidation.ts';
import {assertDuanSource} from '../services/duanState.ts';
import {assertSevenGoalSource} from '../services/sevenGoalState.ts';
import {assertWarlordsSource} from '../services/warlordsState.ts';
import {assertIntroSource} from '../services/newbieActivityState.ts';
import {mingzhaoQuotaLimits} from '../services/mingzhaoQuotaStateValidation.ts';
import { assertJadeDrawState, assertPointDrawState, assertConsumeState, assertUpLevelState, assertChargeState, assertWeekendState } from '../services/activityDrawStateValidation.ts';
import { assertArtifactPavilionState } from '../services/artifactPavilionStateValidation.ts';
import { assertArtifactChooseState } from '../services/artifactChooseStateValidation.ts';
import {verifyLoginTicket, sessionTicketValid} from '../services/accessPolicy.ts';

const NAME_MIN = 2;
const NAME_MAX = 7;

export class LoginModule implements GameModule {
  readonly name = 'login';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S10016, ({session, world}) => {
      if (session.player && world.getOnline(session.player.rid) === session) session.noteUserActivity();
    });
    reg.on(NProto.S10010, (ctx) => ctx.reply(NProto.R10010, { now: ctx.world.now() }));
    reg.on(NProto.S10012, (ctx) =>
      ctx.reply(NProto.R10012, { now: ctx.world.now(), open_time: ctx.world.deps.config.openTime })
    );
    reg.on(NProto.S10014, (ctx) =>
      ctx.reply(NProto.R10014, { version: ctx.world.deps.config.clientVersion })
    );
    reg.on(NProto.S10000, (ctx) => this.onLogin(ctx));
    reg.on(NProto.S10002, (ctx) => this.onRoleList(ctx));
    reg.on(NProto.S10004, (ctx) => this.onCreateRole(ctx));
    reg.on(NProto.S10006, (ctx) => this.onEnterGame(ctx, false));
    reg.on(NProto.S10007, (ctx) => this.onEnterGame(ctx, true));
    reg.on(NProto.S10008, (ctx) => this.onCheckName(ctx));
  }

  /* --------------------------- 登录 --------------------------- */

  private onLogin(ctx: GameContext): void {
    const { session, data, world, reply } = ctx;
    const cfg = world.deps.config;
    const repo = world.deps.repo;

    const account = str(data.account);
    if (!account) {
      reply(NProto.R10000, { code: 0, msg: '账号信息缺失，请重新登录', roles: [], version: cfg.clientVersion });
      return;
    }

    const cliVer = str(data.cli_ver);
    session.clientVer = cliVer;
    if (cfg.allowClientVers.length > 0 && cliVer && !cfg.allowClientVers.includes(cliVer)) {
      reply(NProto.R10000, {
        code: 0,
        msg: `客户端版本过低(${cliVer})，请更新到 ${cfg.allowClientVers[cfg.allowClientVers.length - 1]}`,
        roles: [],
        version: cfg.clientVersion,
      });
      return;
    }

    const zoneId = Number(data.zoneid) || cfg.zoneId;
    const principal = cfg.authMode === 'ticket' ? verifyLoginTicket(cfg.authSecret, str(data.ticket), account, zoneId) : null;
    if (cfg.authMode === 'ticket' && (!principal || zoneId !== cfg.zoneId)) {
      reply(NProto.R10000, {code: 0, msg: '登录票据无效或已过期，请获取新的登录链接', roles: [], version: cfg.clientVersion});
      return;
    }
    const acc = repo.findOrCreateAccount({
      account,
      zoneId,
      pf: str(data.pf),
      channel: str(data.channel_reg),
      sdkUid: '',
      deviceId: str(data.device_id),
    });

    if (acc.banned) {
      world.log.warn(`封停账号尝试登录: ${account} (${acc.ban_reason})`);
      reply(NProto.R10000, {
        code: 0,
        msg: acc.ban_reason || '账号已被封停，请联系客服',
        roles: [],
        version: cfg.clientVersion,
      });
      session.close();
      return;
    }

    // A login on an existing socket must not replace the owner of dirty state.
    if (session.player && !this.leaveCurrentRole(ctx)) {
      reply(NProto.R10000, { code: 0, msg: '当前角色保存失败，请稍后重试', roles: [], version: cfg.clientVersion });
      return;
    }
    repo.touchAccountLogin(acc.id);
    session.entryGeneration += 1;
    session.account = acc;
    session.authPrincipal = principal;
    session.state = SessionState.logged;
    world.log.info(`登录成功 account=${account} uid=${acc.id} pf=${str(data.pf)} ver=${cliVer} 来自 ${session.remote}`);

    const roles = repo.listRoles(acc.id, zoneId);
    reply(NProto.R10000, {
      code: 1,
      msg: '',
      roles: roles.map((r) => ({
        rid: BigInt(r.rid),
        name: r.name,
        career: r.career,
        sex: r.sex,
        lev: r.lev,
        reg_time: r.created_at,
      })),
      version: cfg.clientVersion,
    });
  }

  private onRoleList(ctx: GameContext): void {
    const { session, world, reply } = ctx;
    if (!session.account || (world.deps.config.authMode === 'ticket' && !sessionTicketValid(session, world.deps.config))) {
      reply(NProto.R10002, { role_list: [] });
      return;
    }
    const roles = world.deps.repo.listRoles(session.account.id, session.account.zone_id);
    reply(NProto.R10002, {
      role_list: roles.map((r) => ({
        role_id: BigInt(r.rid),
        role_name: r.name,
        career: r.career,
        sex: r.sex,
        lev: r.lev,
      })),
    });
  }

  private onCheckName(ctx: GameContext): void {
    const name = str(ctx.data.name).trim();
    const err = this.validateName(ctx, name);
    ctx.reply(NProto.R10008, { res: err ? 0 : 1 });
  }

  /* --------------------------- 建角 --------------------------- */

  private onCreateRole(ctx: GameContext): void {
    const { session, data, world, reply } = ctx;
    const cfg = world.deps.config;
    const repo = world.deps.repo;

    if (!session.account || (world.deps.config.authMode === 'ticket' && !sessionTicketValid(session, world.deps.config))) {
      reply(NProto.R10004, { code: 0, msg: '登录已失效，请重新登录', id: 0n, name: '', pf: '', zone_id: cfg.zoneId, sex: 0, lev: 0, vip_lev: 0, gold: 0, time: 0 });
      return;
    }

    const name = str(data.name).trim();
    const err = this.validateName(ctx, name);
    if (err) {
      // 客户端的「自动建角」用的是随机名，撞名不该让玩家卡住；这里做一次兜底换名
      const alt = this.pickFreeName(ctx, name);
      if (!alt) {
        reply(NProto.R10004, { code: 0, msg: err, id: 0n, name, pf: str(data.reg_pf), zone_id: cfg.zoneId, sex: 0, lev: 0, vip_lev: 0, gold: 0, time: 0 });
        return;
      }
      ctx.data.name = alt;
    }
    const finalName = String(ctx.data.name).trim();

    const existing = repo.listRoles(session.account.id, session.account.zone_id);
    const maxRoles = Number(world.deps.data.value('DynamicConfig', 'max_role', 3)) || 3;
    if (existing.length >= maxRoles) {
      reply(NProto.R10004, { code: 0, msg: '该账号角色数量已达上限', id: 0n, name: finalName, pf: str(data.reg_pf), zone_id: cfg.zoneId, sex: 0, lev: 0, vip_lev: 0, gold: 0, time: 0 });
      return;
    }

    const career = clampInt(data.career, 0, 20);
    const sex = clampInt(data.sex, 0, 2) || 1;
    const initial = buildInitialSave(world.deps, { name: finalName, career, sex });

    const row = repo.createRole({
      accountId: session.account.id,
      zoneId: cfg.zoneId,
      name: finalName,
      career,
      sex,
      realm: clampInt(data.realm, 0, 20),
      lev: initial.lev,
      gold: initial.gold,
      vipLev: 0,
    });

    // 写入初始存档
    for (const [module, value] of Object.entries(initial.modules)) {
      repo.saveModule(row.rid, module, value);
    }

    world.log.info(`创建角色 rid=${row.rid} name=${name} career=${career} sex=${sex}`);
    reply(NProto.R10004, {
      code: 1,
      id: BigInt(row.rid),
      msg: '',
      name: row.name,
      pf: str(data.reg_pf),
      zone_id: cfg.zoneId,
      sex: row.sex,
      lev: row.lev,
      vip_lev: row.vip_lev,
      gold: row.gold,
      time: row.created_at,
    });
  }

  private validateName(ctx: GameContext, name: string): string | null {
    if (name.length < NAME_MIN) return '角色名太短';
    if (name.length > NAME_MAX) return '角色名太长';
    if (!/^[\u4e00-\u9fa5A-Za-z0-9·]+$/.test(name)) return '角色名含有非法字符';
    const zoneId = ctx.world.deps.config.zoneId;
    if (ctx.world.deps.repo.getRoleByName(name, zoneId)) return '该角色名已被使用';
    return null;
  }

  /** 撞名时生成一个可用名（截断后追加数字），用于自动建角兜底 */
  private pickFreeName(ctx: GameContext, base: string): string | null {
    const zoneId = ctx.world.deps.config.zoneId;
    const seed = base.slice(0, NAME_MAX - 2) || '玩家';
    for (let i = 1; i <= 20; i++) {
      const candidate = `${seed}${i}`.slice(0, NAME_MAX);
      if (!ctx.world.deps.repo.getRoleByName(candidate, zoneId)) return candidate;
    }
    return null;
  }

  /* --------------------------- 进场 --------------------------- */

  private async onEnterGame(ctx: GameContext, reconnecting: boolean): Promise<void> {
    const { session, data, world, reply } = ctx;
    const cfg = world.deps.config;
    const repo = world.deps.repo;
    const rcmd = reconnecting ? NProto.R10007 : NProto.R10006;

    if (!session.account || (cfg.authMode === 'ticket' && !sessionTicketValid(session, cfg))) {
      reply(rcmd, { code: 0, msg: '登录已失效，请重新登录', timestamp: nowSec(), world_lev: cfg.worldLevel });
      session.close();
      return;
    }

    const rid = toNumber(data.rid);
    const row = repo.getRole(rid);
    if (!row || row.account_id !== session.account.id) {
      reply(rcmd, { code: 0, msg: '角色不存在或不属于当前账号', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }

    // 顶号: 同一角色已有在线会话则踢掉旧的
    const prev = world.getOnline(rid);
    const candidate = session.player?.rid === rid ? session.player : prev?.player ?? world.createPlayer(row);
    try { assertDuanSource(candidate,()=>world.now()); }
    catch (error) {
      world.log.error(`登录段位赛存档异常，保留原档: ${String(error)}`);
      reply(rcmd, {code:0,msg:'段位赛存档异常，请联系管理员修复',timestamp:nowSec(),world_lev:cfg.worldLevel});
      return;
    }
    try { assertSevenGoalSource(ctx,candidate); }
    catch (error) {
      world.log.error(`登录七日目标存档异常，保留原档: ${String(error)}`);
      reply(rcmd,{code:0,msg:'七日目标存档异常，请联系管理员修复',timestamp:nowSec(),world_lev:cfg.worldLevel});
      return;
    }
    try { assertIntroSource(candidate,world.deps.repo); }
    catch (error) {
      world.log.error(`登录新人活动存档异常，保留原档: ${String(error)}`);
      reply(rcmd,{code:0,msg:'新人活动存档异常，请联系管理员修复',timestamp:nowSec(),world_lev:cfg.worldLevel});
      return;
    }
    try { assertWarlordsSource(candidate); }
    catch (error) {
      world.log.error(`登录逐鹿存档异常，保留原档: ${String(error)}`);
      reply(rcmd,{code:0,msg:'逐鹿存档异常，请联系管理员修复',timestamp:nowSec(),world_lev:cfg.worldLevel});
      return;
    }
    try { assertHeroProgressState(candidate); }
    catch (error) {
      world.log.error(`登录武将存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '武将存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertBagProgressState(candidate, world.deps.data); }
    catch (error) {
      world.log.error(`登录背包存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '背包存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertFormationProgressState(candidate); }
    catch (error) {
      world.log.error(`登录编队存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '编队存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertTacticsProgressState(candidate); }
    catch (error) {
      world.log.error(`登录战法存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '战法存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertWorldDiceProgressState(candidate); }
    catch (error) {
      world.log.error(`登录云游存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '云游存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { atticState(world.deps.data, candidate); }
    catch (error) {
      world.log.error(`登录武阁存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '武阁存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertRecruitState(candidate); }
    catch (error) {
      world.log.error(`登录招募存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '招募存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertLimitedRecruitState(candidate); }
    catch (error) {
      world.log.error(`登录限时招募存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '限时招募存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertHeroChooseState(candidate, world.deps.data); }
    catch (error) {
      world.log.error(`登录自选新将存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '自选新将存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertNewHeroRecruitState(candidate); }
    catch (error) {
      world.log.error(`登录新将招募存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '新将招募存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertArtifactChooseState(candidate, world.deps.data); }
    catch (error) {
      world.log.error(`登录自选神器存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '自选神器存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertArtifactPavilionState(candidate); }
    catch (error) {
      world.log.error(`登录神器宝阁存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '神器宝阁存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertEastHanState(candidate); }
    catch (error) {
      world.log.error(`登录东汉秘宝存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '东汉秘宝存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertYanshanState(candidate,()=>world.now()); }
    catch (error) {
      world.log.error(`登录炎山存档异常，保留原档: ${String(error)}`);
      reply(rcmd, {code: 0, msg: '炎山存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel});
      return;
    }
    try { assertArtifactSearchState(candidate,()=>ctx.world.now()); }
    catch (error) {
      world.log.error(`登录神器搜寻存档异常，保留原档: ${String(error)}`);
      reply(rcmd, {code:0,msg:'神器搜寻存档异常，请联系管理员修复',timestamp:nowSec(),world_lev:cfg.worldLevel});
      return;
    }
    try { assertHardTowerQuotaState(candidate, hardTowerQuotaLimits(world.deps.data)); }
    catch (error) {
      world.log.error(`登录困难塔次数存档异常，保留原档: ${String(error)}`);
      reply(rcmd, {code: 0, msg: error instanceof Error ? error.message : '困难塔次数存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel});
      return;
    }
    try { assertMingzhaoScoreState(candidate, mingzhaoQuotaLimits(world.deps.data)); }
    catch (error) {
      world.log.error(`登录冥沼积分存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: error instanceof Error ? error.message : '冥沼存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertElrShopState(candidate); }
    catch (error) {
      world.log.error(`登录幻境商店存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '幻境商店存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertQuickActivityState(candidate); }
    catch (error) {
      world.log.error(`登录速战活动存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '速战活动存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertWeekendState(candidate); }
    catch (error) {
      world.log.error(`登录周末礼包存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '周末礼包存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertChargeState(candidate); }
    catch (error) {
      world.log.error(`登录累计充值天数存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '累计充值天数存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertUpLevelState(candidate); }
    catch (error) {
      world.log.error(`登录冲级有礼存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '冲级有礼存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertConsumeState(candidate); }
    catch (error) {
      world.log.error(`累计消费存档异常，拒绝绑定: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '累计消费存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertPointDrawState(candidate); }
    catch (error) {
      world.log.error(`登录点将台存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '点将台存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertJadeDrawState(candidate); }
    catch (error) {
      world.log.error(`登录天工原石存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '天工原石存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    try { assertHorseDrawState(candidate); }
    catch (error) {
      world.log.error(`登录决胜马庄存档异常，保留原档: ${String(error)}`);
      reply(rcmd, { code: 0, msg: '决胜马庄存档异常，请联系管理员修复', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    if (prev && prev !== session) {
      world.log.info(`角色 ${rid} 重复登录，踢掉旧连接 ${prev.id}`);
      if (prev.player) settleOnlineGift(prev.player, world.now());
      if (prev.player && !prev.player.saveAll()) {
        reply(rcmd, { code: 0, msg: '角色保存失败，请稍后重试', timestamp: nowSec(), world_lev: cfg.worldLevel });
        return;
      }
    }
    if (session.player && session.player.rid !== rid && !this.leaveCurrentRole(ctx)) {
      reply(rcmd, { code: 0, msg: '当前角色保存失败，请稍后重试', timestamp: nowSec(), world_lev: cfg.worldLevel });
      return;
    }
    if (prev && prev !== session) {
      prev.kick('您的账号已在其他设备登录，请检查账号安全性！', 1);
      prev.cleanup();
    }

    session.reconnecting = reconnecting;
    // Re-entering on the same connection must not discard unflushed progress.
    session.player = candidate;
    try { getDungeonSave(session.player, world.now()); }
    catch (error) { world.log.error(`登录副本日界未更新，保留原档: ${String(error)}`); }
    session.state = SessionState.inGame;
    session.lastUserActivityAt = Date.now();
    const enteringPlayer = session.player, generation = ++session.entryGeneration;
    world.addOnline(session);
    const loginAt = nowSec();
    repo.updateRoleFields(rid, { last_login_at: loginAt });
    enteringPlayer.row.last_login_at = loginAt;

    reply(rcmd, { code: 1, msg: '', timestamp: world.now(), world_lev: cfg.worldLevel });

    // 进场后各系统下发初始数据
    const modules = world.modules;
    for (const m of modules) {
      if (session.player !== enteringPlayer || session.entryGeneration !== generation || session.isClosed) return;
      if (m.onEnter) {
        try {
          await m.onEnter(ctx);
        } catch (e) {
          world.log.error(`模块 ${m.name} onEnter 异常: ${(e as Error).stack ?? e}`);
        }
      }
    }
    if (session.player === enteringPlayer && session.entryGeneration === generation && !session.isClosed)
      world.log.info(`玩家进场 rid=${rid} name=${row.name} lev=${row.lev} 在线=${world.onlineCount}`);
  }

  /** Save before detaching; cleanup removes the old role, then retain this socket. */
  private leaveCurrentRole(ctx: GameContext): boolean {
    const { session, world } = ctx, player = session.player;
    if (!player) return true;
    settleOnlineGift(player, world.now());
    if (!player.saveAll()) return false;
    session.cleanup();
    world.addSession(session);
    return true;
  }
}

/* ----------------------------- 工具 ----------------------------- */

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  return String(v);
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function toNumber(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
