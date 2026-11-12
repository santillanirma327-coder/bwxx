import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GuildModule, loadGuilds, findGuild } from '../src/game/modules/guild.ts';
import { today } from '../src/game/services/guildState.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(file = ':memory:') {
  const db = new Db(file), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'guild-fete-proof', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'FeteProof', lev: 160, career: 1, sex: 1, realm: 0, gold: 0 }));
  player.updateRole({ guild_id: 6501 }); player.set('wallet', { res: { '-2': 100000, '-3': 1000, '-49': 0 } }); player.flush(true);
  const fresh: any = { id: 6501, name: 'FeteProof', lev: 1, exp: 0, board: '', banner: '', flagId: 0, joinType: 0, joinLev: 0,
    leaderId: player.rid, createTime: 1, members: { [player.rid]: { rid: player.rid, post: 2, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 } }, applies: [], skills: {}, logs: [] };
  repo.saveGuild(fresh);
  const packets: any[] = [], world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Math.floor(Date.now() / 1000), log: { info() {}, warn() {}, error() {} }, getOnline() {} };
  const session: any = { world, player, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const ctx: any = { world, session, data: {} }; loadGuilds(ctx);
  const g: any = findGuild(6501)!; for (const k of Object.keys(g)) delete g[k]; Object.assign(g, fresh);
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) });
  const call = (cmd: number, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ ...ctx, cmd, data: payload }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const saved = () => ({ guild: repo.allGuilds()[0], wallet: repo.loadModule(player.rid, 'wallet', {}), row: repo.getRole(player.rid) });
  return { db, repo, player, ctx, g, call, packets, saved };
}

test('seven-day donation counter commits with real personal/shared guild payment and cannot replay',()=>{
  const f=fixture();try {
    f.ctx.world.modules=[{name:'sevenGoal'}];f.ctx.world.now=()=>f.player.row.created_at+1;
    const original=f.repo.saveModule.bind(f.repo),before=f.saved();f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('goal fete partial SQL');};
    assert.equal(f.call(18036,{type:3}).res,0);assert.deepEqual(f.saved(),before);assert.equal(f.player.read('sevenGoal'),undefined);
    f.repo.saveModule=original;assert.equal(f.call(18036,{type:3}).res,1);assert.equal(new Player(f.repo,f.repo.getRole(f.player.rid)!).read<any>('sevenGoal').counters.guildFete,1);
    assert.equal(f.call(18036,{type:1}).res,0);assert.equal(f.player.read<any>('sevenGoal').counters.guildFete,1);
  }finally{f.db.close();}
});

test('all three fete tiers commit exact cost, contribution, guild progress and task before success and reject replays', () => {
  for (const type of [1, 2, 3]) {
    const f = fixture(); try {
      const cfg: any = data.record('guild_fete_data', '1', type), loss: any = Object.values(cfg.loss)[0];
      const send = f.ctx.session.send;
      f.ctx.session.send = (cmd: number, value: any) => {
        if (cmd === 18036 && value.res === 1) {
          const row: any = f.repo.allGuilds()[0]; assert.equal(JSON.parse(f.repo.getGlobal('guild:fete:personal:1:'+f.player.rid)!).type, type);
          assert.equal(JSON.parse(row.fete).version, 2);
          assert.equal(JSON.parse(row.fete).num, cfg.guild_exp);
          assert.equal(new Player(f.repo, f.repo.getRole(f.player.rid)!).get<any>('wallet', () => ({res:{}})).res['-49'], cfg.contribution);
        }
        send(cmd, value);
      };
      assert.equal(f.call(18036, { type }).res, 1);
      assert.equal(getByLabel(f.player, loss.label), (loss.label === 'coin' ? 100000 : 1000) - loss.num);
      assert.equal(getByLabel(f.player, 'contribution'), cfg.contribution);
      assert.equal(f.g.members[f.player.rid].value, cfg.contribution); assert.equal(f.player.row.contribution, cfg.contribution);
      assert.equal(f.g.exp, cfg.guild_exp); assert.equal(f.g.fete.num, cfg.guild_exp);
      assert.equal(f.g.active.tasks[String(4 + type)], 1);
      const before = f.saved();
      for (const again of [1, 2, 3]) assert.equal(f.call(18036, { type: again }).res, 0);
      assert.deepEqual(f.saved(), before);
    } finally { f.db.close(); }
  }
});

