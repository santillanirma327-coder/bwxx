import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { JinnangSchemesModule } from '../src/game/modules/jinnangSchemes.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
const commands = [12903, 12904, 12905, 12906, 12908, 12909, 12910, 12911];
function fixture() {
    const db = new Db(':memory:'), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'scheme-boundary', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'SchemeBoundary', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    const heroes = [createHero(105010, 1, 100, 15), createHero(101010, 2, 100, 15)];
    heroes[0].jinnang_list = [{ id: 1000, base_id: 9030010, pos: 1, bind: 0, exattr: [] }];
    heroes[1].jinnang_list = [{ id: 1001, base_id: 9030020, pos: 1, bind: 1, exattr: [] }];
    p.set('hero', { heroes, next_id: 3, max_num: 100, buy_count: 0 });
    p.set('bag', { next_id: 2000, items: [{ id: 1003, base_id: 9030030, num: 2, bind: 0, exattr: [] }, { id: 1004, base_id: 9030040, num: 1, bind: 1, exattr: [] }] });
    const save = { version: 1, limit: 8, nextId: 2, schemes: [{ id: 1, name: '原方案', time: '2026-11-01 12:00:00', slots: [{ id: 1000, pos: 1 }] }] };
    p.set('jinnangSchemes', save);
    p.set('wallet', { res: { '-3': 1000 } });
    p.flush(true);
    const handlers = new Map<number, any>(), packets: any[] = [];
    const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1793540000, log: { info() { }, warn() { }, error() { } }, invalidateRank() { } };
    const session: any = { player: p, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
    new JinnangSchemesModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
    const args = (cmd: number): any => cmd === 12903 ? { scheme_id: 0, name: '新方案', jinnang_list: [{ id: 1004, pos: 1, src_hero_id: 0, src_pos: 0 }] } : cmd === 12904 ? { hero_id: 1, name: '保存当前' } : cmd === 12906 ? { scheme_id: 1, hero_id: 2 } : cmd === 12908 || cmd === 12911 ? { hero_id: 1 } : cmd === 12910 ? { scheme_id: 1, name: '新名字' } : { scheme_id: 1 };
    const call = (cmd: number, value: any = args(cmd)) => { packets.length = 0; handlers.get(cmd)({ world, session, cmd, data: value, reply: session.send }); return packets.find(v => v.cmd === cmd)?.data; };
    const state = () => ({ hero: structuredClone(p.read('hero')), bag: structuredClone(p.read('bag')), wallet: structuredClone(p.read('wallet')), schemes: structuredClone(p.read('jinnangSchemes')), dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', p.rid) });
    return { db, repo, p, session, world, save, call, state, packets };
}
for (const cmd of commands)
    for (const raw of ['{broken', 'null', '[]'])
        test(`preset ${cmd} rejects corrupt durable schemes ${raw} hidden by valid cache`, () => {
            const f = fixture();
            try {
                f.p.read('jinnangSchemes');
                f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'jinnangSchemes');
                f.p.set('wallet', { res: { '-3': 1200 } });
                const before = f.state();
                assert.equal(f.call(cmd).res, 0);
                assert.deepEqual(f.state(), before);
                assert.deepEqual(f.packets.map(v => v.cmd), [cmd]);
            }
            finally {
                f.db.close();
            }
        });
for (const key of ['hero', 'bag', 'wallet'])
    for (const raw of ['{broken', 'null'])
        test(`preset ${key} durable ${raw} cannot be replaced behind cached ownership or currency`, () => {
            const f = fixture();
            try {
                f.p.read(key);
                f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, key);
                const before = f.state();
                assert.equal(f.call(key === 'wallet' ? 12909 : 12906).res, 0);
                assert.deepEqual(f.state(), before);
            }
            finally {
                f.db.close();
            }
        });
for (const raw of [null, false, 0])
    test(`preset root ${JSON.stringify(raw)} is corrupt rather than an absent free expansion state`, () => {
        const f = fixture();
        try {
            f.p.set('jinnangSchemes', raw);
            f.p.flush(true);
            const before = f.state();
            assert.deepEqual(f.call(12901), { limit: 0, next_cost: 0, scheme_list: [] });
            assert.equal(f.call(12909).res, 0);
            assert.deepEqual(f.state(), before);
        }
        finally {
            f.db.close();
        }
    });
