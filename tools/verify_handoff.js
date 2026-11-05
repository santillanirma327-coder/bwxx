#!/usr/bin/env node
// Check current entry documents and required source assets, never historical counts.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const docs = ['README.md', 'server/README.md', 'docs/开发与验证.md', 'docs/继续开发提示词.md',
  'docs/仓库整理与交付.md', 'docs/reverse/00-INDEX.md',
  'docs/architecture/server-authoritative.md', 'docs/architecture/gateway-resource-boundaries.md',
  'docs/architecture/mixed-capacity-validation.md', 'docs/architecture/fight-capacity-projection.md', 'docs/architecture/rank-snapshot-work.md', 'docs/architecture/preview-write-boundaries.md', 'docs/architecture/empty-attribute-projections.md', 'docs/architecture/rank-module-batch.md', 'docs/architecture/preview-row-copy.md', 'docs/architecture/sustained-capacity-validation.md', 'docs/architecture/cultivated-capacity-validation.md', 'docs/architecture/dungeon-preview-copy.md', 'docs/architecture/hero-preview-copy.md', 'docs/architecture/dragon-projection-reuse.md'];
const required = ['server/src/main.ts', 'server/src/start.mjs', 'server/config.json', 'server/package.json',
  'server/tools/performanceBench.mjs', 'server/tools/runOptimizationAcceptance.cjs',
  'server/tools/mixedCapacityBench.mjs', 'server/tools/capacityClient.mjs', 'server/tools/capacityFixture.mjs', 'server/tools/capacityLoginGroup.mjs',
  'server/data/config', 'server/data/local-gameplay', 'server/data/placeholders',
  'server/data/protocol/recv.json', 'server/data/protocol/send.json',
  'server/data/acceptance-client/js/main.min_e2686cb9.js',
  'server/data/acceptance-client/resource/config/d1d02e59.json',
  'client/index.html', 'client/manifest.json', 'resources-merged/assets',
  'resources-merged/config', 'reference/third-party/main.beautified.js',
  'reference/third-party/8827wan_main.beautified.js', 'reference/third-party/protocol_8827wan.json',
  'docs/项目评估与实施计划.md', 'docs/文档清理清单.csv',
  'docs/architecture/server-authoritative.md', 'docs/architecture/gateway-resource-boundaries.md',
  'docs/reverse/http-static-performance.md'];
docs.push('docs/architecture/optimization-handoff-20261029.md');
docs.push('docs/architecture/rank-score-projection.md');
docs.push('docs/architecture/optimization-completion-20261029.md');
required.push('server/src/game/services/rankSnapshots.ts', 'server/src/game/services/rankQueryBatch.ts');
docs.push('docs/architecture/idle-login-access-20261029.md');
required.push('server/src/game/services/heroRosterProjection.ts', 'server/src/game/services/accessPolicy.ts',
  'server/tools/accountTicket.ts', 'server/tools/idleBrowserAcceptance.cjs', 'server/tools/accessBrowserAcceptance.cjs',
  'tools/patch_user_activity_client.js', 'tools/patch_login_ticket_client.js');
docs.push('docs/architecture/module-responsibilities-20261029.md', 'docs/architecture/continuous-development-20261029.md');
required.push('server/tools/moduleBrowserAcceptance.cjs',
  ...['artifactState', 'battleUnitConfig', 'battleUnits', 'dungeonRules', 'guildState', 'heroProjection',
    'heroState', 'rechargeState', 'runeRules', 'siegeState', 'welfareState'].map(name => `server/src/game/services/${name}.ts`));
