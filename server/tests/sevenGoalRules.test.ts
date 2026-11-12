import assert from 'node:assert/strict';
import {test} from 'node:test';
import {GameData} from '../src/data/configLoader.ts';
import {sevenGoalCatalog, sevenGoalWindow} from '../src/game/services/sevenGoalRules.ts';
import fs from 'node:fs';
import {encodeFrame} from '../src/net/codec.ts';

const data = () => new GameData('data/config');
const stamp = (value: string) => Date.parse(value)/1000;
test('the actual seven pages retain98 tasks,21 gifts,free daily gifts and the original100-task final chest', () => {
  const catalog = sevenGoalCatalog(data());
  assert.deepEqual([catalog.days.length,catalog.tasks.length,catalog.gifts.length,catalog.chests.length], [7,98,21,4]);
  assert.deepEqual(catalog.chests.map(chest => chest.required), [20,50,70,100]);
  assert.ok(catalog.chests[3].required > catalog.tasks.length);
  assert.deepEqual(catalog.gifts.filter(gift => gift.price === 0).map(gift => gift.id), [1,4,7,10,13,16,19]);
  assert.deepEqual(catalog.tasks[0].rewards, [{type:'gain',label:'item',base_id:2,bind:1,num:100},{type:'gain',label:'item',base_id:1000050,bind:1,num:100}]);
  assert.equal(catalog.gifts[1].price, 150);
  assert.equal(catalog.gifts[1].rewards[0].num, 300);
  assert.deepEqual(catalog.tasks.find(task => task.id === 98)!.triggers, [121,123]);
});
test('returned catalog mutations never change the shared original configuration', () => {
  const source = data(), first = sevenGoalCatalog(source);
  first.tasks[0].rewards[0].num = 999;
  first.days[0].tasks.pop();
  const again = sevenGoalCatalog(source);
  assert.equal(again.tasks[0].rewards[0].num, 100);
  assert.equal(again.days[0].tasks.length, 14);
});
test('gift remaining limits fit the actual30901 signed16 field and reject its first overflow', () => {
  const source=data(),row=source.record<any>('seven_day_goal_data','3',2)!;
  row.buy_times=32767;const catalog=sevenGoalCatalog(source);
  const schema=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'))[30901];
  assert.doesNotThrow(()=>encodeFrame(30901,schema,{day:1,finish_num:0,treasure_list:[],end_time:1794499200,day_list:[{day:1,task_list:[],gift_list:[{gift_id:2,remain_num:catalog.gifts[1].limit}]}],deprecate_task_list:[]},{fillDefaults:false}));
  row.buy_times=32768;assert.throws(()=>sevenGoalCatalog(source),/七日目标/);
});
test('a23:50 registration unlocks day2 at Shanghai midnight and has one eighth-day claim window', () => {
  const created = stamp('2026-11-02T23:50:00+08:00');
  assert.equal(sevenGoalWindow(created, stamp('2026-11-02T23:59:59+08:00')).day, 1);
  const second = sevenGoalWindow(created, stamp('2026-11-03T00:05:00+08:00'));
  assert.equal(second.day, 2);
  assert.equal(second.end, stamp('2026-11-10T00:00:00+08:00'));
  const eighth = sevenGoalWindow(created, stamp('2026-11-09T23:59:59+08:00'));
  assert.equal(eighth.day, 7); assert.equal(eighth.active, true);
  const end = sevenGoalWindow(created, eighth.end);
  assert.equal(end.active, false);
  assert.equal(sevenGoalWindow(created, eighth.end+100*86400).end, eighth.end);
});
test('a valid old epoch remains expired instead of being renewed from the query time', () => {
  const old = sevenGoalWindow(0, stamp('2026-11-12T00:00:00+08:00'));
  assert.equal(old.active, false); assert.equal(old.day, 7); assert.equal(old.end, 662400);
});
for (const [created, now] of [[-1,1],[1,0],[NaN,1],[1,NaN],[1.5,2],[1,Infinity],[0x7fffffff-1,0x7fffffff]]) {
  test('invalid or future registration cannot become a fresh reward period: '+created+'/'+now, () => {
    assert.throws(() => sevenGoalWindow(created, now), /七日目标/);
  });
}
for (const bad of [-1,0,1.5,'100',null,undefined,2147483648]) {
  test('a malformed last reward refuses the complete catalog: '+String(bad), () => {
    const source = data(); source.record<any>('seven_day_goal_data','2',98)!.award['0'].num = bad;
    assert.throws(() => sevenGoalCatalog(source), /七日目标/);
  });
}
for (const bad of [0,-1,1.5,'150',null,undefined]) {
  test('a paid gift cannot silently turn into a free or rounded purchase: '+String(bad), () => {
    const source = data(); source.record<any>('seven_day_goal_data','3',2)!.current_price['0'].num = bad;
    assert.throws(() => sevenGoalCatalog(source), /七日目标/);
  });
}
test('an original free gift cannot acquire a hidden server-only price', () => {
  const source = data(); source.record<any>('seven_day_goal_data','3',1)!.current_price['0'].num = 1;
  assert.throws(() => sevenGoalCatalog(source), /七日目标/);
});
test('a valid reciprocal three-task cycle is rejected instead of locking all claims behind itself', () => {
  const source = data(); source.record<any>('seven_day_goal_data','2',93)!.pre_id = 95;
  source.record<any>('seven_day_goal_data','2',95)!.after_id = 93;
  assert.throws(() => sevenGoalCatalog(source), /七日目标/);
});
for (const mutation of ['missing-task','duplicate-task','cross-day-gift','wrong-tab','broken-chain','wrong-target','wrong-bind','unknown-item','partial-descriptor','bad-trigger','duplicate-trigger']) {
  test('original membership and full descriptors reject '+mutation, () => {
    const source = data(), day = source.record<any>('seven_day_goal_data','1',1)!, task = source.record<any>('seven_day_goal_data','2',1)!;
    if (mutation === 'missing-task') day.task_list = day.task_list.split(',').slice(1).join(',');
    if (mutation === 'duplicate-task') day.task_list += ',1';
    if (mutation === 'cross-day-gift') day.gift_list += ',4';
    if (mutation === 'wrong-tab') task.goal_type = 999;
    if (mutation === 'broken-chain') task.after_id = 999;
    if (mutation === 'wrong-target') source.record<any>('seven_day_goal_data','2',93)!.target = '30';
    if (mutation === 'wrong-bind') task.award['0'].bind = 0;
    if (mutation === 'unknown-item') task.award['0'].base_id = 2147483647;
    if (mutation === 'partial-descriptor') task.award['2'] = {};
    if (mutation === 'bad-trigger') task.trigger_type = '121;bad';
    if (mutation === 'duplicate-trigger') task.trigger_type = '121;121';
    assert.throws(() => sevenGoalCatalog(source), /七日目标/);
  });
}
