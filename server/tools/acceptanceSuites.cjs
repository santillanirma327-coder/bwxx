'use strict';
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

// Ports, artifacts, restart mode and suite-only environment must move together.
const suites = {
  '--choice-reward-bounds': { ports: [20440,20441], directory: 'choice-reward-bounds', tool: 'choiceRewardBoundsBrowserAcceptance.cjs' },
  '--economy-background-wallet': { ports: [20420,20421], directory: 'economy-background-wallet', tool: 'economyBackgroundBrowserAcceptance.cjs', env: () => ({ECONOMY_BACKGROUND_KEY:'wallet'}) },
  '--economy-background-bag': { ports: [20430,20431], directory: 'economy-background-bag', tool: 'economyBackgroundBrowserAcceptance.cjs', env: () => ({ECONOMY_BACKGROUND_KEY:'bag'}) },
  '--recharge-reward-bounds': { ports: [20410,20411], directory: 'recharge-reward-bounds', tool: 'rechargeRewardBoundsBrowserAcceptance.cjs' },
  '--welfare-reward-bounds': { ports: [20400,20401], directory: 'welfare-reward-bounds', tool: 'welfareRewardBoundsBrowserAcceptance.cjs' },
  '--snapup-background': { ports: [20390,20391], directory: 'snapup-background', tool: 'snapupBackgroundBrowserAcceptance.cjs', env: stamp => ({ OPEN_TIME: String(Math.floor(stamp / 1000) - 149 * 86400) }) },
  '--recharge-background': { ports: [20380,20381], directory: 'recharge-background', tool: 'rechargeBackgroundBrowserAcceptance.cjs' },
  '--seven-login-background': { ports: [20370,20371], directory: 'seven-login-background', tool: 'sevenLoginBackgroundBrowserAcceptance.cjs' },
  '--welfare-background': { ports: [20360,20361], directory: 'welfare-background', tool: 'welfareBackgroundBrowserAcceptance.cjs' },
  '--shu-treasure-gift': { ports: [20350,20351], directory: 'shu-treasure-gift', tool: 'shuTreasureGiftBrowserAcceptance.cjs' },
  '': { ports: [29780, 29781], directory: 'hangup-stage-award-audit', tool: 'hangupStageBrowserAcceptance.cjs' },
  '--rank': { ports: [19510, 19511], directory: 'rank-query', tool: 'rankQueryBrowserAcceptance.cjs', env: () => ({ WORLD_LEVEL: '108' }) },
  '--arena': { ports: [19720, 19721], directory: 'arena-rank', tool: 'arenaBrowserAcceptance.cjs', coldArg: '--reenter-only', env: stamp => ({ BROWSER_ACCOUNT: `arena-rank-${stamp}` }) },
  '--titles': { ports: [29690, 29691], directory: 'rank-title-settlement', tool: 'rankTitleBrowserAcceptance.cjs', env: () => ({ WORLD_LEVEL: '108' }) },
  '--idle': { ports: [19730, 19731], directory: 'idle-session', tool: 'idleBrowserAcceptance.cjs', env: () => ({ IDLE_TIMEOUT_MS: '6000' }) },
  '--access': { ports: [19740, 19741], directory: 'access-policy', tool: 'accessBrowserAcceptance.cjs', env: () => ({ AUTH_MODE: 'ticket', AUTH_SECRET: randomBytes(32).toString('hex'), GM_ACCESS_MODE: 'admin', GM_ACCOUNTS: 'access_admin', SIMULATED_CHARGE_MODE: 'disabled' }) },
  '--modules': { ports: [19750, 19751], directory: 'module-responsibilities', tool: 'moduleBrowserAcceptance.cjs' },
  '--legacy': { ports: [19760, 19761], directory: 'collaborator-fixes-audit', tool: 'legacyFixesBrowserAcceptance.cjs' },
  '--cycles': { ports: [19770, 19771], directory: 'cycles-and-rewards-audit', tool: 'cycleRewardsBrowserAcceptance.cjs' },
  '--arena-week': { ports: [19780, 19781], directory: 'arena-week-migration', tool: 'arenaWeekBrowserAcceptance.cjs' },
  '--tax-state': { ports: [19790, 19791], directory: 'tax-state-validation', tool: 'taxStateBrowserAcceptance.cjs' },
  '--guild-active': { ports: [19800, 19801], directory: 'guild-active-reward', tool: 'guildActiveBrowserAcceptance.cjs' },
  '--guild-skills': { ports: [19810, 19811], directory: 'guild-skills-atomic', tool: 'guildSkillsBrowserAcceptance.cjs' },
  '--guild-fete': { ports: [19820, 19821], directory: 'guild-fete-durability', tool: 'guildFeteBrowserAcceptance.cjs' },
  '--arena-season': { ports: [19830, 19831], directory: 'arena-season-settlement', tool: 'arenaSeasonBrowserAcceptance.cjs' },
  '--guild-admin': { ports: [19840, 19841], directory: 'guild-admin-atomic', tool: 'guildAdminBrowserAcceptance.cjs' },
  '--guild-members': { ports: [19850, 19851], directory: 'guild-member-protocol', tool: 'guildMemberBrowserAcceptance.cjs' },
  '--guild-membership': { ports: [19860, 19861], directory: 'guild-membership-atomic', tool: 'guildMembershipBrowserAcceptance.cjs' },
  '--guild-create': { ports: [19870, 19871], directory: 'guild-create-atomic', tool: 'guildCreateBrowserAcceptance.cjs' },
  '--guild-settings': { ports: [19880, 19881], directory: 'guild-join-settings', tool: 'guildJoinSettingsBrowserAcceptance.cjs' },
  '--protocol-projection': { ports: [19890, 19891], directory: 'collaborator-protocol-projection', tool: 'protocolProjectionBrowserAcceptance.cjs' },
  '--arena-legacy': { ports: [19900, 19901], directory: 'arena-legacy-season', tool: 'arenaSeasonBrowserAcceptance.cjs', env: () => ({ ARENA_LEGACY_AUDIT: '1' }) },
  '--guild-recruit': { ports: [19910, 19911], directory: 'guild-recruit-contract', tool: 'guildRecruitBrowserAcceptance.cjs' },
  '--guild-fete-members': { ports: [19920, 19921], directory: 'guild-fete-members', tool: 'guildFeteMembersBrowserAcceptance.cjs' },
  '--guild-active-period': { ports: [19930, 19931], directory: 'guild-active-period', tool: 'guildActivePeriodBrowserAcceptance.cjs' },
  '--rune-handbook': { ports: [19940, 19941], directory: 'rune-handbook-contract', tool: 'runeHandbookContractBrowserAcceptance.cjs' },
  '--guild-settings-read': { ports: [19950, 19951], directory: 'guild-authoritative-settings', tool: 'guildJoinSettingsBrowserAcceptance.cjs', env: () => ({ GUILD_AUTHORITY_AUDIT: '1' }) },
  '--rune-query': { ports: [19960, 19961], directory: 'rune-query-boundaries', tool: 'runeQueryBrowserAcceptance.cjs' },
  '--activity-common': { ports: [19970, 19971], directory: 'activity-common-boundaries', tool: 'activityBoundaryBrowserAcceptance.cjs' },
  '--jade-candidates': { ports: [19980, 19981], directory: 'jade-candidates', tool: 'jadeCandidatesBrowserAcceptance.cjs' },
  '--snapup-sku': { ports: [20150,20151], directory: 'snapup-sku-identity', tool: 'snapupSkuBrowserAcceptance.cjs', env: stamp => ({ OPEN_TIME: String(Math.floor(stamp / 1000) - 149 * 86400) }) },
  '--welfare-rejection': { ports: [20160,20161], directory: 'welfare-rejection', tool: 'welfareRejectionBrowserAcceptance.cjs' },
  '--welfare-durable': { ports: [20160,20161], directory: 'welfare-durable', tool: 'welfareRejectionBrowserAcceptance.cjs', env: () => ({WELFARE_BAD_STATE: '1'}) },
  '--welfare-query': { ports: [20160,20161], directory: 'welfare-query', tool: 'welfareRejectionBrowserAcceptance.cjs', env: () => ({WELFARE_BAD_STATE: '1',WELFARE_QUERY_AUDIT:'1'}) },
  '--welfare-dependency': { ports: [20160,20161], directory: 'welfare-dependency', tool: 'welfareRejectionBrowserAcceptance.cjs', env: () => ({WELFARE_BAD_STATE:'1',WELFARE_QUERY_AUDIT:'1',WELFARE_DEPENDENCY_AUDIT:'1'}) },
  '--recharge-state': { ports: [20160,20161], directory: 'recharge-state', tool: 'welfareRejectionBrowserAcceptance.cjs', env: () => ({WELFARE_BAD_STATE:'1',WELFARE_QUERY_AUDIT:'1',WELFARE_DEPENDENCY_AUDIT:'1',RECHARGE_STATE_AUDIT:'1'}) },
  '--privilege': { ports: [20160,20161], directory: 'privilege-settlement', tool: 'welfareRejectionBrowserAcceptance.cjs', env: () => ({PRIVILEGE_AUDIT:'1',RECHARGE_STATE_AUDIT:'1',WELFARE_QUERY_AUDIT:'1'}) },
  '--vip-durable': { ports: [29730,29731], directory: 'vip-info-isolation', tool: 'vipInfoBrowserAcceptance.cjs', env: () => ({VIP_DURABLE_AUDIT:'1'}) },
  '--online-gift-boundaries': { ports: [20190,20191], directory: 'online-gift-boundaries', tool: 'onlineGiftBoundaryBrowserAcceptance.cjs' },
  '--gift-selection-state': { ports: [20200,20201], directory: 'gift-selection', tool: 'giftSelectionBrowserAcceptance.cjs' },
  '--online-gift-background': { ports: [20210,20211], directory: 'online-gift-background', tool: 'onlineGiftBackgroundBrowserAcceptance.cjs' },
  '--luoyang-unavailable': { ports: [20220,20221], directory: 'luoyang-unavailable', tool: 'luoyangUnavailableBrowserAcceptance.cjs' },
  '--charge-availability': { ports: [20230,20231], directory: 'charge-availability', tool: 'luoyangUnavailableBrowserAcceptance.cjs', env: () => ({CHARGE_AVAILABILITY_AUDIT:'1'}) },
  '--gold-products': { ports: [20240,20241], directory: 'gold-products', tool: 'goldProductsBrowserAcceptance.cjs' },
  '--limited-gifts': { ports: [20250,20251], directory: 'limited-gifts', tool: 'limitedGiftsBrowserAcceptance.cjs' },
  '--luoyang-gifts': { ports: [20260,20261], directory: 'luoyang-gifts', tool: 'luoyangGiftsBrowserAcceptance.cjs' },
  '--maze-order': { ports: [20270,20271], directory: 'maze-order', tool: 'mazeOrderBrowserAcceptance.cjs' },
  '--siege-order': { ports: [20280,20281], directory: 'siege-order', tool: 'siegeOrderBrowserAcceptance.cjs' },
  '--siege-tasks': { ports: [20290,20291], directory: 'siege-task-sources', tool: 'siegeTaskSourcesBrowserAcceptance.cjs' },
  '--jingzhou-chamber': { ports: [20300,20301], directory: 'jingzhou-chamber', tool: 'jingzhouChamberBrowserAcceptance.cjs' },
  '--limited-markets': { ports: [20310,20311], directory: 'limited-markets', tool: 'limitedMarketsBrowserAcceptance.cjs' },
  '--limited-offer-gifts': { ports: [20320,20321], directory: 'limited-offer-gifts', tool: 'limitedOfferGiftsBrowserAcceptance.cjs' },
  '--artifact-offers': { ports: [20330,20331], directory: 'artifact-offers', tool: 'artifactOffersBrowserAcceptance.cjs' },
  '--fashion-jade-offers': { ports: [20340,20341], directory: 'fashion-jade-offers', tool: 'fashionJadeOffersBrowserAcceptance.cjs' },
  '--seven-login-state': { ports: [20180,20181], directory: 'seven-login-state', tool: 'sevenLoginBrowserAcceptance.cjs' },
  '--travel-state': { ports: [20140,20141], directory: 'travel-state-boundaries', tool: 'travelStateBoundaryBrowserAcceptance.cjs' },
  '--jinnang-scheme-boundaries': { ports: [20130,20131], directory: 'jinnang-scheme-boundaries', tool: 'jinnangSchemeBoundaryBrowserAcceptance.cjs' },
  '--jinnang-boundaries': { ports: [20120,20121], directory: 'jinnang-boundaries', tool: 'jinnangBoundaryBrowserAcceptance.cjs' },
  '--seal-atomic': { ports: [20110,20111], directory: 'seal-atomic', tool: 'sealAtomicBrowserAcceptance.cjs' },
  '--jade-cultivation': { ports: [20100, 20101], directory: 'jade-cultivation-atomic', tool: 'jadeCultivationBrowserAcceptance.cjs' },
  '--jade-equipment': { ports: [19990, 19991], directory: 'jade-equipment-atomic', tool: 'jadeEquipmentBrowserAcceptance.cjs' },
};

function chooseAcceptanceSuite(args, stamp) {
  assert.ok(args.every(arg => arg !== '' && Object.hasOwn(suites, arg)), `Choose ${Object.keys(suites).filter(Boolean).join(', ')}`);
  const selected = [...new Set(args)];
  assert.ok(selected.length <= 1, 'Choose one acceptance suite');
  const suite = suites[selected[0] ?? ''];
  return { ports: [...suite.ports], browserTool: 'tools/' + suite.tool, directory: suite.directory,
    coldArg: suite.coldArg ?? '--cold', env: suite.env?.(stamp) ?? {} };
}

module.exports = { chooseAcceptanceSuite };
