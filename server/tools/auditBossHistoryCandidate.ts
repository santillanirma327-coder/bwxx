import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { BossModule, getBossSave, settleGuildBoss } from '../src/game/modules/boss.ts';
import { loadGuilds, findGuild } from '../src/game/modules/guild.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  let now = Math.floor(new Date(2026, 9, 20, 10, 0).getTime() / 1000);
  const players: Player[] = []; const sessions = new Map(); const packets: any[] = [];
  for (const name of ['First', 'Enemy', 'Ally']) {
    const account = repo.findOrCreateAccount({ account: name, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name, career: 0, sex: 1, realm: 0, lev: 2, gold: 0 });
    const p = new Player(repo, row);
    p.updateRole({ guild_id: name === 'Enemy' ? 6102 : 6101 });
    p.set('hero', { heroes: [createHero(105060, 1, name === 'Enemy' ? 1 : 100, 5), createHero(101010, 2, 1, 1)], next_id: 3, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '1': 2 }, bySign: { '5': { '2': 1 }, '6': { '3': 1 }, '14': { '4': 2 }, '15': { '5': 2 } } });
    p.flush(true); players.push(p);
  }
  for (const id of [6101, 6102]) repo.saveGuild({ id, name: `Guild${id}`, lev: 1, exp: 0, board: '', banner: '', flagId: 0, joinType: 0, joinLev: 0,
    leaderId: id === 6101 ? players[0].rid : players[1].rid, createTime: now,
    members: Object.fromEntries(players.filter(p => p.row.guild_id === id).map(p => [p.rid, { rid: p.rid, post: 2, value: 0, dailyValue: 0, enterTime: now, lastLogin: now }])),
    applies: [], skills: {}, logs: [] } as any);
  const deps: any = { ...WORLD_DEPS(data), repo }; deps.config.newbieProtection = { enabled: false };
  const world: any = { deps, now: () => now, getOnline: (rid: number) => sessions.get(rid), createPlayer: (row: any) => new Player(repo, row),
    log: { info() {}, warn() {}, error() {} }, invalidateRank() {} };
  for (const player of players) sessions.set(player.rid, { player, world, send: (cmd: number, value: any) => packets.push({ rid: player.rid, cmd, data: structuredClone(value) }) });
  const ctx: any = { world, session: sessions.get(players[0].rid), data: {}, reply: sessions.get(players[0].rid).send }; loadGuilds(ctx);
  for (const id of [6101, 6102]) { const g = findGuild(id)!; const row = repo.allGuilds().find(r => r.guild_id === id)!;
    const fresh = { ...g, members: JSON.parse(row.members), boss: undefined }; Object.assign(g, fresh); }
  const handlers = new Map(); const mod = new BossModule(); mod.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, value: any = {}, p = players[0]) => { packets.length = 0; const session = sessions.get(p.rid) ?? { player: p, world, send: ctx.session.send };
    handlers.get(cmd)({ ...ctx, session, cmd, data: value }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const setTime = (hour: number, minute = 0, day = 20) => { now = Math.floor(new Date(2026, 9, day, hour, minute).getTime() / 1000); };
  for (const p of players) { call(31201, {}, p); p.flush(true); }
  return { db, repo, players, packets, call, setTime, world, sessions, ctx };
}


// Read-only candidate reproduction: only an in-memory world, no native server or player DB.
const f=fixture();
try {
 const registry=new Map<number,unknown>();new BossModule().register({on:(cmd,handler)=>registry.set(cmd,handler)});
 const report:any={passed:false,registered:{31210:registry.has(31210),31211:registry.has(31211)},evidence:[]};
 const first=f.call(31204);assert.equal(first.res,1);assert.ok(first.damage>0n);
 report.evidence.push({action:'actual-boss-challenge',response:first,notices:f.packets.filter(p=>[31211,31212].includes(p.cmd))});
 assert.ok(f.packets.some(p=>p.cmd===31211&&p.rid===f.players[2].rid));
 const enemy=f.call(31204,{},f.players[1]);assert.equal(enemy.res,1);
 f.setTime(14);const snatch=f.call(31206,{id:BigInt(f.players[1].rid)});assert.equal(snatch.res,1);
 report.evidence.push({action:'actual-snatch',response:snatch,notices:f.packets.filter(p=>[31209,31210].includes(p.cmd))});
 assert.ok(f.packets.some(p=>p.cmd===31210&&p.rid===f.players[2].rid));
 assert.equal(registry.has(31210),false);assert.equal(registry.has(31211),false);
 report.passed=true;const directory=path.resolve('data/runtime-verification/boss-history-candidate');fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,'audit-'+Date.now()+'.json');fs.writeFileSync(file,JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));console.log(JSON.stringify({file,passed:true,registered:report.registered,actualEvents:report.evidence.length}));
}finally{f.db.close();}