docs.push('docs/architecture/collaborator-fixes-audit-20261029.md');
required.push('server/tools/legacyFixesBrowserAcceptance.cjs');
docs.push('docs/architecture/cycles-and-rewards-audit-20261029.md', 'docs/reverse/arena-season-premerge-audit.md');
required.push('server/tools/cycleRewardsBrowserAcceptance.cjs', 'server/src/game/services/vip.ts');
docs.push('docs/architecture/arena-week-migration-20261029.md');
required.push('server/tools/arenaWeekBrowserAcceptance.cjs', 'server/src/game/services/arenaPeriod.ts');
docs.push('docs/architecture/arena-authoritative-opponents-20261029.md');
docs.push('docs/architecture/tax-state-validation-20261029.md');
required.push('server/tools/taxStateBrowserAcceptance.cjs');
docs.push('docs/architecture/acceptance-suite-config-20261029.md');
required.push('server/tools/acceptanceSuites.cjs');
docs.push('docs/reverse/activity-candidates-transaction-audit-20261029.md');
docs.push('docs/architecture/arena-season-settlement-20261029.md');
required.push('server/src/game/services/arenaSeason.ts', 'server/tools/arenaSeasonBrowserAcceptance.cjs');
docs.push('docs/architecture/guild-active-contract-20261030.md');
required.push('tools/patch_guild_active_client.js');
docs.push('docs/architecture/guild-admin-atomic-20261030.md');
required.push('server/tools/guildAdminBrowserAcceptance.cjs');
docs.push('docs/architecture/guild-member-protocol-20261030.md', 'docs/reverse/guild-member-protocol-audit-20261030.md');
required.push('server/tools/guildMemberBrowserAcceptance.cjs', 'tools/patch_guild_member_client.js');
docs.push('docs/architecture/guild-membership-atomic-20261030.md');
required.push('server/tools/guildMembershipBrowserAcceptance.cjs');
docs.push('docs/architecture/guild-create-atomic-20261030.md');
required.push('server/tools/guildCreateBrowserAcceptance.cjs');
docs.push('docs/architecture/guild-join-settings-20261030.md');
required.push('server/tools/guildJoinSettingsBrowserAcceptance.cjs', 'tools/patch_guild_join_client.js');
docs.push('docs/architecture/collaborator-protocol-projection-20261030.md');
required.push('server/tools/protocolProjectionBrowserAcceptance.cjs');
docs.push('docs/architecture/arena-legacy-season-20261030.md');
docs.push('docs/architecture/guild-recruit-contract-20261030.md');
required.push('server/src/game/services/guildRecruitState.ts', 'server/tools/guildRecruitBrowserAcceptance.cjs', 'tools/patch_guild_recruit_client.js');
docs.push('docs/architecture/guild-fete-members-20261030.md');
required.push('server/src/game/services/guildFeteState.ts', 'server/tools/guildFeteMembersBrowserAcceptance.cjs');
docs.push('docs/architecture/guild-active-period-20261031.md');
required.push('server/src/game/services/guildActivityState.ts', 'server/tools/guildActivePeriodBrowserAcceptance.cjs');
docs.push('docs/architecture/rune-handbook-review-20261031.md');
required.push('server/tools/runeFcTest.ts', 'server/tools/runeHandbookContractBrowserAcceptance.cjs', 'server/tests/runeHandbookFc.test.ts');
docs.push('docs/architecture/guild-authoritative-read-20261031.md');
required.push('server/tools/guildLookupBench.mjs', 'server/tests/guildAuthoritativeRead.test.ts');
docs.push('docs/architecture/rune-query-boundaries-20261031.md');
required.push('server/tools/runeQueryBrowserAcceptance.cjs', 'server/tests/runeReadBoundaries.test.ts');
docs.push('docs/architecture/activity-common-boundaries-20261101.md');
required.push('server/src/game/services/activityCommonState.ts', 'server/tests/activityCommonReadBoundaries.test.ts',
  'server/tests/siegeGmClock.test.ts', 'server/tools/activityBoundaryBrowserAcceptance.cjs');
docs.push('docs/architecture/jade-candidates-20261101.md');
required.push('server/tests/jadeSamePosList.test.ts', 'server/tools/jadeCandidatesBrowserAcceptance.cjs');
docs.push('docs/architecture/jade-equipment-atomic-20261101.md');
required.push('server/src/game/services/jadeEquipment.ts', 'server/tests/jadeEquipmentAtomic.test.ts',
  'server/tools/jadeEquipmentBrowserAcceptance.cjs');
