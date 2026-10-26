# 协议入口候选缺口（当前启用模块运行注册对照）

> 由 `node tools/proto_gap_audit.js --md` 生成（2026-10-26，代码ebde6cc）。
> 协议表 994 条 ⇒ 已注册 544 条、未注册 450 条；
> 客户端有静态引用的 671 条 ⇒ **候选缺口 219 条**。
>
> 通过createModules逐个register到真实createRegistry计数，包含数字/循环注册，不统计未启用模块；重复注册会使脚本失败。
> 静态引用不保证运行时可达或功能已开放；已注册也不等于业务完整，仍须验真实效果/收益/存档。
>
> 默认defaultReply=false，未注册协议只记诊断而不回包；仅显式开启且有回包schema时返回默认值（code/res为1，其他数值0、数组空），不代表业务成功。
> 挑优先级时需核对客户端宿主、功能门槛和实际入口。

## 10xx（10 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S10403` | ChatCtrl.Send10403@4873 |
| `S10405` | ChatCtrl.Send10406@4879 |
| `S10407` | ChatCtrl.Send10407@4886 |
| `S10409` | ChatCtrl.Send10409@4898 |
| `S10411` | ChatCtrl.send10411@4913 |
| `S10414` | ChatCtrl.send10414@4945 |
| `S10415` | ChatCtrl.send10415@5025 |
| `S10416` | ChatCtrl.send10416@5032 |
| `S10417` | ChatCtrl.send10417@5039 |
| `S10418` | ChatCtrl.send10418@5081 |

## 11xx（6 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S11130` | SettingCtrl.send11130@29691 |
| `S11131` | SettingCtrl.send11131@29718 |
| `S11143` | SurveyCtrl.send11143@32692 |
| `S11203` | CityCtrl.sd11203@5751 |
| `S11204` | CityCtrl.sd11204@5763 |
| `S11809` | FriendCtrl.send11809Msg@12391 |

## 12xx（14 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S12064` | RoleCtrl.Send12064@29000 |
| `S12076` | SettingCtrl.send12076@29754 |
| `S12091` | ChatCtrl.regNetLit@4810<br>ChatCtrl.send12091@4949 |
| `S12095` | SettingCtrl.send12095@29761 |
| `S12803` | HAtticCtrl.sd12803@24974 |
| `S12804` | HAtticCtrl.sd12804@24980 |
| `S12903` | HeroCtrl.sd12903@22905 |
| `S12904` | HeroCtrl.sd12904@22911 |
| `S12905` | HeroCtrl.sd12905@22917 |
| `S12906` | HeroCtrl.sd12906@22924 |
| `S12907` | HeroCtrl.sd12907@22930 |
| `S12908` | HeroCtrl.sd12908@22958 |
| `S12910` | HeroCtrl.sd12910@22969 |
| `S12911` | HeroCtrl.sd12911@22982 |

