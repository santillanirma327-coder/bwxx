import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
const guild = (id: number) => ({ id, name: 'Indexed' + id, lev: 1, exp: 50, board: 'keep raw state', banner: '', flagId: 1, joinType: 1, joinLev: 20, leaderId: id + 100, createTime: 1, members: { [id + 100]: { rid: id + 100, post: 2, value: 40 } }, applies: [], skills: { '1:1': 3 }, logs: [], active: { day: 20261031, today: 10, week: 30, weekDay: 20261026, tasks: {} }, activeClaimed: { version: 2, weekDay: 20261026, roles: { [id + 100]: 2 } }, fete: { version: 2, day: 20261031, num: 200 } });
test('single-guild authority reads return the exact full durable row at both ends without touching other rows', () => { const db = new Db(':memory:'), repo = new Repo(db); try {
    for (const id of [1, 50, 100])
        repo.saveGuild(guild(id));
    const before = repo.allGuilds();
    for (const id of [1, 50, 100])
        assert.deepEqual(repo.getGuild(id), before.find(g => g.guild_id === id));
    for (const id of [0, -1, 2, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])
        assert.equal(repo.getGuild(id), undefined);
    assert.deepEqual(repo.allGuilds(), before);
}
finally {
    db.close();
} });
test('indexed authority reads observe writes in the current transaction and the original row after rollback', () => { const db = new Db(':memory:'), repo = new Repo(db); try {
    repo.saveGuild(guild(1));
    const original = repo.getGuild(1);
    assert.throws(() => repo.transaction(() => { repo.saveGuild({ ...guild(1), joinLev: 40, name: 'Uncommitted' }); assert.equal(repo.getGuild(1)?.join_lev, 40); assert.equal(repo.getGuild(1)?.name, 'Uncommitted'); throw Error('rollback'); }), /rollback/);
    assert.deepEqual(repo.getGuild(1), original);
    repo.saveGuild({ ...guild(1), joinLev: 60 });
    assert.equal(repo.getGuild(1)?.join_lev, 60);
    repo.deleteGuild(1);
    assert.equal(repo.getGuild(1), undefined);
}
finally {
    db.close();
} });
test('a returned SQL snapshot cannot become a cache or mutate the saved guild state', () => { const db = new Db(':memory:'), repo = new Repo(db); try {
    repo.saveGuild(guild(1));
    const row = repo.getGuild(1)!;
    row.name = 'local only';
    row.fete = 'null';
    assert.equal(repo.getGuild(1)?.name, 'Indexed1');
    assert.deepEqual(JSON.parse(repo.getGuild(1)!.fete), guild(1).fete);
}
finally {
    db.close();
} });