docs.push('docs/architecture/jade-cultivation-atomic-20261101.md');
required.push('server/src/game/services/jadeCultivation.ts', 'server/src/game/services/jadeRules.ts',
  'server/tests/jadeCultivationAtomic.test.ts', 'server/tests/playerMutationNotifications.test.ts',
  'server/tools/jadeCultivationBrowserAcceptance.cjs');
docs.push('docs/reverse/cross-candidates-audit-20261101.md');
required.push('server/tools/auditCrossCandidates.cjs');
docs.push('docs/architecture/seal-atomic-20261101.md');
required.push('server/src/game/services/sealMutation.ts', 'server/tests/sealAtomic.test.ts',
  'server/tools/sealAtomicBrowserAcceptance.cjs');
docs.push('docs/architecture/jinnang-boundaries-20261101.md');
required.push('server/src/game/services/jinnangState.ts', 'server/tests/jinnangReadBoundaries.test.ts',
  'server/tools/jinnangBoundaryBrowserAcceptance.cjs');
docs.push('docs/architecture/jinnang-scheme-boundaries-20261102.md');
required.push('server/src/game/services/equipmentIds.ts', 'server/src/game/services/jinnangSchemeState.ts',
  'server/tests/jinnangSchemeBoundaries.test.ts', 'server/tools/jinnangSchemeBoundaryBrowserAcceptance.cjs');
docs.push('docs/reverse/shudao-candidate-audit-20261102.md');
required.push('server/tools/auditShuDaoCandidate.cjs');
docs.push('docs/architecture/travel-state-boundaries-20261102.md');
required.push('server/src/game/services/travelState.ts', 'server/tests/travelStateBoundaries.test.ts',
  'server/tools/travelStateBoundaryBrowserAcceptance.cjs');
docs.push('docs/reverse/deseno-candidate-audit-20261102.md');
required.push('server/tools/auditDesenoCandidate.cjs');
docs.push('docs/architecture/consumable-durable-state-20261103.md');
required.push('server/tests/consumableDurableState.test.ts', 'server/tools/consumableDurableStateBrowserAcceptance.cjs');
docs.push('docs/architecture/mail-reward-bounds-20261103.md');
required.push('server/tests/mailRewardBounds.test.ts', 'server/tools/mailRewardBoundsBrowserAcceptance.cjs');
const failures = [];

docs.push('docs/architecture/shop-qualification-20261105.md');
required.push('server/tests/shopEconomy.test.ts', 'server/tools/shopQualificationBrowserAcceptance.cjs', 'tools/patch_shop_qualification_client.js');
docs.push('docs/architecture/mingzhao-score-authority-20261105.md');
required.push('server/src/game/services/mingzhaoScoreStateValidation.ts', 'server/tests/mingzhaoScoreAuthority.test.ts');

docs.push('docs/architecture/mingzhao-quota-authority-20261105.md');
required.push('server/src/game/services/mingzhaoQuotaStateValidation.ts', 'server/tests/mingzhaoQuotaAuthority.test.ts', 'server/tools/mingzhaoQuotaBrowserAcceptance.cjs');

docs.push('docs/architecture/mingzhao-order-authority-20261105.md');
required.push('server/src/game/services/mingzhaoOrderStateValidation.ts', 'server/tests/mingzhaoOrderAuthority.test.ts', 'server/tools/mingzhaoOrderAuthorityBrowserAcceptance.cjs');

