/** Same-zone friendships and daily friendship points (8827 core 11800..11814).
 * The relation graph lives in SQLite, outside online Player caches. Updating it and
 * granting points share the requesting player's transaction, including offline gifts.
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { Player } from '../player.ts';
import type { RoleRow } from '../../db/repo.ts';
import type { World } from '../world.ts';
import { buildLooks, computeFightCapacity, pushRoleData } from './role.ts';
import { addRes, type WalletSave } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
import { friendStateKey, readFriendState, assertFriendProgressState, type FriendNode, type FriendState } from '../services/friendState.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {readPrivateHistory} from '../services/privateChatHistory.ts';
export { friendStateKey } from '../services/friendState.ts';

export const FRIEND_LIMIT = 100;
export const FRIEND_ACCEPT_LIMIT = 50; // Verified 8827 daily cap; BWXX client originally displays 100.
export const FRIEND_GIFT_POINTS = 10; // Local provisional amount; receiving was not measured on 8827.
const newNode = (): FriendNode => ({ friends: [], blocked: [], requests: [], given: [], accepted: [], inbox: [], signature: '', givenTotal: 0 });
const nodeOf = (state: FriendState, rid: number): FriendNode => state.users[String(rid)] ??= newNode();
const without = (values: number[], id: number) => values.filter(v => v !== id);
const QUERY_COMMANDS = new Set([11800,11801,11802,11808,11810,11811]);
const FRIEND_POINT_BALANCE_CODE = 1001041; // Original error_code_data: 超出上限.

/** Reject inside the mutation so neither the graph nor unrelated dirty modules are committed. */
class FriendClaimBalanceError extends Error {
  readonly response: Record<string, unknown>;
  constructor(response: Record<string, unknown>) {
    super('好友点余额异常或领取后超过协议上限');
    this.response = response;
  }
}

