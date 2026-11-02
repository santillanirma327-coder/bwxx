/**
 * 活动系统总入口（MIGRATE-3.3）。
 *
 * 把四个子模块当作一个 `GameModule` 暴露（保持 `createModules()` 顺序表干净）：
 *   - `ActivityCommonModule` 通用活动（19002/19011/19012/19101/19103/31501/31502/19329/19331/20305）
 *   - `ActivityDrawModule`   抽奖三件套（点将台 30607~30610 / 决胜马庄 30611~30613 / 魔将招募 19305~19310）
 *   - `MazeModule`           秘境探索（20201~20220 + 秘境战令 20230/20232）
 *   - `ElrModule`            幻境探索（20601~20615）+ 副本辅助查询（11008/11015/11022）
 *
 * 协议号清单与 Python 对照见《活动系统协议清单.md》。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../../types.ts';
import { ActivityCommonModule } from './common.ts';
import { ActivityDrawModule } from './draw.ts';
import { MazeModule } from './secret.ts';
import { ElrModule } from './kingdom.ts';
import { QuickActivityModule } from './quick.ts';
import { ArtifactPavilionModule } from './artifactPavilion.ts';
import { LimitedRecruitModule } from './limitedRecruit.ts';
import { EastHanTreasureModule } from './eastHanTreasure.ts';
import { NewHeroRecruitModule } from './newHeroRecruit.ts';
import { HeroChooseRecruitModule } from './heroChooseRecruit.ts';
import { ArtifactChooseModule } from './artifactChoose.ts';

export class ActivityModule implements GameModule {
  readonly name = 'activity';
  private subs: GameModule[];

  constructor() {
    this.subs = [new ActivityCommonModule(), new ActivityDrawModule(), new MazeModule(), new ElrModule(), new QuickActivityModule(), new ArtifactPavilionModule(), new LimitedRecruitModule(), new EastHanTreasureModule(), new NewHeroRecruitModule(), new HeroChooseRecruitModule(), new ArtifactChooseModule()];
  }

  onEnter(ctx: GameContext): void {
    this.subs.find(m => m.name === 'maze')?.onEnter?.(ctx);
  }

  register(reg: ModuleRegistrar): void {
    for (const m of this.subs) m.register(reg);
  }
}

export { ActivityCommonModule, ActivityDrawModule, MazeModule, ElrModule };
export { getActivitySave, type ActivitySave, ACC_CONSUME, WEEKEND_GIFTS, ACT_OPEN_SECONDS } from './common.ts';
export { getMaze, type MazeSave } from './secret.ts';
export { getElr, type ElrSave } from './kingdom.ts';