docs.push('docs/architecture/mingzhao-progress-authority-20261105.md');
required.push('server/src/game/services/mingzhaoProgressStateValidation.ts', 'server/tests/mingzhaoProgressAuthority.test.ts', 'server/tools/mingzhaoProgressBrowserAcceptance.cjs');
docs.push('docs/architecture/mingzhao-team-authority-20261105.md');
required.push('server/src/game/services/mingzhaoTeamStateValidation.ts', 'server/tests/mingzhaoTeamAuthority.test.ts', 'server/tools/mingzhaoTeamBrowserAcceptance.cjs');
docs.push('docs/architecture/mingzhao-replay-authority-20261105.md');
required.push('server/src/game/services/mingzhaoReplayStateValidation.ts', 'server/tests/mingzhaoReplayAuthority.test.ts', 'server/tools/mingzhaoReplayBrowserAcceptance.cjs');
docs.push('docs/architecture/hard-tower-world-clock-20261106.md');
required.push('server/tests/hardTowerWorldClock.test.ts', 'server/tools/hardTowerWorldClockBrowserAcceptance.cjs');
docs.push('docs/architecture/hard-tower-purchase-ui-20261106.md');
docs.push('docs/architecture/hard-tower-quota-authority-20261106.md');
docs.push('docs/architecture/hard-tower-progress-authority-20261106.md');
docs.push('docs/architecture/normal-tower-reward-bounds-20261106.md');
required.push('server/tests/normalTowerStageScope.test.ts');

docs.push('docs/architecture/normal-tower-stage-scope-20261106.md');
required.push('server/tests/normalTowerStageScope.test.ts', 'server/tests/rgmanFailureClient.test.ts', 'server/tools/normalTowerStageScopeBrowserAcceptance.cjs');
docs.push('docs/architecture/legacy-login-charge-source-20261106.md');
required.push('server/tests/legacyChargeHistory.test.ts');

docs.push('docs/architecture/hard-tower-reward-bounds-20261106.md');
required.push('server/tests/hardTowerRewardBounds.test.ts', 'server/tools/hardTowerRewardBoundsBrowserAcceptance.cjs');

docs.push('docs/architecture/hard-tower-reward-config-20261106.md');
required.push('server/src/game/services/hardTowerRewards.ts', 'server/tests/hardTowerRewardConfig.test.ts');

docs.push('docs/architecture/hard-tower-replay-authority-20261106.md');
required.push('server/src/game/services/hardTowerReplayStateValidation.ts', 'server/tests/hardTowerReplayAuthority.test.ts', 'server/tools/hardTowerReplayBrowserAcceptance.cjs');