test('preset queries treat legacy absent per-hero lists as empty without initializing the source', () => {
    const f = fixture();
    try {
        delete f.p.read<any>('hero').heroes[1].jinnang_list;
        f.p.markDirty('hero');
        f.p.flush(true);
        const before = f.state();
        assert.equal(f.call(12901).scheme_list.length, 1);
        assert.ok(f.call(12907, { hero_id: 1 }).jinnang_list.length > 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('preset query sees authoritative pending names while leaving durable old state and dirty markers unchanged', () => {
    const f = fixture();
    try {
        f.p.read<any>('jinnangSchemes').schemes[0].name = '待保存名字';
        f.p.markDirty('jinnangSchemes');
        const before = f.state();
        assert.equal(f.call(12901).scheme_list[0].name, '待保存名字');
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('preset one-click removal into an absent bag creates an allocator beyond all worn instances', () => {
    const f = fixture();
    try {
        f.p.read<any>('hero').heroes[0].jinnang_list[0].id = 5000;
        f.p.markDirty('hero');
        f.p.flush(true);
        f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'bag');
        const fresh = new Player(f.repo, f.p.row);
        f.session.player = fresh;
        assert.equal(f.call(12908).res, 1);
        const bag = fresh.read<any>('bag');
        assert.equal(bag.items[0].id, 5000);
        assert.equal(bag.next_id, 5001);
    }
    finally {
        f.db.close();
    }
});
for (const cmd of [12906, 12908, 12909, 12911])
    test(`preset ${cmd} publishes projections without saving unrelated default modules`, () => {
        const f = fixture();
        try {
            const before = f.repo.listModules(f.p.rid);
            assert.equal(f.call(cmd).res, 1);
            assert.deepEqual(f.repo.listModules(f.p.rid), before);
            assert.equal(f.p.dirtyCount, 0);
        }
        finally {
            f.db.close();
        }
    });
test('preset split cannot allocate below a high-ID wearer temporarily removed during planning', () => {
    const f = fixture();
    try {
        f.p.read<any>('hero').heroes[1].jinnang_list[0].id = 9000;
        f.p.read<any>('bag').next_id = 5000;
        f.p.read<any>('jinnangSchemes').schemes[0].slots = [{ id: 1003, pos: 1 }, { id: 9000, pos: 2 }];
        for (const key of ['hero', 'bag', 'jinnangSchemes'])
            f.p.markDirty(key);
        f.p.flush(true);
        const before = f.state();
        assert.equal(f.call(12906, { hero_id: 1, scheme_id: 1 }).res, 0);
        assert.deepEqual(f.state(), before);
    }
    finally {
        f.db.close();
    }
});
test('valid low legacy instance IDs still split above their real owned maximum without imposing a new minimum', () => {
    const f = fixture();
    try {
        const heroes = f.p.read<any>('hero').heroes;
        heroes[0].jinnang_list[0].id = 1;
        heroes[1].jinnang_list = [];
        f.p.set('bag', { items: [{ id: 2, base_id: 9030030, num: 2, bind: 0, exattr: [] }], next_id: 3 });
        f.p.read<any>('jinnangSchemes').schemes[0].slots = [{ id: 2, pos: 1 }];
        for (const key of ['hero', 'jinnangSchemes'])
            f.p.markDirty(key);
        f.p.flush(true);
        assert.equal(f.call(12906, { hero_id: 1, scheme_id: 1 }).res, 1);
        assert.equal(f.p.read<any>('hero').heroes[0].jinnang_list[0].id, 3);
        assert.equal(f.p.read<any>('bag').next_id, 4);
    }
    finally {
        f.db.close();
    }
});
for (const cmd of [12901, 12907])
    test(`cold preset query ${cmd} cannot treat an unreadable existing scheme as a missing default`, () => {
        const f = fixture();
        try {
            f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'jinnangSchemes');
            const fresh = new Player(f.repo, f.p.row);
            f.session.player = fresh;
            const rows = f.db.all('SELECT * FROM role_module ORDER BY module');
            const reply = f.call(cmd, { hero_id: 1 });
            assert.deepEqual(reply, cmd === 12901 ? { limit: 0, next_cost: 0, scheme_list: [] } : { jinnang_list: [] });
            assert.equal(fresh.dirtyCount, 0);
            assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), rows);
        }
        finally {
            f.db.close();
        }
    });
test('a missing preset queried earlier observes a later durable creation on the same real Player', () => {
    const f = fixture();
    try {
        f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'jinnangSchemes');
        const fresh = new Player(f.repo, f.p.row);
        f.session.player = fresh;
        assert.deepEqual(f.call(12901).scheme_list, []);
        assert.equal(f.repo.listModules(f.p.rid).includes('jinnangSchemes'), false);
        f.repo.saveModule(f.p.rid, 'jinnangSchemes', { ...f.save, schemes: [{ ...f.save.schemes[0], name: '后来创建' }] });
        assert.equal(f.call(12901).scheme_list[0].name, '后来创建');
        assert.equal(fresh.dirtyCount, 0);
    }
    finally {
        f.db.close();
    }
});
test('repairing a rejected durable preset record permits one expansion retry with exact pending gold and no double fee', () => {
    const f = fixture();
    try {
        f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', 'null', f.p.rid, 'jinnangSchemes');
        f.p.set('wallet', { res: { '-3': 1200 } });
        const before = f.state();
        assert.equal(f.call(12909).res, 0);
        assert.deepEqual(f.state(), before);
        f.repo.saveModule(f.p.rid, 'jinnangSchemes', f.save);
        assert.equal(f.call(12909).res, 1);
        assert.equal(f.p.read<any>('wallet').res['-3'], 1100);
        assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', null).res['-3'], 1100);
        assert.equal(f.p.read<any>('jinnangSchemes').limit, 9);
    }
    finally {
        f.db.close();
    }
});
