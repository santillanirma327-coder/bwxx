import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { JadeModule } from '../src/game/modules/jade.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
// Adapted from ac98e01 by dsh-migrate: the native request contains hero_id only.
// Use the actual JadeModule without swallowing unrelated registration failures.
const data = new GameData('data/config'), schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture(roster = true) {
    const db = new Db(':memory:'), repo = new Repo(db), account = repo.findOrCreateAccount({ account: 'jade-candidates', zoneId: 1 });
    const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'JadeCandidates', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    if (roster)
        player.set('hero', { heroes: [1, 2, 3].map(id => createHero(105010, id, 100, 6)), next_id: 4, max_num: 100, buy_count: 0 });
    player.flush(true);
    const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, log: { info() { }, warn() { }, error() { } } };
    const handlers = new Map<number, any>(), packets: any[] = [], session: any = { player, world, send(cmd: number, payload: any) { packets.push({ cmd, data: structuredClone(payload) }); } };
    new JadeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    const call = (payload = { hero_id: 1 }) => { packets.length = 0; handlers.get(20053)({ world, session, cmd: 20053, data: payload, reply: session.send }); return packets.find(p => p.cmd === 20053)?.data; };
    const sql = () => db.all('SELECT module,data FROM role_module WHERE rid=? ORDER BY module', player.rid);
    return { db, repo, player, session, call, sql };
}
const attrs = [{ type: 7, target: 0, value: 2, desc: '星级' }, { type: 15, target: 0, value: 0, desc: '提炼' }, { type: 17, target: 0, value: 0, desc: '阶' }];
function seed(f: ReturnType<typeof fixture>) {
    const save = f.player.read<any>('hero');
    save.heroes[0].jade_list = [{ id: 1000, base_id: 4000203, pos: 1, exattr: structuredClone(attrs) }];
    save.heroes[1].jade_list = [{ id: 1001, base_id: 4000203, pos: 1, exattr: structuredClone(attrs) }, { id: 1003, base_id: 4000303, pos: 3, exattr: structuredClone(attrs) }];
    save.heroes[2].jade_list = [{ id: 1008, base_id: 4000811, pos: 8, exattr: structuredClone(attrs) }];
    for (const hero of save.heroes)
        for (const item of hero.jade_list) {
            const config: any = data.record('item_data', 'get_data', item.base_id);
            assert.equal(config?.group, 25);
            assert.equal(config.type, item.pos);
        }
    f.player.markDirty('hero');
    f.player.flush(true);
}
test('native hero_id-only request returns other owned heroes at all jade positions, preserving exact cultivation attributes', () => {
    const f = fixture();
    try {
        seed(f);
        const reply = f.call();
        assert.deepEqual(reply.list.map((r: any) => [r.hero_id, r.pos, r.base_id]), [[2, 1, 4000203], [2, 3, 4000303], [3, 8, 4000811]]);
        for (const row of reply.list) {
            assert.deepEqual(row.exattr, attrs);
            assert.ok(row.hero_name);
        }
    }
    finally {
        f.db.close();
    }
});
test('candidate response encodes every native field without filling defaults', () => {
    const f = fixture();
    try {
        seed(f);
        const reply = f.call(), missing: string[] = [];
        assert.doesNotThrow(() => encodeFrame(20053, schemas[20053], reply, { fillDefaults: true, onMissing: field => missing.push(field) }));
        assert.deepEqual(missing, []);
    }
    finally {
        f.db.close();
    }
});
test('an existing empty roster returns an empty list without dirty state or SQL changes', () => {
    const f = fixture();
    try {
        const before = f.sql();
        assert.deepEqual(f.call(), { list: [] });
        assert.equal(f.player.dirtyCount, 0);
        assert.deepEqual(f.sql(), before);
    }
    finally {
        f.db.close();
    }
});
test('querying a missing hero module cannot create a default roster or a deferred write', () => {
    const f = fixture(false);
    try {
        const before = f.sql();
        assert.deepEqual(f.call(), { list: [] });
        assert.equal(f.player.dirtyCount, 0);
        assert.equal(f.player.read('hero'), undefined);
        f.player.flush(true);
        assert.deepEqual(f.sql(), before);
    }
    finally {
        f.db.close();
    }
});
test('candidate lookup cannot normalize a legacy absent jade_list in the real cached roster', () => {
    const f = fixture();
    try {
        delete f.player.read<any>('hero').heroes[1].jade_list;
        f.player.markDirty('hero');
        f.player.flush(true);
        const before = structuredClone(f.player.read('hero')), sql = f.sql();
        f.call();
        assert.deepEqual(f.player.read('hero'), before);
        assert.deepEqual(f.sql(), sql);
        assert.equal(f.player.dirtyCount, 0);
    }
    finally {
        f.db.close();
    }
});
test('legacy malformed cultivation fields cannot break the candidate packet or repair the saved jade', () => {
    const f = fixture();
    try {
        seed(f);
        const save = f.player.read<any>('hero');
        save.heroes[1].jade_list[0].exattr.push(null, { type: 70000, target: 0, value: 1, desc: '' }, { type: 7, target: 0, value: 2147483648, desc: '' });
        f.player.markDirty('hero');
        f.player.flush(true);
        const before = structuredClone(save), sql = f.sql(), reply = f.call();
        assert.doesNotThrow(() => encodeFrame(20053, schemas[20053], reply, { fillDefaults: true }));
        assert.deepEqual(reply.list[0].exattr, attrs);
        assert.deepEqual(f.player.read('hero'), before);
        assert.deepEqual(f.sql(), sql);
        assert.equal(f.player.dirtyCount, 0);
    }
    finally {
        f.db.close();
    }
});
for (const raw of [null, [], { heroes: 'broken' }, { heroes: [null] }]) {
    test(`malformed roster ${JSON.stringify(raw)} remains untouched and has a safe empty candidate response`, () => {
        const f = fixture();
        try {
            f.player.set('hero', raw);
            f.player.flush(true);
            const before = f.sql();
            assert.deepEqual(f.call(), { list: [] });
            assert.deepEqual(f.sql(), before);
            assert.equal(f.player.dirtyCount, 0);
        }
        finally {
            f.db.close();
        }
    });
}
test('a fresh Player reads durable owned candidates and a later request observes current cached changes', () => {
    const f = fixture();
    try {
        seed(f);
        const fresh = new Player(f.repo, f.repo.getRole(f.player.rid)!);
        f.session.player = fresh;
        assert.equal(f.call().list.length, 3);
        assert.equal(fresh.dirtyCount, 0);
        fresh.read<any>('hero').heroes[1].jade_list[0].exattr[0].value = 3;
        fresh.markDirty('hero');
        const sql = f.sql();
        assert.equal(f.call().list[0].exattr[0].value, 3);
        assert.deepEqual(f.sql(), sql);
        assert.equal(fresh.dirtyCount, 1);
    }
    finally {
        f.db.close();
    }
});