docs.push('docs/architecture/hard-tower-team-authority-20261106.md');
required.push('server/src/game/services/hardTowerTeamStateValidation.ts', 'server/tests/hardTowerTeamAuthority.test.ts', 'server/tools/hardTowerTeamBrowserAcceptance.cjs');
required.push('server/src/game/services/hardTowerProgressStateValidation.ts', 'server/tests/hardTowerProgressAuthority.test.ts', 'server/tools/hardTowerProgressBrowserAcceptance.cjs');
required.push('server/src/game/services/hardTowerQuotaStateValidation.ts', 'server/tests/hardTowerQuotaAuthority.test.ts', 'server/tools/hardTowerQuotaBrowserAcceptance.cjs');
required.push('server/tests/hardTowerPurchaseClient.test.ts', 'server/tests/runningManClientEvents.test.ts', 'server/tools/hardTowerPurchaseBrowserAcceptance.cjs');
docs.push('docs/architecture/daily-reward-bounds-20261103.md');
required.push('server/tests/dailyRewardBounds.test.ts', 'server/tools/dailyRewardBoundsBrowserAcceptance.cjs');
docs.push('docs/architecture/daily-durable-state-20261103.md');
required.push('server/src/game/services/dailyTaskValidation.ts', 'server/tests/dailyDurableState.test.ts', 'server/tools/dailyDurableStateBrowserAcceptance.cjs');
docs.push('docs/architecture/daily-query-isolation-20261104.md');
required.push('server/tests/dailyQueryIsolation.test.ts');
docs.push('docs/architecture/achieve-reward-bounds-20261104.md');
required.push('server/tests/achieveRewardBounds.test.ts', 'server/tools/achieveRewardBoundsBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-durable-state-20261104.md');
required.push('server/src/game/services/achieveValidation.ts', 'server/tests/achieveDurableState.test.ts', 'server/tools/achieveDurableStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-query-isolation-20261104.md');
required.push('server/tests/achieveQueryIsolation.test.ts');
docs.push('docs/architecture/achieve-source-state-20261104.md');
required.push('server/src/game/services/achievementProgressValidation.ts', 'server/tests/achieveSourceState.test.ts', 'server/tools/achieveSourceStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-dungeon-state-20261104.md');
required.push('server/src/game/services/dungeonProgressValidation.ts', 'server/tests/achieveDungeonState.test.ts', 'server/tools/achieveDungeonStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-adventure-state-20261104.md');
required.push('server/src/game/services/adventureProgressValidation.ts', 'server/tests/achieveAdventureState.test.ts', 'server/tools/achieveAdventureStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-arena-state-20261104.md');
required.push('server/src/game/services/arenaProgressValidation.ts', 'server/tests/achieveArenaState.test.ts', 'server/tools/achieveArenaStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-hero-state-20261104.md');
docs.push('docs/architecture/achieve-formation-state-20261104.md');
required.push('server/src/game/services/formationProgressValidation.ts', 'server/tests/achieveFormationState.test.ts', 'server/tools/achieveFormationStateBrowserAcceptance.cjs');
required.push('server/src/game/services/heroProgressValidation.ts', 'server/tests/achieveHeroState.test.ts', 'server/tools/achieveHeroStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-tactics-state-20261104.md');
required.push('server/src/game/services/tacticsProgressValidation.ts', 'server/tests/achieveTacticsState.test.ts', 'server/tools/achieveTacticsStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-awakening-state-20261104.md');
required.push('server/tests/achieveAwakeningState.test.ts', 'server/tools/achieveAwakeningStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-soul-state-20261104.md');
required.push('server/tests/achieveSoulState.test.ts', 'server/tools/achieveSoulStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-hero-star-state-20261104.md');
required.push('server/tests/achieveHeroStarState.test.ts', 'server/tools/achieveHeroStarStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-tactics-wear-state-20261104.md');
required.push('server/tests/achieveTacticsWearState.test.ts', 'server/tools/achieveTacticsWearStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-hero-tactics-state-20261104.md');
required.push('server/tests/achieveHeroTacticsState.test.ts', 'server/tools/achieveHeroTacticsStateBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-dice-state-20261104.md');
required.push('server/src/game/services/worldDiceProgressValidation.ts', 'server/tests/achieveDiceState.test.ts', 'server/tools/achieveDiceStateBrowserAcceptance.cjs', 'server/tools/worldDiceGameplayBrowserAcceptance.cjs');
docs.push('docs/architecture/achieve-attic-state-20261104.md');
required.push('server/tests/achieveAtticState.test.ts', 'server/tools/achieveAtticStateBrowserAcceptance.cjs');
required.push('docs/architecture/achieve-friend-state-20261104.md', 'server/tests/achieveFriendState.test.ts', 'server/tools/achieveFriendStateBrowserAcceptance.cjs', 'server/tools/friendGameplayBrowserAcceptance.cjs');
required.push('docs/architecture/achieve-hero-weapon-state-20261104.md', 'server/tests/achieveHeroWeaponState.test.ts', 'server/tools/achieveHeroWeaponStateBrowserAcceptance.cjs', 'server/tools/weaponTeamGameplayBrowserAcceptance.cjs');
required.push('docs/architecture/achieve-weapon-level-state-20261104.md', 'server/tests/achieveWeaponLevelState.test.ts', 'server/tools/achieveWeaponLevelStateBrowserAcceptance.cjs', 'server/src/game/services/weaponProgressValidation.ts');
required.push('docs/architecture/achieve-hero-identity-state-20261104.md', 'server/tests/achieveHeroIdentityState.test.ts', 'server/tools/achieveHeroIdentityStateBrowserAcceptance.cjs');
docs.push('docs/architecture/hero-capacity-state-20261104.md');
required.push('server/src/game/services/heroCapacityState.ts', 'server/tests/heroCapacityState.test.ts', 'server/tools/heroCapacityStateBrowserAcceptance.cjs');
docs.push('docs/architecture/elr-gate-authority-20261105.md');
required.push('server/src/game/services/elrGateStateValidation.ts', 'server/tests/elrGateAuthority.test.ts', 'server/tools/elrGateAuthorityBrowserAcceptance.cjs');
docs.push('docs/architecture/elr-resources-authority-20261105.md');
required.push('server/src/game/services/elrResourceStateValidation.ts', 'server/tests/elrResourcesAuthority.test.ts', 'server/tools/elrResourcesAuthorityBrowserAcceptance.cjs');
docs.push('docs/architecture/elr-grid-authority-20261105.md');
required.push('server/src/game/services/elrGridStateValidation.ts', 'server/tests/elrGridAuthority.test.ts', 'server/tools/elrGridAuthorityBrowserAcceptance.cjs');
let checked = 0;
docs.push('docs/architecture/artifact-choose-state-20261104.md');
docs.push('docs/architecture/artifact-pavilion-state-20261104.md');
docs.push('docs/architecture/east-han-state-20261105.md');
required.push('server/src/game/services/eastHanStateValidation.ts', 'server/tests/eastHanState.test.ts', 'server/tools/eastHanStateBrowserAcceptance.cjs');
required.push('server/src/game/services/artifactPavilionStateValidation.ts', 'server/tests/artifactPavilionState.test.ts', 'server/tools/artifactPavilionStateBrowserAcceptance.cjs');
required.push('server/src/game/services/artifactChooseStateValidation.ts', 'server/tests/artifactChooseState.test.ts', 'server/tools/artifactChooseStateBrowserAcceptance.cjs');
docs.push('docs/architecture/new-hero-state-20261104.md');
required.push('server/src/game/services/newHeroRecruitStateValidation.ts', 'server/tests/newHeroState.test.ts', 'server/tools/newHeroStateBrowserAcceptance.cjs');
docs.push('docs/architecture/hero-choose-state-20261104.md');
required.push('server/src/game/services/heroChooseStateValidation.ts', 'server/tests/heroChooseState.test.ts', 'server/tools/heroChooseStateBrowserAcceptance.cjs');
for (const file of [...docs, ...required]) {
  checked++;
  if (!fs.existsSync(path.join(root, file))) failures.push(`Missing: ${file}`);
}
for (const file of docs) {
  const absolute = path.join(root, file);
  if (!fs.existsSync(absolute)) continue;
  const text = fs.readFileSync(absolute, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const link = match[1].replace(/^<|>$/g, '').split('#')[0];
    if (!link || /^[a-z][a-z\d+.-]*:/i.test(link) || link.startsWith('//')) continue;
    checked++;
    if (!fs.existsSync(path.resolve(path.dirname(absolute), decodeURIComponent(link)))) {
      failures.push(`Broken link: ${file} -> ${link}`);
    }
  }
}
const manifestPath = path.join(root, 'client/manifest.json');
if (fs.existsSync(manifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const file of [...manifest.initial, ...manifest.game]) {
    checked++;
    if (!fs.existsSync(path.join(root, 'client', file))) failures.push(`Manifest asset missing: ${file}`);
  }
}
for (const file of ['send.json', 'recv.json']) {
  const source = JSON.parse(fs.readFileSync(path.join(root, 'protocol', file), 'utf8'));
  const runtime = JSON.parse(fs.readFileSync(path.join(root, 'server/data/protocol', file), 'utf8'));
  checked++;
  if (JSON.stringify(source) !== JSON.stringify(runtime)) failures.push(`Protocol source/runtime mismatch: ${file}`);
}
failures.forEach(message => console.error(message));
console.log(`Repository documentation/assets: ${checked} checked, ${failures.length} failed.`);
process.exitCode = failures.length ? 1 : 0;
