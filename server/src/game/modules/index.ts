/** 业务模块清单 */
import type { GameModule } from '../types.ts';
import { LoginModule } from './login.ts';
import { RoleModule } from './role.ts';
import { LimitedGiftsModule } from './limitedGifts.ts';
import { LuoyangGiftsModule } from './luoyangGifts.ts';
import { LimitedMarketsModule } from './limitedMarkets.ts';
import { LimitedOfferGiftsModule } from './limitedOfferGifts.ts';
import { ArtifactOffersModule } from './artifactOffers.ts';
import { FashionJadeOffersModule } from './fashionJadeOffers.ts';
import { ShuTreasureGiftModule } from './shuTreasureGift.ts';
import { JingzhouChamberModule } from './jingzhouChamber.ts';
/** ★ 新手/功能引导（`11201`/`11202`） */
import { GuideModule } from './guide.ts';
/** ★ 将军府（招贤纳士 / 武将置换 `303xx`） */
import { GeneralModule } from './general.ts';
import { BagModule } from './bag.ts';
import { HeroModule } from './hero.ts';
/**
 * ★ 武将身上的三类「装备型子系统」（2026-10-05 新增）：
 *   `seal.ts` 命格（20040~20044）、`jade.ts` 玉石（20050~20054 / 20070~20074）、
 *   `jinnang.ts` 锦囊（20030~20038）。
 *   协议号与字段语义全部来自客户端反查，见 `docs/re/{seal,jade,jinnang}-protocols.md`。
 */
import { SealModule } from './seal.ts';
import { JadeModule } from './jade.ts';
import { JinnangModule } from './jinnang.ts';
import { JinnangSchemesModule } from './jinnangSchemes.ts';
import { PlayerInspectionModule } from './playerInspection.ts';
import { PlayerDuelModule } from './playerDuel.ts';
import { HeroShareModule } from './heroShare.ts';
import { EquipmentShareModule } from './equipmentShare.ts';
/**
 * ★ 神兵（`weapon_list`，20020~20023）—— 2026-10-05 补。
 *   原来只做了「神兵属性进战力」，玩家**没有任何入口**穿/强化；
 *   而且 `S20015` 被误当成"神兵强化"（实为**武将觉醒**，见 `hero.ts: onWake`）。
 */
import { WeaponModule } from './weapon.ts';
/**
 * ★ 战马（`horse_list`，20055~20065）—— 2026-10-05 补：穿戴/脱下/互换/列表/图鉴 + **属性进战力**
 *   （`fighting.ts: horseAttrOf`，之前战马连读都没读）。升级/升星等仍标"暂未开放"。
 */
import { HorseModule } from './horse.ts';
/**
 * ★ 助战（`14020~14023`）—— 2026-10-05 补：守卫荆州/单骑救主/远征的「助战列表 + 选择」。
 *   客户端走的是 `snMsg(14020, …)`，所以之前用 `NProtoNum.S14020` 反查**查不到**，
 *   一直被当成"客户端没用到"。现使用同区真实好友派遣，试练塔保存独立支援快照。
 */
import { HelpModule } from './help.ts';
/**
 * ★ 时装 / 皮肤（武将外观，`20045/20046` + 主动推 `20047`）—— 2026-10-05 补。
 *   激活方式 = **使用时装道具**（`hero_skin_data#skin[].item_id`，道具 group 24）；
 *   属性加成取 `item_data[item_id].attr`（见 `services/fighting.ts: skinAttrOf`）。
 */
import { SkinModule } from './skin.ts';
/**
 * ★★ 英魂（`20090` 激活 / `20091` 升级）—— 2026-10-05 补。
 *   ⚠️ 缺口清单里这两条被标成"魂石"，**实为英魂**（`hero_brave_soul_data`）：
 *   激活吃低阶游魂 `1000600`，升级吃 `soul_str[{career*1000+lev}].loss`，
 *   属性/`power` 由 `fighting.ts: soulAttrOf` 进 fc。
 *   在这之前 `R20000.brave_soul_status/brave_soul_lev` **恒发 0** ⇒ 客户端永远显示"未激活"。
 */
