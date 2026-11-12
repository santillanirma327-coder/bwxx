# 协议入口候选缺口（当前启用模块运行注册对照）

> 由 `node tools/proto_gap_audit.js --md` 生成（2026-11-12，代码f49df49）。
> 协议表 995 条 ⇒ 已注册 643 条、未注册 352 条；
> 客户端有静态引用的 792 条 ⇒ **候选缺口 167 条**。
>
> 通过createModules逐个register到真实createRegistry计数，包含数字/循环注册，不统计未启用模块；重复注册会使脚本失败。
> 静态引用不保证运行时可达或功能已开放；已注册也不等于业务完整，仍须验真实效果/收益/存档。
>
> 默认defaultReply=false，未注册协议只记诊断而不回包；仅显式开启且有回包schema时返回默认值（code/res为1，其他数值0、数组空），不代表业务成功。
> 挑优先级时需核对客户端宿主、功能门槛和实际入口。

## 10xx（6 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S10403` | ChatCtrl.Send10403@4873 |
| `S10405` | ChatCtrl.Send10406@4879 |
| `S10407` | ChatCtrl.Send10407@4886 |
| `S10409` | ChatCtrl.Send10409@4898 |
| `S10414` | ChatCtrl.send10414@4945 |
| `S10418` | ChatCtrl.send10418@5081 |

## 11xx（7 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S11130` | SettingCtrl.send11130@29691 |
| `S11131` | SettingCtrl.send11131@29718 |
| `S11141` | SurveyCtrl.send11141@32672 |
| `S11142` | SurveyCtrl.send11142@32677 |
| `S11143` | SurveyCtrl.send11143@32692 |
| `S11144` | SurveyCtrl.send11144@32697 |
| `S11809` | FriendCtrl.send11809Msg@12391 |

## 12xx（2 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S12076` | SettingCtrl.send12076@29754 |
| `S12095` | SettingCtrl.send12095@29761 |

## 14xx（24 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S14241` | WarlordsCtrl.send14241@35802 |
| `S14242` | WarlordsCtrl.send14242@35811 |
| `S14243` | WarlordsCtrl.send14243@35816 |
| `S14244` | WarlordsCtrl.send14244@35821 |
| `S14245` | WarlordsCtrl.send14245@35827 |
| `S14246` | WarlordsCtrl.send14246@35832 |
| `S14247` | WarlordsCtrl.send14247@35859 |
| `S14248` | WarlordsCtrl.send14248@35865 |
| `S14249` | WarlordsCtrl.send14249@35870 |
| `S14253` | WarlordsCtrl.send14253@35890 |
| `S14254` | WarlordsCtrl.sd14254@35895 |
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

## 18xx（2 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S18047` | GuildCtrl.send18047@16097 |
| `S18048` | GuildCtrl.sd18048@15687 |

