import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getDungeonSave } from '../src/game/services/dungeonState.ts';
import { settleTrialRanking, recordTrialRanking } from '../src/game/services/trialRanking.ts';
import { MailModule } from '../src/game/modules/mail.ts';
import { DungeonModule } from '../src/game/modules/dungeon.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getByLabel } from '../src/game/services/wallet.ts';

const data = new GameData('data/config');
const marker = 'trial:rankDay:1';
function fixture(count = 3) {
  const db = new Db(':memory:'), repo = new Repo(db);
  const world = new World({ ...WORLD_DEPS(data), repo } as any);
  let time = Date.parse('2026-10-23T15:59:59Z') / 1000;
  world.now = () => time;
  const players: Player[] = [];
  for (let i = 0; i < count; i++) {
    const a = repo.findOrCreateAccount({ account: 'trial-rank-' + i, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Rank' + i, lev: 200, career: 0, sex: 1, realm: 0, gold: 0 }));
    const s = getDungeonSave(p, time); s.trial.best = count - i; p.markDirty('dungeon'); p.flush(true); players.push(p);
  }
  const packets: { cmd: number; data: any }[] = [];
  const session: any = { player: players[0], world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  world.onlineByRid.set(players[0].rid, session);
  const advance = (seconds = 1) => { time += seconds; };
  const mails = () => players.flatMap(p => repo.listMails(p.rid, 200));
  return { db, repo, world, players, session, packets, advance, mails };
}

test('trial Shanghai midnight mails all six configured rank tiers, including offline, excluding zero and other zones', () => {
  const f = fixture(52); try {
    const zero = f.players[51]; getDungeonSave(zero).trial.best = 0; zero.markDirty('dungeon'); zero.flush(true);
    const a = f.repo.findOrCreateAccount({ account: 'other-zone', zoneId: 2 });
    const other = new Player(f.repo, f.repo.createRole({ accountId: a.id, zoneId: 2, name: 'Other', lev: 200, career: 0, sex: 1, realm: 0, gold: 0 }));
    getDungeonSave(other).trial.best = 1000; other.markDirty('dungeon'); other.flush(true);
    settleTrialRanking(f.world); assert.equal(f.mails().length, 0); f.advance(); settleTrialRanking(f.world);
    assert.equal(f.mails().length, 50); assert.equal(f.repo.listMails(other.rid).length, 0);
    for (const [index, points, coin] of [[0,300,500000],[1,250,400000],[2,200,300000],[3,150,250000],[9,150,250000],[10,120,200000],[19,120,200000],[20,100,150000],[49,100,150000]]) {
      const mail = f.repo.listMails(f.players[index].rid)[0]; assert.match(mail.title, /2026-10-23/);
      assert.deepEqual(JSON.parse(mail.items).items.map((i: any) => [i.base_id,i.quantity]), [[17,points],[13,coin]]);
    }
    assert.equal(f.repo.listMails(f.players[50].rid).length, 0);
    assert.ok(f.packets.some(p => p.cmd === 16000));
    settleTrialRanking(f.world); assert.equal(f.mails().length,50);
  } finally { f.db.close(); }
});

test('trial ranking mail can be claimed once through existing mail protocol and stays durable after reload', () => {
  const f=fixture(); try {
    settleTrialRanking(f.world); f.advance(); settleTrialRanking(f.world);
    const handlers=new Map<number,any>(); new MailModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
    const id=f.repo.listMails(f.players[0].rid)[0].id;
    const call=()=>handlers.get(16004)({world:f.world,session:f.session,data:{id},reply:f.session.send});
    call(); assert.equal(getByLabel(f.players[0],'strategy'),300); assert.equal(getByLabel(f.players[0],'hero_exp'),500000);
    call(); assert.equal(getByLabel(f.players[0],'strategy'),300); assert.equal(getByLabel(f.players[0],'hero_exp'),500000);
    const loaded=new Player(f.repo,f.repo.getRole(f.players[0].rid)!); assert.equal(getByLabel(loaded,'strategy'),300); assert.equal(getByLabel(loaded,'hero_exp'),500000);
  } finally { f.db.close(); }
});

test('trial rank mail inserts and daily marker roll back together, retry succeeds once after restart',()=>{
  const f=fixture();try{
    settleTrialRanking(f.world); const before=f.repo.getGlobal(marker);f.advance();
    const add=f.repo.addMail.bind(f.repo);let n=0;f.repo.addMail=(mail)=>{const id=add(mail);if(++n===2)throw Error('injected partial mail');return id;};
    assert.throws(()=>settleTrialRanking(f.world),/injected/);assert.equal(f.mails().length,0);assert.equal(f.repo.getGlobal(marker),before);assert.equal(f.packets.length,0);
    f.repo.addMail=add;const restarted=new World({...WORLD_DEPS(data),repo:f.repo} as any);restarted.now=f.world.now;settleTrialRanking(restarted);
    assert.equal(f.mails().length,3);settleTrialRanking(restarted);assert.equal(f.mails().length,3);
    f.advance(-1);settleTrialRanking(restarted);assert.equal(f.mails().length,3);assert.equal(JSON.parse(f.repo.getGlobal(marker)!).day,'2026-10-24');
  }finally{f.db.close();}
});

test('trial never backfills unobserved dates and uses frozen previous-day scores rather than newly improved ones',()=>{
  const f=fixture();try{
    settleTrialRanking(f.world);f.advance(3*86400);getDungeonSave(f.players[0]).trial.best=1000;
    settleTrialRanking(f.world);assert.equal(f.mails().length,3);assert.match(f.repo.listMails(f.players[0].rid)[0].content,/最高通过3关/);
    assert.equal(JSON.parse(f.repo.getGlobal(marker)!).day,'2026-10-26');
    f.advance(86400);settleTrialRanking(f.world);assert.equal(f.mails().length,6);
    assert.match(f.repo.listMails(f.players[0].rid)[0].content,/最高通过1000关/);
  }finally{f.db.close();}
});

test('trial successful wave saves ranking snapshot in same transaction; partial failure restores ranking and player',()=>{
  const f=fixture(1);try{
    const p=f.players[0],save=getDungeonSave(p);save.trial={best:0,start:1,next:1,status:1,passed:[]};p.markDirty('dungeon');
    p.set('hero',{heroes:[createHero(105010,1,600,12)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'4':1}});p.flush(true);
    settleTrialRanking(f.world);const before=f.repo.getGlobal(marker);
    const handlers=new Map<number,any>();new DungeonModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
    const run=()=>handlers.get(11031)({cmd:11031,world:f.world,session:f.session,data:{buff_id:10001}});
    const write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{write(...args);throw Error('injected trial module save');};
    run();assert.equal(f.repo.getGlobal(marker),before);assert.equal(getDungeonSave(p).trial.best,0);assert.equal(f.packets.findLast(p=>p.cmd===11031)?.data.res,0);
    f.repo.saveModule=write;run();assert.equal(getDungeonSave(p).trial.best,5);
    assert.deepEqual(JSON.parse(f.repo.getGlobal(marker)!).entries,[{rid:p.rid,best:5}]);
    const previous=f.repo.getGlobal(marker);f.advance(-86400);p.commitMutation(()=>{getDungeonSave(p).trial.best=7;recordTrialRanking(f.world,p);});assert.equal(f.repo.getGlobal(marker),previous);
  }finally{f.world.onlineByRid.clear();f.db.close();}
});