import { BraveSoulModule } from './braveSoul.ts';
import { FormationModule } from './formation.ts';
import { SwordModule } from './sword.ts';
import { DragonArenaModule } from './dragonArena.ts';
import { BattleRecordsModule } from './battleRecords.ts';
import {VideoGalleryModule} from './videoGallery.ts';
import { RecruitModule } from './recruit.ts';
import { DungeonModule } from './dungeon.ts';
/** ★ 过关斩将/跑男（`11301~11313`）—— 原来一条都没注册，面板只有空塔没层节点 */
import { RgmanModule } from './rgman.ts';
import { TravelModule } from './travel.ts';
import { WorldDiceModule } from './worldDice.ts';
import { JadeMineModule } from './jadeMine.ts';
import { OlGiftModule } from './olgift.ts';
import { HangupModule } from './hangup.ts';
import { ShopModule } from './shop.ts';
import { MailModule } from './mail.ts';
import { ChatModule } from './chat.ts';
import { FriendModule } from './friend.ts';
import { GmModule } from './gm.ts';
import { AchieveModule } from './achieve.ts';
import { ArenaModule } from './arena.ts';
import { DailyTaskModule } from './dailyTask.ts';
import { LookModule } from './look.ts';
import { TitleModule } from './title.ts';
import { RankModule } from './rank.ts';
import { SystemSettingsModule } from './systemSettings.ts';
import { TaxModule } from './tax.ts';
import { DrawStatisticsModule } from './drawStatistics.ts';
import { ArtifactModule } from './artifact.ts';
import { TacticsModule } from './tactics.ts';
import { RechargeModule } from './recharge.ts';
import { GuildModule } from './guild.ts';
import { AdventureModule } from './adventure.ts';
/** ★ 军团 BOSS（31201~31213）—— 与军团副本是**两套协议**，别再混一起 */
import { BossModule } from './boss.ts';
/** ★ 福利面板（每日签到 / 月卡 / 礼包 / 成长基金，30101~30119） */
import { WelfareModule } from './welfare.ts';
/** ★ 单骑救主（活动 1501，配置 `year_beast_data`，19201~19208）—— 原来一条都没注册，城市按钮都不出现 */
import { ActBsModule } from './actBs.ts';
/**
 * ★ 攻城略地（`31901~31928` + 霸业之证 `31881~31892` + 攻城活跃任务 `19410/19412/19413`）——
 *   Python 独有模块移植（MIGRATE-3.2），见 `siege.ts` 头部协议速查。
 */
import { SiegeModule } from './siege.ts';
/**
 * ★ 活动系统（MIGRATE-3.3）：通用活动/抽奖三件套/秘境探索/幻境探索+四国补漏，
 *   子模块在 `activity/` 目录，见 `activity/index.ts` 头注。
 */
import { ActivityModule } from './activity/index.ts';
// Audited migrations are released independently.
import { RuneModule } from './rune.ts';
import { YanshanModule } from './yanshan.ts';
/** 冥沼地道：双队真战斗、原子收益、周榜、凭证及本次战报回放，共10个请求协议。 */
import { MingzhaoModule } from './mingzhao.ts';
import { TreasureModule } from './treasure.ts';
import { SoulBookModule } from './soulBook.ts';
import { DgnModule } from './dgn.ts';
import { GuildWarModule } from './guildWar.ts';
import { SevenLoginModule } from './sevenLogin.ts';
import { JinnangCraftingModule } from './jinnangCrafting.ts';
import { HeroFragmentResolveModule } from './heroFragmentResolve.ts';
import {HeroLinkModule} from './heroLink.ts';
import { AnimalSoulModule } from './animalSoul.ts';
import { HeroAtticModule } from './heroAttic.ts';
import { HeroMethodModule } from './heroMethod.ts';
import { HorseFragmentModule } from './horseFragment.ts';
import { BagSellingModule } from './bagSelling.ts';
import { GiftSelectionModule } from './giftSelection.ts';
import { CraftingModule } from './crafting.ts';
/**
 * ★★★ 2026-10-28 **反向迁移：从 DSH 分支（我们那条线）搬过来的模块**。
 *
 * 背景：两边独立开发，协议覆盖 `我们 626 / 他 585 / 交集 507`
 * ⇒ 我们有 **119 个协议本仓库没有**（`warlords` 25 / `kfLol` 20 / 活动段 65 / `sevenGoal` 4 …）。
 * 这些是本仓库原本**完全没有**的功能，逐个搬进来 ✓
 *
 * 移植原则（与之前 DSH→本仓库那批一致）：
 *   ① 优先**零改动**搬入（本仓库的 `types/player/rewards/time` 接口与 DSH 分支一致）
 *   ② 每个模块配回归用例，跑通再提交
 *   ③ 与本仓库已有同名的模块（如 `tax`）**不覆盖**，另行合并
 */
import { HalfGiftModule } from './halfGift.ts';
import { StopgapModule } from './stopgap.ts';
import { ShuoyueModule } from './shuoyue.ts';
import { DsoSkinModule } from './activity/dsoSkin.ts';
import { DuanModule } from './duan.ts';
import { WarlordsModule } from './warlords.ts';
import { DuanOrderModule } from './duanOrder.ts';
import { DuanMirrorModule } from './duanMirror.ts';
import { SevenGoalModule } from './sevenGoal.ts';
import { NewbieActivityModule } from './newbieActivity.ts';