## 19xx（109 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S19021` | DesenoActivityCtrl.send19021@7906 |
| `S19023` | DesenoActivityCtrl.send19023@7916 |
| `S19024` | DesenoActivityCtrl.send19024@7923 |
| `S19025` | DesenoActivityCtrl.send19025@7930 |
| `S19028` | DesenoActivityCtrl.send19028@7947 |
| `S19030` | DesenoActivityCtrl.send19030@7957 |
| `S19033` | SwingGiftCtrl.send19033@32966 |
| `S19034` | SwingGiftCtrl.send19034@32973 |
| `S19040` | SwingGiftCtrl.send19040@33017 |
| `S19042` | SwingGiftCtrl.send19042@33027 |
| `S19046` | DesenoActivityCtrl.send19046@8052 |
| `S19048` | DesenoActivityCtrl.send19048@8062 |
| `S19049` | DesenoActivityCtrl.send19049@8094 |
| `S19051` | DesenoActivityCtrl.send19051@8104 |
| `S19060` | PropitiousActivityCtrl.send19060@28186 |
| `S19062` | PropitiousActivityCtrl.send19062@28195 |
| `S19063` | PropitiousActivityCtrl.send19063@28200 |
| `S19064` | PropitiousActivityCtrl.send19064@28205 |
| `S19065` | PropitiousActivityCtrl.send19065@28211 |
| `S19066` | PropitiousActivityCtrl.send19066@28217 |
| `S19067` | PropitiousActivityCtrl.send19067@28223 |
| `S19068` | DesenoActivityCtrl.send19068@8136 |
| `S19070` | DesenoActivityCtrl.send19070@8146 |
| `S19081` | SwingGiftCtrl.send19081@33110 |
| `S19082` | SwingGiftCtrl.send19082@33117 |
| `S19085` | SwingGiftCtrl.send19085@33134 |
| `S19086` | SwingGiftCtrl.send19086@33141 |
| `S19087` | SwingGiftCtrl.send19087@33148 |
| `S19088` | SwingGiftCtrl.sd19088@33154 |
| `S19089` | SwingGiftCtrl.sd19089@33167 |
| `S19090` | SwingGiftCtrl.sd19090@33202 |
| `S19093` | SwingGiftCtrl.send19093@33585 |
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
| `S19170` | SwingGiftCtrl.send19170@33219 |
| `S19171` | SwingGiftCtrl.send19171@33226 |
| `S19172` | SwingGiftCtrl.send19172@33232 |
| `S19175` | PropitiousActivityCtrl.send19175@28228 |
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
| `S19313` | SwingGiftCtrl.send19313@33323 |
| `S19314` | SwingGiftCtrl.send19314@33328 |
| `S19315` | SwingGiftCtrl.send19315@33341 |
| `S19316` | SwingGiftCtrl.send19316@33346 |
| `S19317` | SwingGiftCtrl.send19317@33352 |
| `S19325` | SwingGiftCtrl.send19325@33364 |
| `S19327` | SwingGiftCtrl.send19327@33373 |
| `S19328` | RechargeCtrl.sn19328@28454 |
| `S19350` | BackRwdCtrl.sd19350@4310 |
| `S19351` | BackRwdCtrl.sd19351@4355 |
| `S19352` | BackRwdCtrl.sd19352@4361 |
| `S19354` | BackRwdCtrl.sd19354@4370 |
| `S19355` | BackRwdCtrl.sd19355@4376 |
| `S19370` | SwingGiftCtrl.send19370@33409 |
| `S19371` | SwingGiftCtrl.send19371@33436 |
| `S19401` | SwingGiftCtrl.send19401@33496 |
| `S19403` | SwingGiftCtrl.send19403@33552 |
| `S19404` | SwingGiftCtrl.send19404@33566 |
| `S19420` | RechargeCtrl.sd19420@28512 |
| `S19421` | RechargeCtrl.sd19421@28550 |
| `S19425` | MidAutumnActivityCtrl.send19425@27818 |
| `S19426` | MidAutumnActivityCtrl.send19426@27824 |
| `S19434` | SwingGiftCtrl.send19434@33571 |
| `S19436` | SwingGiftCtrl.send19436@33580 |
| `S19441` | SwingGiftCtrl.send19441@33600 |
| `S19442` | SwingGiftCtrl.send19442@33635 |
| `S19444` | SwingGiftCtrl.send19444@33673 |
| `S19451` | SwingGiftCtrl.send19451@33703 |
| `S19452` | SwingGiftCtrl.send19452@33730 |
| `S19453` | SwingGiftCtrl.send19453@33755 |
| `S19454` | SwingGiftCtrl.send19454@33774 |
| `S19455` | SwingGiftCtrl.send19455@33790 |
| `S19501` | CombSerCtrl.sd19501@6273 |
| `S19502` | CombSerCtrl.sd19502@6298 |
| `S19505` | CombSerCtrl.sd19505@6329 |
| `S19510` | CombSerCtrl.sd19510@6334 |
| `S19511` | CombSerCtrl.sd19511@6361 |
| `S19512` | CombSerCtrl.sd19512@6381 |
| `S19514` | CombSerCtrl.sd19514@6438 |
| `S19515` | CombSerCtrl.sd19515@6443 |
| `S19516` | CombSerCtrl.sd19516@6456 |

## 20xx（3 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S20301` | SongliGifCtrl.reqDataBeforeEnter@31805 |
| `S20303` | SongliGifCtrl.sd20303@31901 |
| `S20401` | SongliGifCtrl.reqDataBeforeEnter@31805<br>SongliGifCtrl.exeRfmGifUi@31908 |

## 30xx（1 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S30310` | MzCtrl.sd30310@27251 |

## 31xx（13 条）

| 协议 | 客户端发送点（宿主函数@行） |
|---|---|
| `S31005` | CityCtrl.send31005@5694 |
| `S31006` | WelfareCtrl.send31006@36319 |
| `S31101` | MxActCtrl.send31101@27895 |
| `S31104` | MxActCtrl.send31104@27934 |
| `S31105` | MxActCtrl.send31105@27948 |
| `S31210` | GldBsCtrl.send31210@16429 |
| `S31211` | GldBsCtrl.send31211@16440 |
| `S31700` | ChatHBCtrl.send31700@5140 |
| `S31701` | ChatHBCtrl.send31701@5143 |
| `S31702` | ChatHBCtrl.send31702@5146 |
| `S31703` | ChatHBCtrl.send31703@5149 |
| `S31704` | ChatHBCtrl.send31704@5152 |
| `S31705` | ChatHBCtrl.send31705@5155 |