export class FriendModule implements GameModule {
  readonly name = 'friend';
  register(reg: ModuleRegistrar): void {
    for (const cmd of [11800,11801,11802,11803,11804,11805,11806,11807,11808,11810,11811,11812,11813]) {
      reg.on(cmd, ctx => this.handle(ctx));
    }
  }
  onEnter(ctx: GameContext): void {
    this.handle({ ...ctx, cmd: 11800 });
    this.handle({ ...ctx, cmd: 11801 });
    this.handle({ ...ctx, cmd: 11811 });
  }
  onPresenceChanged(world: World, rids: readonly number[]): void {
    this.pushFriendProfiles(world, rids);
  }
  onRoleProfileChanged(world: World, rids: readonly number[]): void {
    this.pushFriendProfiles(world, rids);
  }
  private pushFriendProfiles(world: World, rids: readonly number[]): void {
    const changed = rids.map(rid => world.deps.repo.getRole(rid)).filter((row): row is RoleRow => !!row);
    for (const [rid, session] of world.onlineByRid) {
      const player = session.player;
      if (!player || player.rid !== rid || session.isClosed) continue;
      try {
        const candidates = changed.filter(row => row.rid !== rid && row.zone_id === player.row.zone_id);
        if (!candidates.length) continue;
        const ctx: GameContext = { world, session, cmd: 11801, data: {}, reply() {} };
        // load() projects daily rollover in memory; notifications never persist graph or player modules.
        const state = this.load(ctx), own = state.users[String(rid)];
        if (!own || !candidates.some(row => {
          const other = state.users[String(row.rid)];
          return own.friends.includes(row.rid) && other?.friends.includes(rid) &&
            !own.blocked.includes(row.rid) && !other.blocked.includes(rid);
        })) continue;
        session.send(11801, this.list(ctx, state));
      } catch (error) {
        world.log.error(`好友资料推送失败 rid=${rid}: ${String(error)}`);
      }
    }
  }
  private load(ctx: GameContext): FriendState {
    const day = new Date((ctx.world.now() + 8 * 3600) * 1000).toISOString().slice(0,10);
    const state = readFriendState(ctx.world.deps.repo, ctx.session.player!.row.zone_id) ?? { day, users: {} };
    if (day > state.day) {
      state.day = day;
      for (const user of Object.values(state.users)) { user.given = []; user.accepted = []; user.inbox = []; }
    }
    return state;
  }
  private profile(ctx: GameContext, state: FriendState, sourceRow: RoleRow, owner: number): Record<string, unknown> {
    const candidate = ctx.world.getOnline(sourceRow.rid);
    const online = candidate?.player?.rid === sourceRow.rid && candidate.player.row.zone_id === sourceRow.zone_id ? candidate : undefined;
    const player = previewPlayer(online?.player ?? new Player(ctx.world.deps.repo, sourceRow, () => ctx.world.now()));
    const row = player.row;
    const own = nodeOf(state, owner), other = nodeOf(state, row.rid);
    const fc = computeFightCapacity(player, ctx.world.deps.data);
    const looks = buildLooks(player);
    return { id: row.rid, platform: ctx.world.deps.config.platform ?? '', zone_id: row.zone_id,
      type: own.blocked.includes(row.rid) ? 1 : 0, intimacy: 0, name: row.name, online: online ? 1 : 0,
      sex: row.sex, classes: row.career, lev: row.lev, fc, total_fc: fc, face: looks.find(l=>l.key===1)?.val ?? 0,
      glamor: 0, signature: other.signature, city: player.read<{city?:string}>('role')?.city ?? '',
      online_time: Math.max(row.last_login_at,row.last_logout_at,ctx.world.pendingLogoutAt?.(row.rid) ?? 0),
      guild: row.guild_name, looks, offline_push: 0, tx_figure: 0,
      energy_give_status: own.given.includes(row.rid) ? 1 : 0,
      energy_accept_status: own.accepted.includes(row.rid) ? 1 : own.inbox.includes(row.rid) ? 2 : 0 };
  }
  private list(ctx: GameContext, state: FriendState): Record<string, unknown> {
    const player = ctx.session.player!, own = nodeOf(state, player.rid);
    const rows = [...own.friends, ...own.blocked].map(id => ctx.world.deps.repo.getRole(id))
      .filter((r): r is RoleRow => !!r && r.zone_id === player.row.zone_id);
    const list=rows.map(row=>this.profile(ctx,state,row,player.rid)),seen=new Set([player.rid,...rows.map(row=>row.rid)]);
    // Original private history resolves peer headers through11801. Type2 is a stranger,
    // not an invented friendship or permission to give/receive friendship points.
    try{
      for(const packet of readPrivateHistory(ctx).reverse()){
        const rid=Number(packet.rid)===player.rid?Number(packet.t_id):Number(packet.rid);if(seen.has(rid))continue;seen.add(rid);
        const row=ctx.world.deps.repo.getRole(rid);if(!row||row.zone_id!==player.row.zone_id)continue;
        try{list.push({...this.profile(ctx,state,row,player.rid),type:2});}
        catch(error){ctx.world.log.error(`私聊联系人来源待修复 rid=${rid}: ${String(error)}`);}
      }
    }catch(error){ctx.world.log.error(`私聊联系人历史来源待修复: ${String(error)}`);}
    return {list,energy_give_count:own.given.length,energy_accept_count:own.accepted.length};
  }
  private handle(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const session = Object.create(ctx.session);
    session.send = (cmd: number, value: Record<string, unknown>) => {
      const copy = structuredClone(value); player.afterCommit(() => ctx.session.send(cmd,copy));
    };
    try {
      if (QUERY_COMMANDS.has(ctx.cmd)) { this.query(ctx); return; }
      player.commitMutation(() => {
        const state = this.load(ctx);
        this.run({ ...ctx,session },state);
        assertFriendProgressState(state);
        ctx.world.deps.repo.setGlobal(friendStateKey(player.row.zone_id),JSON.stringify(state));
      });
    } catch (error) {
      if (error instanceof FriendClaimBalanceError) { ctx.session.send(11813,error.response); return; }
      ctx.world.log.error(`好友操作保存失败 rid=${player.rid} cmd=${ctx.cmd}: ${String(error)}`);
      ctx.session.send(ctx.cmd, { res: 0, result: 0, flag: 0, code: 0, msg: '好友操作保存失败，请重试', id: Number(ctx.data.id) || 0,
        ids: [], list: [], attrs: [], friend_request: [], energy_give_count: 0, energy_accept_count: 0 });
    }
  }
  private query(ctx: GameContext): void {
    const repo = ctx.world.deps.repo, key = friendStateKey(ctx.session.player!.row.zone_id);
    const previous = repo.getGlobal(key), state = this.load(ctx);
    // Preserve the established durable Shanghai rollover, but never persist nodes added only by a preview.
    const rollover = previous && state.day !== (JSON.parse(previous) as FriendState).day ? JSON.stringify(state) : undefined;
    const packets: {cmd: number; data: Record<string, unknown>}[] = [], session = Object.create(ctx.session);
    session.send = (cmd: number, data: Record<string, unknown>) => packets.push({cmd,data:structuredClone(data)});
    this.run({...ctx,session},state);
    if (rollover !== undefined) repo.transaction(() => repo.setGlobal(key,rollover));
    for (const packet of packets) ctx.session.send(packet.cmd,packet.data);
  }
  private notify(ctx: GameContext, ids: number[], cmd: number, payload: Record<string, unknown>): void {
    ctx.session.player!.afterCommit(() => {
      for (const id of new Set(ids)) ctx.world.getOnline(id)?.send(cmd,payload);
    });
  }
  private refresh(ctx: GameContext, state: FriendState, ids: number[]): void {
    for (const id of new Set(ids)) {
      const online = ctx.world.getOnline(id);
      if (!online?.player) continue;
      const context = { ...ctx, session: online };
      const payload = this.list(context,state);
      ctx.session.player!.afterCommit(() => online.send(11801,payload));
      ctx.session.player!.afterCommit(() => markSystemDirty(online.player!,'achieve'));
    }
  }
  private target(ctx: GameContext): RoleRow | undefined {
    const player = ctx.session.player!, id = Number(ctx.data.id), zone = Number(ctx.data.zone_id ?? player.row.zone_id);
    const platform = String(ctx.data.platform ?? '');
    if (!Number.isSafeInteger(id) || id <= 0 || id === player.rid || zone !== player.row.zone_id ||
      platform && platform !== String(ctx.world.deps.config.platform ?? '')) return;
    const row = ctx.world.deps.repo.getRole(id);
    return row?.zone_id === player.row.zone_id ? row : undefined;
  }
  private run(ctx: GameContext, state: FriendState): void {
    const player = ctx.session.player!, rid = player.rid, own = nodeOf(state,rid), send = ctx.session.send.bind(ctx.session);
    switch (ctx.cmd) {
      case 11800: send(11800,{ signature: own.signature, fans: 0, glamor: 0, offline_push: 0, max_num: FRIEND_LIMIT }); return;
      case 11801: send(11801,this.list(ctx,state)); return;
      case 11802: send(11802,{ type: 2, attrs: this.list(ctx,state).list }); return;
      case 11803: {
        const signature = String(ctx.data.signature ?? '').trim();
        if (signature.length > 80) { send(11803,{result:0,msg:'签名过长'}); return; }
        own.signature = signature; send(11803,{result:1,msg:''}); return;
      }
      case 11808: {
        const name = String(ctx.data.name ?? '').trim();
        const row = ctx.world.deps.repo.getRoleByName(name,player.row.zone_id);
        if (!row || row.rid === rid) { send(11808,{ id:0,platform:'',zone_id:0,name:'',sex:0,classes:0,lev:0,fc:0,guild:'',online:0,looks:[] }); return; }
        send(11808,this.profile(ctx,state,row,rid)); return;
      }
      case 11810: {
        const candidates = ctx.world.deps.repo.allRoles(player.row.zone_id).filter(r => r.rid !== rid && !own.friends.includes(r.rid) &&
          !own.blocked.includes(r.rid) && !nodeOf(state,r.rid).blocked.includes(rid) && !nodeOf(state,r.rid).requests.includes(rid))
          .sort((a,b) => Math.abs(a.lev-player.lev)-Math.abs(b.lev-player.lev) || a.rid-b.rid).slice(0,20);
        send(11810,{type:Number(ctx.data.type)||0,attrs:candidates.map(row=>this.profile(ctx,state,row,rid))}); return;
      }
      case 11811: {
        send(11811,{friend_request:own.requests.map(id=>ctx.world.deps.repo.getRole(id)).filter((r):r is RoleRow=>!!r&&r.zone_id===player.row.zone_id)
          .map(row=>this.profile(ctx,state,row,rid))}); return;
      }
      case 11812: case 11813: this.points(ctx,state); return;
    }
    const target = this.target(ctx), id = target?.rid ?? 0;
    const fail = (msg: string) => {
      if (ctx.cmd === 11805) { send(11899,{code:0}); send(11805,{}); }
      else send(ctx.cmd,{res:0,flag:0,code:0,id,msg});
    };
    if (!target) return fail('目标角色无效或不在同区');
    const other = nodeOf(state,id);
    switch (ctx.cmd) {
      case 11804:
        if (own.friends.includes(id) || own.blocked.includes(id) || other.blocked.includes(rid) || other.requests.includes(rid) ||
          own.friends.length >= FRIEND_LIMIT || other.friends.length >= FRIEND_LIMIT || other.requests.length >= FRIEND_LIMIT) return fail('无法申请好友');
        other.requests.push(rid);
        send(11804,{res:1,code:0,id}); this.notify(ctx,[id],11809,this.profile(ctx,state,player.row,id)); return;
      case 11805: {
        const flag = Number(ctx.data.flag);
        if (![0,1].includes(flag) || !own.requests.includes(id)) return fail('申请不存在');
        if (flag === 1 && (own.blocked.includes(id) || other.blocked.includes(rid) || own.friends.length >= FRIEND_LIMIT || other.friends.length >= FRIEND_LIMIT)) return fail('无法成为好友');
        own.requests = without(own.requests,id);
        if (flag === 1) {
          if (!own.friends.includes(id)) own.friends.push(id);
          if (!other.friends.includes(rid)) other.friends.push(rid);
          other.requests = without(other.requests,rid);
        }
        send(11805,{}); this.refresh(ctx,state,[rid,id]); return;
      }
      case 11806: case 11807: {
        const blocking = ctx.cmd === 11806;
        if (!blocking && !own.friends.includes(id) && !own.blocked.includes(id)) return fail('关系不存在');
        if (blocking && !own.blocked.includes(id)) own.blocked.push(id);
        if (!blocking) own.blocked = without(own.blocked,id);
        own.friends = without(own.friends,id); other.friends = without(other.friends,rid);
        own.requests = without(own.requests,id); other.requests = without(other.requests,rid);
        own.inbox = without(own.inbox,id); other.inbox = without(other.inbox,rid);
        send(ctx.cmd,{flag:1,msg:''}); this.refresh(ctx,state,[rid,id]); return;
      }
    }
  }
  private points(ctx: GameContext, state: FriendState): void {
    const player = ctx.session.player!, rid = player.rid, own = nodeOf(state,rid), claim = ctx.cmd === 11813;
    const raw = ctx.data.ids, ids = Array.isArray(raw) ? raw.map(v=>Number(v?.id)) : [];
    const fail = () => ctx.session.send(ctx.cmd,{res:0,code:0,ids:[],energy_give_count:own.given.length,energy_accept_count:own.accepted.length});
    if (!Array.isArray(raw) || !ids.length || ids.length > FRIEND_LIMIT || new Set(ids).size !== ids.length ||
      ids.some(id=>!Number.isSafeInteger(id) || id === rid || !own.friends.includes(id) || !nodeOf(state,id).friends.includes(rid) ||
        own.blocked.includes(id) || nodeOf(state,id).blocked.includes(rid))) return fail();
    if (claim && (own.accepted.length + ids.length > FRIEND_ACCEPT_LIMIT || ids.some(id=>!own.inbox.includes(id) || own.accepted.includes(id)))) return fail();
    if (!claim && ids.some(id=>own.given.includes(id))) return fail();
    if (claim) {
      // R12011.energy is uint32. Inspect the raw value before addRes can truncate/coerce it.
      const raw = player.read<WalletSave>('wallet')?.res[String(RES_ATTR.energy)];
      const balance = raw === undefined ? 0 : raw;
      if (typeof balance !== 'number' || !Number.isSafeInteger(balance) || balance < 0 ||
          balance > 0xffffffff - ids.length * FRIEND_GIFT_POINTS) {
        throw new FriendClaimBalanceError({res:0,code:FRIEND_POINT_BALANCE_CODE,ids:[],energy_give_count:own.given.length,energy_accept_count:own.accepted.length});
      }
      own.accepted.push(...ids); own.inbox = own.inbox.filter(id=>!ids.includes(id));
      addRes(player,RES_ATTR.energy,ids.length * FRIEND_GIFT_POINTS);
    } else {
      own.given.push(...ids);
      own.givenTotal = Number(own.givenTotal ?? 0) + ids.length;
      for (const id of ids) {
        const receiver = nodeOf(state,id); if (!receiver.inbox.includes(rid)) receiver.inbox.push(rid);
        this.notify(ctx,[id],11814,{id:rid});
      }
      dailyTaskProgress(player,DAILY_TASK.friendPoint,ids.length);
      player.afterCommit(()=>markSystemDirty(player,'achieve'));
    }
    ctx.session.send(ctx.cmd,{res:1,code:0,ids:ids.map(id=>({id})),energy_give_count:own.given.length,energy_accept_count:own.accepted.length});
    if (claim) player.afterCommit(()=>pushRoleData(ctx.session));
  }
}
