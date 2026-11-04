import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { encodeFrame } from '../src/net/codec.ts';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ActivityDrawModule } from '../src/game/modules/activity/draw.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
    const db = new Db(':memory:'), repo = new Repo(db);
    const account = repo.findOrCreateAccount({ account: 'activity-read-boundaries', zoneId: 1 });
    const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'ActivityRead', lev: 1, career: 1, sex: 1, realm: 1, gold: 0 }));
    let now = Date.parse('2026-10-31T10:00:00+08:00') / 1000;
    const world: any = { now: () => now, deps: { ...WORLD_DEPS(data), repo }, log: { info() { }, warn() { }, error() { } } };
    const packets: any[] = [], handlers = new Map<number, any>();
    const session: any = { player, world, send(cmd: number, value: unknown) { encodeFrame(cmd, schemas[cmd], value as any, { fillDefaults: true }); packets.push({ cmd, data: structuredClone(value) }); } };
    for (const module of [new ActivityCommonModule(), new ActivityDrawModule()])
        module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    const call = (cmd: number, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ world, session, cmd, data: payload, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
    const sql = () => db.all('SELECT module,data FROM role_module WHERE rid=? ORDER BY module', player.rid);
    return { db, repo, player, packets, call, sql, setNow: (value: string) => { now = Date.parse(value) / 1000; } };
}
for (const cmd of [19011, 19101, 31501, 19329]) {
    test(`activity query ${cmd} does not create defaults, change dirty state or flush unrelated pending gold`, () => {
        const f = fixture();
        try {
            f.player.set('wallet', { res: { '-3': 42 } });
            const before = f.sql(), dirty = f.player.dirtyCount;
            assert.ok(f.call(cmd));
            assert.equal(f.player.dirtyCount, dirty);
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.read('activity'), undefined);
            assert.deepEqual(f.player.read('wallet'), { res: { '-3': 42 } });
            f.player.flush(true);
            assert.equal(f.repo.listModules(f.player.rid).includes('activity'), false);
        }
        finally {
            f.db.close();
        }
    });
}
for (const [cmd, payload] of [[19012, { lev: 15 }], [19103, { id: 100001 }], [31502, { id: 2 }], [19331, { task_id: 1 }]] as const) {
    test(`activity rejected ${cmd} preserves the business failure, pending wallet and absent activity state`, () => {
        const f = fixture();
        try {
            f.player.set('wallet', { res: { '-3': 42 } });
            const before = f.sql(), dirty = f.player.dirtyCount;
            assert.equal(f.call(cmd, payload).res, 0);
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.dirtyCount, dirty);
            assert.equal(f.player.read('activity'), undefined);
            assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
        }
        finally {
            f.db.close();
        }
    });
}
test('daily views project a new Shanghai day and charge cycle without rewriting the previous durable period', () => {
    const f = fixture();
    try {
        const ids = data.records<any>('acc_day_charge_data', '1').filter(r => r.cycle_start <= 1 && r.cycle_end >= 1).map(r => Number(r.id));
        const saved = { charge: { cycle: 1, days: 15, last: '2026-10-30', his: ids }, weekend: { date: '2026-10-30', ids: [1] }, note: 'keep' };
        f.player.set('activity', saved);
        f.player.flush(true);
        const before = f.sql();
        assert.equal(f.call(19101).cycle, 2);
        assert.equal(f.call(19101).days, 0);
        assert.equal(f.call(31501).gift_list.find((r: any) => r.id === 1).status, 1);
        assert.deepEqual(f.sql(), before);
        assert.deepEqual(f.player.read('activity'), saved);
        assert.equal(f.player.dirtyCount, 0);
    }
    finally {
        f.db.close();
    }
});
for (const [cmd, payload] of [[19012, { lev: 15 }], [19103, { id: 100001 }], [31502, { id: 1 }], [19331, { task_id: 1 }]] as const) {
    test(`activity ${cmd} cannot overwrite unreadable durable JSON with a fresh reward marker`, () => {
        const f = fixture();
        try {
            f.player.row.lev = 220;
            f.repo.saveModule(f.player.rid, 'activity', {});
            f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.player.rid, 'activity');
            const before = f.sql();
            assert.equal(f.call(cmd, payload).res, 0);
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.read('activity'), undefined);
            assert.equal(f.player.dirtyCount, 0);
        }
        finally {
            f.db.close();
        }
    });
}
for (const raw of [null, [], { up_level: null }, { up_level: [true] }, { charge: { cycle: 1, days: -1, last: '', his: [] } }, { weekend: { date: '2026-02-30', ids: [] } }, { consume: { total: 100, claimed: 'broken' } }]) {
    test(`common malformed state ${JSON.stringify(raw)} is never repaired by query or claim`, () => {
        const f = fixture();
        try {
            f.player.row.lev = 220;
            f.player.set('activity', raw);
            f.player.flush(true);
            f.player.set('wallet', { res: { '-3': 42 } });
            const before = f.sql(), dirty = f.player.dirtyCount, cached = structuredClone(f.player.read('activity'));
            for (const cmd of [19011, 19101, 31501, 19329])
                assert.ok(f.call(cmd));
            for (const [cmd, args] of [[19012, { lev: 15 }], [19103, { id: 100001 }], [31502, { id: 1 }], [19331, { task_id: 1 }]] as const) {
                const response = f.call(cmd, args);
                assert.equal(response.res, 0);
                assert.match(response.msg, /存档异常/);
            }
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.dirtyCount, dirty);
            assert.deepEqual(f.player.read('activity'), cached);
        }
        finally {
            f.db.close();
        }
    });
}
test('a valid pending common activity cache cannot mask malformed durable JSON or flush pending resources', () => {
    const f = fixture();
    try {
        f.repo.saveModule(f.player.rid, 'activity', {});
        f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.player.rid, 'activity');
        f.player.set('activity', { up_level: [], consume: { total: 100, claimed: [] } });
        f.player.set('wallet', { res: { '-3': 42 } });
        const before = f.sql(), dirty = f.player.dirtyCount, cache = structuredClone(f.player.read('activity'));
        const response = f.call(19331, { task_id: 1 });
        assert.equal(response.res, 0);
        assert.match(response.msg, /存档异常/);
        assert.deepEqual(f.sql(), before);
        assert.equal(f.player.dirtyCount, dirty);
        assert.deepEqual(f.player.read('activity'), cache);
    }
    finally {
        f.db.close();
    }
});
test('a successful weekend claim commits the new period and keeps unrelated shared draw state and metadata', () => {
    const f = fixture();
    try {
        const saved = { weekend: { date: '2026-10-30', ids: [1] }, jade: { untouched: [1, 2] }, note: 'keep' };
        f.player.set('activity', saved);
        f.player.flush(true);
        const before = f.sql();
        f.call(31501);
        assert.deepEqual(f.sql(), before);
        assert.equal(f.call(31502, { id: 1 }).res, 1);
        const durable: any = f.repo.loadModule(f.player.rid, 'activity', null);
        assert.deepEqual(durable.weekend, { date: '2026-10-31', ids: [1] });
        assert.deepEqual(durable.jade, saved.jade);
        assert.equal(durable.note, 'keep');
        const after = f.sql();
        assert.equal(f.call(31502, { id: 1 }).res, 0);
        assert.deepEqual(f.sql(), after);
    }
    finally {
        f.db.close();
    }
});
for (const cmd of [30607, 30611, 19305]) {
    test(`shared activity draw query ${cmd} cannot create defaults or flush pending resources`, () => {
        const f = fixture();
        try {
            f.player.set('wallet', { res: { '-3': 42 } });
            const before = f.sql(), dirty = f.player.dirtyCount;
            assert.ok(f.call(cmd));
            assert.equal(f.player.dirtyCount, dirty);
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.read('activity'), undefined);
        }
        finally {
            f.db.close();
        }
    });
}
for (const [cmd, args] of [[30608, { base_id: 1 }], [30609, { times: 1 }], [30610, {}], [30612, { times: 1 }], [30613, { stage: 10 }], [19307, { wish_show_list: [] }], [19308, { times: 1 }], [19309, { stage: 10 }], [19310, {}]] as const) {
    test(`shared draw rejection ${cmd} preserves pending resources and cannot overwrite bad durable JSON`, () => {
        const f = fixture();
        try {
            f.player.set('wallet', { res: { '-3': 42 } });
            let before = f.sql();
            const dirty = f.player.dirtyCount;
            assert.equal(f.call(cmd, args).res, 0);
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.dirtyCount, dirty);
            assert.equal(f.player.read('activity'), undefined);
            f.repo.saveModule(f.player.rid, 'activity', {});
            f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.player.rid, 'activity');
            before = f.sql();
            const damaged = f.call(cmd, args);
            assert.equal(cmd === 19310 || cmd === 30610 ? damaged.first_red_status : damaged.res, 0);
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.dirtyCount, dirty);
            assert.equal(f.player.read('activity'), undefined);
            assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
        }
        finally {
            f.db.close();
        }
    });
}