test('fete partial guild, wallet or role SQL failure restores every memory and database change with no success effects, then retries once', () => {
  for (const target of ['guild', 'wallet', 'role']) {
    const f = fixture(); try {
      const before = f.saved(), guild = structuredClone(f.g);
      const saveGuild = f.repo.saveGuild.bind(f.repo), saveModule = f.repo.saveModule.bind(f.repo), updateRole = f.repo.updateRoleFields.bind(f.repo);
      if (target === 'guild') f.repo.saveGuild = g => { saveGuild(g); throw Error('injected after guild SQL'); };
      else if (target === 'wallet') f.repo.saveModule = (rid, name, value) => { saveModule(rid, name, value); if (name === 'wallet') throw Error('injected after wallet SQL'); };
      else f.repo.updateRoleFields = (rid, value) => { updateRole(rid, value); throw Error('injected after role SQL'); };
      assert.equal(f.call(18036, { type: 3 }).res, 0);
      assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
      assert.equal(getByLabel(f.player, 'gold'), 1000); assert.equal(getByLabel(f.player, 'contribution'), 0);
      assert.equal(f.packets.some(p => [12011, 18024, 18035, 17021].includes(p.cmd)), false);
      f.repo.saveGuild = saveGuild; f.repo.saveModule = saveModule; f.repo.updateRoleFields = updateRole;
      assert.equal(f.call(18036, { type: 3 }).res, 1); assert.equal(f.call(18036, { type: 3 }).res, 0);
      assert.equal(getByLabel(f.player, 'gold'), 700); assert.equal(getByLabel(f.player, 'contribution'), 800);
    } finally { f.db.close(); }
  }
});

test('query and rejected payment do not create or reset shared fete state', () => {
  const f = fixture(); try {
    f.player.set('wallet', {res:{'-2':0,'-3':0,'-49':0}}); f.player.flush(true);
    const before = f.saved(), guild = structuredClone(f.g);
    for (let i = 0; i < 3; i++) { f.call(18035); assert.equal(f.call(18036, {type:3}).res, 0); }
    assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
  } finally { f.db.close(); }
});

test('fete rejects broken daily state, bad rewards and unsafe totals without clearing eligibility or charging', () => {
  for (const kind of ['null', 'array', 'negative', 'fraction', 'claims', 'config', 'cost', 'overflow']) {
    const f = fixture(); try {
      f.g.fete = {day:today(),type:0,num:0,claimed:[]};
      if (kind === 'null') f.g.fete = null;
      else if (kind === 'array') f.g.fete = [];
      else if (kind === 'negative') f.g.fete.num = -1;
      else if (kind === 'fraction') f.g.fete.type = 0.5;
      else if (kind === 'claims') f.g.fete.claimed = 'bad';
      else if (kind === 'overflow') f.g.exp = Number.MAX_SAFE_INTEGER;
      else {
        const row: any = structuredClone(data.record('guild_fete_data','1',3));
        if (kind === 'config') row.contribution = -100; else row.loss = undefined;
        f.ctx.world.deps.data = {record:()=>row};
      }
      const before = f.saved(), guild = structuredClone(f.g);
      assert.equal(f.call(18036,{type:3}).res,0,kind); assert.deepEqual(f.saved(),before,kind); assert.deepEqual(f.g,guild,kind);
      assert.equal(getByLabel(f.player,'gold'),1000,kind); assert.equal(getByLabel(f.player,'contribution'),0,kind);
    } finally { f.db.close(); }
  }
});

test('fete tier and shared progress survive physical database reopen and a new startup process', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-fete-cold-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    assert.equal(f.call(18036,{type:3}).res,1); const expected = f.saved(); f.db.close();
    const probe = spawnSync(process.execPath,['--input-type=module','-e',`
      import assert from 'node:assert/strict'; import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';
      import {Player} from './src/game/player.ts';import {GameData} from './src/data/configLoader.ts';
      import {GuildModule,loadGuilds,findGuild} from './src/game/modules/guild.ts';
      const db=new Db(process.argv[1]),repo=new Repo(db),player=new Player(repo,repo.getRole(Number(process.argv[2]))),packets=[];
      const ctx={world:{deps:{repo,data:new GameData('data/config')},now:()=>Math.floor(Date.now()/1000),log:{info(){},warn(){},error(){}}},session:{player,send(cmd,data){packets.push({cmd,data})}},data:{type:1}};
      loadGuilds(ctx);assert.equal(JSON.parse(repo.getGlobal('guild:fete:personal:1:'+player.rid)).type,3);assert.equal(findGuild(6501).fete.num,200);
      const h=new Map();new GuildModule().register({on:(cmd,fn)=>h.set(cmd,fn)});h.get(18036)(ctx);assert.equal(packets.find(p=>p.cmd===18036).data.res,0);
      assert.equal(repo.loadModule(player.rid,'wallet',{}).res['-3'],700);db.close();
    `,file,String(f.player.rid)],{encoding:'utf8'});
    assert.equal(probe.status,0,probe.stderr);
    const reopened=new Db(file);try {assert.deepEqual(new Repo(reopened).allGuilds()[0],expected.guild);} finally {reopened.close();}
  } finally { f.db.close();rmSync(dir,{recursive:true,force:true}); }
});

