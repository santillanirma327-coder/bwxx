import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const method = (className: string, name: string, next: string) => {
    const a = source.indexOf('var ' + className + '='), b = source.indexOf('__reflect(' + className + '.prototype', a), section = source.slice(a, b);
    const from = '.prototype.' + name + '=', start = section.indexOf(from) + from.length, end = section.indexOf(next, start);
    assert.ok(a >= 0 && b > a && start >= from.length && end > start); return section.slice(start, end);
  };
  const open = method('RgManCtrl', 'openRankUi', ',e.prototype.exeRunManRank='), execute = method('RgManCtrl', 'exeRunManRank', ',Object.defineProperty(e.prototype');
  const click = method('RunningManUi', 'btnClick', ',e.prototype.showAlert=');
  const send = method('RankCtrl', 'send15001', ',e.prototype.scmd15001Handler=');
  const init = method('RankRunningManViewUi', 'initHardType', ',e.prototype.updataView=');
  function controller() {
    const requests: {cmd: number; data: any}[] = [], shown: unknown[][] = [], daily = {RmType: 0}, rank: any = {};
    const c: any = {showView: (...args: unknown[]) => shown.push(args)};
    const sandbox = {RankCtrl: {gInst: () => rank}, RgManCtrl: {gInst: () => c},
      RankConst: {EVT1: 'rank-type', RankType: {runningMan: 4, ggzj: 25, singCamp_wei: 21}}, ViewConst: {rankRunningManUi: 'native-rank'},
      DailyDungeonCtrl: {gInst: () => daily}, NProtoNum: {S15001: 15001}, NetMgr: {gInst: () => ({sendMsg: (cmd: number, data: any) => requests.push({cmd, data: structuredClone(data)})})}};
    c.openRankUi = vm.runInNewContext('(' + open + ')', sandbox); c.exeRunManRank = vm.runInNewContext('(' + execute + ')', sandbox);
    rank.send15001 = vm.runInNewContext('(' + send + ')', sandbox);
    const initialize = vm.runInNewContext('(' + init + ')', sandbox);
    rank.sendEvent = (event: string, type: number) => {assert.equal(event, 'rank-type'); initialize.call({m_curCtrl: rank}, {getDataArray: () => [type]});};
    const handler = vm.runInNewContext('(' + click + ')', sandbox);
    const details = (country: number, hard = 0) => {daily.RmType = country; const link = {}; handler.call({m_curCtrl: daily, lookLab: link, _isHard: hard}, {currentTarget: link}); c.exeRunManRank();};
    return {c, requests, shown, daily, rank, details};
  }
  test(file + ': actual country details controller view and sender chain requests all four own full boards', () => {
    const {requests, shown, details} = controller(); for (const country of [1, 2, 3, 4]) details(country);
    assert.deepEqual(requests, [21, 22, 23, 24].map(type => ({cmd: 15001, data: {type, page: 1, num: 100}}))); assert.equal(shown.length, 4);
  });
  test(file + ': selected country also overrides a previous hard-tab flag in the actual sender', () => {
    const {requests, details} = controller(); for (const country of [1, 2, 3, 4]) details(country, 1);
    assert.deepEqual(requests.map(p => p.data.type), [21, 22, 23, 24]);
  });
  test(file + ': ordinary explicit rank requests keep their own board even while a country panel is selected', () => {
    const {requests, rank, daily} = controller(); daily.RmType = 4; rank.send15001(5, 1, 50, false); rank.send15001(2);
    assert.deepEqual(requests, [{cmd: 15001, data: {type: 5, page: 1, num: 50}}, {cmd: 15001, data: {type: 2, page: 1, num: 100}}]);
  });
  test(file + ': changing the actual panel back to normal or hard keeps their original protocol types', () => {
    const {requests, details} = controller(); details(2); details(0); details(0, 1);
    assert.deepEqual(requests.map(p => p.data.type), [22, 4, 25]);
  });
}