## 14xx（44 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S14030` | FriendCtrl.send14030Msg@12237 |
| `S14040` | VdoCtrl.send14040@35394 |
| `S14041` | VdoCtrl.send14041@35431 |
| `S14042` | VdoCtrl.send14042@35454 |
| `S14043` | VdoCtrl.send14043@35475 |
| `S14044` | VdoCtrl.send14044@35503 |
| `S14045` | VdoCtrl.send14045@35528 |
| `S14109` | HangupCtrl.sd14109@17542 |
| `S14245` | WarlordsCtrl.send14245@35827 |
| `S14247` | WarlordsCtrl.send14247@35859 |
| `S14248` | WarlordsCtrl.send14248@35865 |
| `S14253` | WarlordsCtrl.send14253@35890 |
| `S14271` | WarlordsKfCtrl.send14271@35954 |
| `S14272` | WarlordsKfCtrl.send14272@35980 |
| `S14273` | WarlordsKfCtrl.send14273@35988 |
| `S14274` | WarlordsKfCtrl.send14274@35995 |
| `S14275` | WarlordsKfCtrl.send14275@36003 |
| `S14276` | WarlordsKfCtrl.send14276@36010 |
| `S14277` | WarlordsKfCtrl.send14277@36039 |
| `S14278` | WarlordsKfCtrl.send14278@36047 |
| `S14279` | WarlordsKfCtrl.send14279@36054 |
| `S14283` | WarlordsKfCtrl.send14283@36076 |
| `S14288` | WarlordsKfCtrl.send14288@36083 |
| `S14292` | WarlordsKfCtrl.send14292@36093 |
| `S14294` | WarlordsKfCtrl.sd14294@36100 |
| `S14301` | KfLolCtrl.send14301@25763 |
| `S14302` | KfLolCtrl.send14302@25811 |
| `S14303` | KfLolCtrl.send14303@25818 |
| `S14304` | KfLolCtrl.send14304@25876 |
| `S14307` | KfLolCtrl.send14307@25910 |
| `S14308` | KfLolCtrl.send14308@25951 |
| `S14310` | ComEmbattleCtrl.send14310@6478 |
| `S14311` | ComEmbattleCtrl.send14311@6558 |
| `S14312` | KfLolCtrl.send14312@25987 |
| `S14313` | KfLolCtrl.send14313@26003 |
| `S14314` | KfLolCtrl.send14314@26009 |
| `S14315` | KfLolCtrl.send14315@26047 |
| `S14316` | KfLolCtrl.send14316@26087 |
| `S14317` | KfLolCtrl.send14317@26104 |
| `S14319` | KfLolCtrl.send14319@26129 |
| `S14327` | EmbattleCtrl.sd14327@10464 |
| `S14328` | EmbattleCtrl.sd14328@10500 |
| `S14329` | EmbattleCtrl.sd14329@10508 |
| `S14331` | EmbattleCtrl.sd14331@10494 |

## 15xx（1 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S15005` | RankCtrl.send15005@28309 |

## 17xx（9 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S17017` | BackpackCtrl.sendSellGoods@3830 |
| `S17037` | BackpackCtrl.send17037@3962 |
| `S17050` | CombCtrl.sd17050@5854 |
| `S17052` | CombCtrl.sd17052@5860 |
| `S17053` | CombCtrl.sd17053@5873 |
| `S17054` | CombCtrl.sd17054@5887 |
| `S17056` | BackpackCtrl.sd17056@4253 |
| `S17058` | HeroCtrl.sd17058@23697 |
| `S17059` | CombCtrl.sd17059@5900 |

## 18xx（2 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S18037` | GuildCtrl.send18037Msg@16041 |
| `S18048` | GuildCtrl.sd18048@15687 |