test('legacy guild migration adds empty fete storage without changing other shared state', () => {
  const dir=mkdtempSync(join(tmpdir(),'bwxx-fete-migrate-')),file=join(dir,'game.db'),f=fixture(file);let reopened:Db|undefined;
  try {
    const before:any=f.repo.allGuilds()[0];f.db.close();const raw=new DatabaseSync(file);
    if ((raw.prepare('PRAGMA table_info(guild)').all() as any[]).some(r=>r.name==='fete'))raw.exec('ALTER TABLE guild DROP COLUMN fete');raw.close();
    reopened=new Db(file);const after:any=new Repo(reopened).allGuilds()[0];assert.equal(after.fete,'');delete after.fete;delete before.fete;assert.deepEqual(after,before);
  } finally {f.db.close();reopened?.close();rmSync(dir,{recursive:true,force:true});}
});

test('expired fete state is projected without writes and rolls over only with a successful payment', () => {
  const f=fixture();try {
    const d=new Date();d.setDate(d.getDate()-1);const day=d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();
    f.g.fete={day,type:3,num:200,claimed:[1000]};f.repo.saveGuild(f.g);
    const before=f.saved(),guild=structuredClone(f.g),panel=f.call(18035);
    assert.equal(panel.fate_type,0);assert.equal(panel.fate_num,0);assert.deepEqual(f.g,guild);assert.deepEqual(f.saved(),before);
    assert.equal(f.call(18036,{type:1}).res,1);assert.equal(f.g.fete.day,today());assert.equal(JSON.parse(f.repo.getGlobal('guild:fete:personal:1:'+f.player.rid)!).type,1);
    assert.equal(f.g.fete.num,50);assert.equal(f.g.fete.version,2);assert.equal(f.call(18036,{type:1}).res,0);
  }finally{f.db.close();}
});

test('broken nonempty fete JSON cold-loads blocked and cannot be reset by queries or another guild save',()=>{
  const dir=mkdtempSync(join(tmpdir(),'bwxx-fete-bad-')),file=join(dir,'game.db'),f=fixture(file);
  try{
    f.db.run('UPDATE guild SET fete=? WHERE guild_id=?','{broken',6501);f.db.close();
    const probe=spawnSync(process.execPath,['--input-type=module','-e',`
      import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';
      import {Player} from './src/game/player.ts';import {GameData} from './src/data/configLoader.ts';
      import {GuildModule,loadGuilds,findGuild} from './src/game/modules/guild.ts';
      const db=new Db(process.argv[1]),repo=new Repo(db),player=new Player(repo,repo.getRole(Number(process.argv[2]))),packets=[];
      const ctx={world:{deps:{repo,data:new GameData('data/config')},log:{info(){},warn(){},error(){}}},session:{player,send(cmd,data){packets.push({cmd,data})}},data:{type:3}};
      loadGuilds(ctx);const g=findGuild(6501);assert.equal(g.fete,null);
      const h=new Map();new GuildModule().register({on:(cmd,fn)=>h.set(cmd,fn)});h.get(18035)(ctx);assert.equal(g.fete,null);
      h.get(18036)(ctx);assert.equal(packets.find(p=>p.cmd===18036).data.res,0);repo.saveGuild(g);assert.equal(repo.allGuilds()[0].fete,'null');
      assert.equal(repo.loadModule(player.rid,'wallet',{}).res['-3'],1000);db.close();
    `,file,String(f.player.rid)],{encoding:'utf8'});assert.equal(probe.status,0,probe.stderr);
  }finally{f.db.close();rmSync(dir,{recursive:true,force:true});}
});