/**
 * 模块注册顺序 = 进场时 onEnter 的下发顺序，请保持登录/角色在前的顺序。
 *
 * 顺序依据 docs/re/boot-sequence.md 的「最小可玩闭环」:
 *   12011(角色) -> 14101(挂机) -> 17000(背包) -> 20000(武将) -> 14012(布阵) -> 14120(成长任务)
 * 其余未实现的协议由网关的默认应答兜底（config.defaultReply）。
 */
export function createModules(): GameModule[] {
  return [
    new LoginModule(),
    new RoleModule(),
    /** ★ 新手/功能引导（`11201`/`11202`）—— 原来 role.ts 里硬编码回 `id:0` 导致引导全无 */
    new GuideModule(),
    /** ★ 将军府（招贤纳士 / 武将置换 `303xx`）—— 原来一条都没注册 */
    new GeneralModule(),
    new HangupModule(),
    new BagModule(),
    new HeroModule(),
    new HeroLinkModule(),
    /** ★ 命格 / 玉石 / 锦囊 / 神兵（都在 `hero.<xxx>_list` 上，紧随武将模块注册） */
    new SealModule(),
    new JadeModule(),
    new JinnangModule(),
    new JinnangSchemesModule(),
    new PlayerInspectionModule(),
    new PlayerDuelModule(),
    new HeroShareModule(),
    new EquipmentShareModule(),
    new WeaponModule(),
    new HorseModule(),
    /** ★ 助战（`14020~14023`）：守卫荆州/单骑救主/远征共用 */
    new HelpModule(),
    /** ★ 时装 / 皮肤（`20045/20046`）：按卡穿戴，属性进 fc */
    new SkinModule(),
    /** ★ 英魂（`20090/20091`）：激活 + 升级，`soul_str.attr/power` 进 fc */
    new BraveSoulModule(),
    new AnimalSoulModule(),
    new HeroMethodModule(),
    new HeroAtticModule(),
    new FormationModule(),
    new BattleRecordsModule(),
    new VideoGalleryModule(),
    new RecruitModule(),
    new DungeonModule(),
    /** ★ 过关斩将/跑男（`11301~11313`）—— 面板要用它的普通模式进度（与 dungeon 共享） */
    new RgmanModule(),
    new TravelModule(),
    new WorldDiceModule(),
    new JadeMineModule(),
    new OlGiftModule(),
    new ShopModule(),
    new MailModule(),
    new ChatModule(),
    new FriendModule(),
    new GmModule(),
    new AchieveModule(),
    new ArenaModule(),
    new SwordModule(),
    new DragonArenaModule(),
    new DuanModule(),
    new WarlordsModule(),
    new DuanOrderModule(),
    new DuanMirrorModule(),
    new DailyTaskModule(),
    new LookModule(),
    new TitleModule(),
    new RankModule(),
    new SystemSettingsModule(),
    new TaxModule(),
    new DrawStatisticsModule(),
  new ArtifactModule(),
  new TacticsModule(),
  new RechargeModule(),
  new GuildModule(),
  new AdventureModule(),
  new BossModule(),
  new WelfareModule(),
  new LimitedGiftsModule(),
  new LuoyangGiftsModule(),
  new JingzhouChamberModule(),
  new LimitedMarketsModule(),
  new LimitedOfferGiftsModule(),
  new ArtifactOffersModule(),
  new FashionJadeOffersModule(),
  new ShuTreasureGiftModule(),
  /** ★ 单骑救主（`19201~19208`）—— 进场必须让它主动推 `R19201`，否则城市按钮不出现 */
  new ActBsModule(),
  /** ★ 攻城略地（`31901~31928`，Python 独有模块移植 MIGRATE-3.2）*/
  new SiegeModule(),
  /** ★ 活动系统（Python 独有模块移植 MIGRATE-3.3）*/
  new ActivityModule(),
  new RuneModule(),
  new YanshanModule(),
  /** 冥沼地道（S11150~11157、S20920/20922；R20921仅推送）。 */
  new MingzhaoModule(),
  new TreasureModule(),
  new SoulBookModule(),
  new DgnModule(),
  new GuildWarModule(),
  new SevenLoginModule(),
  new SevenGoalModule(),
  new NewbieActivityModule(),
  new CraftingModule(),
  new GiftSelectionModule(),
  new BagSellingModule(),
  new HorseFragmentModule(),
  new JinnangCraftingModule(),
  new HeroFragmentResolveModule(),
  /** ★ 2026-10-28 反向迁移自 DSH 分支（本仓库原本没有） */
  new HalfGiftModule(),
  new StopgapModule(),
  new ShuoyueModule(),
  new DsoSkinModule(),
  ];
}