## 19xx（103 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S19021` | DesenoActivityCtrl.send19021@7906 |
| `S19023` | DesenoActivityCtrl.send19023@7916 |
| `S19024` | DesenoActivityCtrl.send19024@7923 |
| `S19025` | DesenoActivityCtrl.send19025@7930 |
| `S19026` | DesenoActivityCtrl.send19026@7937 |
| `S19028` | DesenoActivityCtrl.send19028@7947 |
| `S19030` | DesenoActivityCtrl.send19030@7957 |
| `S19031` | SwingGiftCtrl.send19031@32943 |
| `S19033` | SwingGiftCtrl.send19033@32966 |
| `S19034` | SwingGiftCtrl.send19034@32973 |
| `S19035` | SwingGiftCtrl.send19035@32980 |
| `S19040` | SwingGiftCtrl.send19040@33017 |
| `S19042` | SwingGiftCtrl.send19042@33027 |
| `S19046` | DesenoActivityCtrl.send19046@8052 |
| `S19048` | DesenoActivityCtrl.send19048@8062 |
| `S19049` | DesenoActivityCtrl.send19049@8094 |
| `S19051` | DesenoActivityCtrl.send19051@8104 |
| `S19062` | PropitiousActivityCtrl.send19062@28195 |
| `S19065` | PropitiousActivityCtrl.send19065@28211 |
| `S19066` | PropitiousActivityCtrl.send19066@28217 |
| `S19067` | PropitiousActivityCtrl.send19067@28223 |
| `S19068` | DesenoActivityCtrl.send19068@8136 |
| `S19070` | DesenoActivityCtrl.send19070@8146 |
| `S19076` | SwingGiftCtrl.send19076@33075 |
| `S19081` | SwingGiftCtrl.send19081@33110 |
| `S19082` | SwingGiftCtrl.send19082@33117 |
| `S19083` | SwingGiftCtrl.send19083@33124 |
| `S19085` | SwingGiftCtrl.send19085@33134 |
| `S19086` | SwingGiftCtrl.send19086@33141 |
| `S19087` | SwingGiftCtrl.send19087@33148 |
| `S19088` | SwingGiftCtrl.sd19088@33154 |
| `S19089` | SwingGiftCtrl.sd19089@33167 |
| `S19090` | SwingGiftCtrl.sd19090@33202 |
| `S19091` | SwingGiftCtrl.send19091@33209 |
| `S19094` | SwingGiftCtrl.send19094@33591 |
| `S19096` | DesenoActivityCtrl.sd19096@8392 |
| `S19097` | DesenoActivityCtrl.sd19097@8409 |
| `S19098` | DesenoActivityCtrl.sd19098@8414 |
| `S19121` | AcvCtrl.send19121@1612 |
| `S19122` | AcvCtrl.send19122@1624 |
| `S19126` | AcvCtrl.send19126@1749 |
| `S19127` | AcvCtrl.send19127@1756 |
| `S19128` | AcvCtrl.send19128@1763 |
| `S19129` | AcvCtrl.send19129@1770 |
| `S19130` | AcvCtrl.send19130@1777 |
| `S19131` | AcvCtrl.send19131@1784 |
| `S19145` | MidAutumnActivityCtrl.send19145@27739 |
| `S19146` | MidAutumnActivityCtrl.send19146@27746 |
| `S19150` | DesenoActivityCtrl.send19150@8418 |
| `S19151` | DesenoActivityCtrl.send19151@8425 |
| `S19152` | DesenoActivityCtrl.send19152@8432 |
| `S19155` | MidAutumnActivityCtrl.send19155@27753 |
| `S19156` | MidAutumnActivityCtrl.send19156@27760 |
| `S19158` | GzlCtrl.sd19158@14993 |
| `S19160` | GzlCtrl.sd19160@14996 |
| `S19170` | SwingGiftCtrl.send19170@33219 |
| `S19171` | SwingGiftCtrl.send19171@33226 |
| `S19172` | SwingGiftCtrl.send19172@33232 |
| `S19176` | PropitiousActivityCtrl.send19176@28234 |
| `S19177` | PropitiousActivityCtrl.send19177@28240 |
| `S19180` | SevenLoginCtrl.re19180@29895 |
| `S19181` | SevenLoginCtrl.re19181@29925 |
| `S19221` | SwingGiftCtrl.send19221@33249 |
| `S19222` | SwingGiftCtrl.send19222@33256 |
| `S19223` | SwingGiftCtrl.send19223@33266 |
| `S19224` | SwingGiftCtrl.send19224@33277 |
| `S19225` | SwingGiftCtrl.send19225@33285 |
| `S19226` | SwingGiftCtrl.send19226@33292 |
| `S19227` | SwingGiftCtrl.send19227@33299 |
| `S19228` | SwingGiftCtrl.send19228@33306 |
| `S19232` | SwingGiftCtrl.send19232@33313 |
| `S19301` | SwingGiftCtrl.send19301@32953 |
| `S19317` | SwingGiftCtrl.send19317@33352 |
| `S19325` | SwingGiftCtrl.send19325@33364 |
| `S19327` | SwingGiftCtrl.send19327@33373 |
| `S19350` | BackRwdCtrl.sd19350@4310 |
| `S19351` | BackRwdCtrl.sd19351@4355 |
| `S19352` | BackRwdCtrl.sd19352@4361 |
| `S19354` | BackRwdCtrl.sd19354@4370 |
| `S19355` | BackRwdCtrl.sd19355@4376 |
| `S19370` | SwingGiftCtrl.send19370@33409 |
| `S19371` | SwingGiftCtrl.send19371@33436 |
| `S19401` | SwingGiftCtrl.send19401@33496 |
| `S19404` | SwingGiftCtrl.send19404@33566 |
| `S19420` | RechargeCtrl.sd19420@28512 |
| `S19421` | RechargeCtrl.sd19421@28550 |
| `S19426` | MidAutumnActivityCtrl.send19426@27824 |
| `S19430` | MidAutumnActivityCtrl.sd19430@27830 |
| `S19431` | MidAutumnActivityCtrl.sd19431@27843 |
| `S19433` | MidAutumnActivityCtrl.sd19433@27863 |
| `S19436` | SwingGiftCtrl.send19436@33580 |
| `S19441` | SwingGiftCtrl.send19441@33600 |
| `S19442` | SwingGiftCtrl.send19442@33635 |
| `S19444` | SwingGiftCtrl.send19444@33673 |
| `S19451` | SwingGiftCtrl.send19451@33703 |
| `S19452` | SwingGiftCtrl.send19452@33730 |
| `S19453` | SwingGiftCtrl.send19453@33755 |
| `S19454` | SwingGiftCtrl.send19454@33774 |
| `S19455` | SwingGiftCtrl.send19455@33790 |
| `S19502` | CombSerCtrl.sd19502@6298 |
| `S19505` | CombSerCtrl.sd19505@6329 |
| `S19511` | CombSerCtrl.sd19511@6361 |
| `S19514` | CombSerCtrl.sd19514@6438 |

## 20xx（9 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S20009` | HeroCtrl.send20009@18467 |
| `S20048` | HeroFuseCtrl.sd20048@25200 |
| `S20080` | HeroCtrl.sd20080@24083 |
| `S20081` | HeroCtrl.sd20081@24093 |
| `S20301` | SongliGifCtrl.reqDataBeforeEnter@31805 |
| `S20303` | SongliGifCtrl.sd20303@31901 |
| `S20401` | SongliGifCtrl.reqDataBeforeEnter@31805 |
| `S20701` | HeroCtrl.sd20701@22608 |
| `S20704` | HeroCtrl.sd20704@22654 |

## 21xx（1 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S21102` | BFaCtrl.sd21102@4444 |

## 30xx（7 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S30310` | MzCtrl.sd30310@27251 |
| `S30801` | SevenLoginCtrl.send30801@29791 |
| `S30802` | SevenLoginCtrl.send30802@29823 |
| `S30901` | SeTgtCtrl.send30901@30023 |
| `S30904` | SeTgtCtrl.send30904@30109 |
| `S30905` | SeTgtCtrl.send30905@30133 |
| `S30906` | SeTgtCtrl.send30906@30149 |

## 31xx（13 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S31005` | CityCtrl.send31005@5694 |
| `S31006` | WelfareCtrl.send31006@36319 |
| `S31104` | MxActCtrl.send31104@27934 |
| `S31210` | GldBsCtrl.send31210@16429 |
| `S31211` | GldBsCtrl.send31211@16440 |
| `S31305` | GACtrl.send31305@14318 |
| `S31601` | SongliGifCtrl.reqDataBeforeEnter@31805 |
| `S31700` | ChatHBCtrl.send31700@5140 |
| `S31701` | ChatHBCtrl.send31701@5143 |
| `S31702` | ChatHBCtrl.send31702@5146 |
| `S31703` | ChatHBCtrl.send31703@5149 |
| `S31704` | ChatHBCtrl.send31704@5152 |
| `S31705` | ChatHBCtrl.send31705@5155 |
