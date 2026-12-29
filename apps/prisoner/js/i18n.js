/**
 * Bilingual Internationalization (ZH / EN) Module for Prisoner's Dilemma Lab
 * Exposes window.PDSim.I18n as the single source of truth for language state,
 * static DOM translation, dynamic formatters, and domain-entity localization.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'pd_lang';

  const DICT = {
    zh: {
      pageTitle: '囚徒困境模拟器 — Prisoner\'s Dilemma Lab',
      brandTitle: '囚徒困境模拟器',
      brandSub: 'Prisoner\'s Dilemma Lab',
      stageNavAria: '模拟阶段',
      stageConfig: '赛前配置',
      stageArena: '厮杀实况',
      stageResults: '复盘分析',
      historyBtn: '📜 历史战绩',
      historyBtnTitle: '查看最近保存的对局记录或按 ID 回放',
      langSwitchAria: '切换界面语言',

      // Config view
      configHeroTitle: '组建你的囚徒池',
      configHeroSub: '选择玩法，自由搭配人格阵容，观察多轮博弈中的合作、背叛与演替。',
      rulesToggleBtn: '计分与规则',
      ecoChipInit: '⚡ 初始能量 <strong>50</strong>',
      ecoChipKill: '☠ ≤ 0 斩杀淘汰',
      ecoChipRepro: '✦ ≥ 100 分裂繁衍',
      payoffCC: '双方合作 (C, C)',
      payoffDC: '背叛 vs 合作 (D, C)',
      payoffCD: '合作 vs 背叛 (C, D)',
      payoffDD: '双方背叛 (D, D)',
      gameplayAria: '核心玩法',
      gameplayEcoTitle: '生态演化战',
      gameplayEcoPill: '淘汰 · 繁衍',
      gameplayEcoSub: 'Eco-Evolution',
      gameplayEcoDesc: '引入生存消耗：能量归零斩杀淘汰、满百分裂繁衍，观察种群兴衰与文明存亡。',
      gameplayTourneyTitle: '积分锦标赛',
      gameplayTourneyPill: '总分 · 均分',
      gameplayTourneySub: 'Tournament',
      gameplayTourneyDesc: '固定阵容打满全部赛程，公平检验不同人格在重复博弈中的综合得分战力。',

      // Library & Pool
      libraryTitle: '人格库',
      btnCreatePersona: '＋ 创建新人格',
      btnCreatePersonaTitle: '用自然语言描述策略，通过 Gemini 编译并共享到公共人格库',
      filterAria: '人格来源筛选',
      filterAll: '全部',
      filterBuiltin: '经典',
      filterCustom: '社区自创',
      filterAllCount: '全部 ({n})',
      filterBuiltinCount: '经典 ({n})',
      filterCustomCount: '社区自创 ({n})',
      searchPlaceholder: '搜索人格名称或策略描述...',
      searchAria: '搜索人格库',
      libTotalCount: '共 {n} 种',
      libFilteredCount: '显示 {shown} / {total} 种',
      libEmptyCustomTitle: '还没有社区自创人格',
      libEmptyCustomDesc: '点击上方「创建新人格」，用自然语言描述博弈性格，Gemini 编译发布后就会出现在这里供所有人选用。',
      libEmptySearchTitle: '没有找到匹配的人格',
      libEmptySearchDesc: '试试清空搜索关键词或切换到「全部」。',
      badgeBuiltin: '经典',
      badgeCustomBy: 'by {author}',
      anonymous: '匿名',
      unnamedPersona: '未命名人格',
      btnInspectRules: '规则',
      btnInspectRulesTitle: '查看自然语言描述与确定性规则',
      btnInPool: '已在池中',
      btnInPoolTitle: '点击移出本场参赛池',
      btnAddToPool: '＋ 加入池子',

      poolTitle: '本场参赛池',
      poolTotalBadge: '共 {n} 人',
      poolTypesBadge: '{n} 种上场',
      btnEqualize: '均分',
      btnEqualizeTitle: '将池内所有人格均分为每人 6 名',
      btnClearPool: '清空',
      btnClearPoolTitle: '清空当前参赛池',
      presetsLabel: '快捷配方',
      presetsAria: '快捷配方',
      presetDescPrefix: '配方说明：{desc}',
      poolEmptyTitle: '参赛池还是空的',
      poolEmptyDesc: '从左侧「人格库」点击 <strong>＋ 加入池子</strong>，或者直接点上方快捷配方一键填入。',
      poolSharePct: '占比 {pct}%',
      poolDecreaseAria: '减少',
      poolIncreaseAria: '增加',
      poolRemoveTitle: '移出参赛池',
      popStackTooltip: '{name}: {count}人',

      // Advanced drawer
      advancedBadge: '⚙ 规则微调',
      chevronExpand: '展开 ▾',
      chevronCollapse: '收起 ▴',
      matchmakingLabel: '配对方式',
      modeRoundRobin: '全员循环赛',
      modeRandomMatching: '随机匹配池',
      modeEcoEvolution: '生态演化战',
      modeFallback: '博弈对局',
      labelMacroEco: '最大演化代数',
      labelMacroTourney: '大回合数（换对手次数）',
      unitGen: '代',
      unitRound: '轮',
      unitPlay: '局',
      unitPerPlay: '/ 局',
      unitPerson: '人',
      hintMacroEco: '每代结束后结算能量淘汰（≤0）与分裂繁衍（≥100）；全员灭绝则提前终止。',
      hintMacroTourney: '每进入一个新的大回合，池内所有囚徒重新洗牌随机配对。',
      labelSubEco: '每代连打小回合数',
      labelSubTourney: '每对连打小回合数',
      hintSubRounds: '同一对对手连续交手局数（囚徒不知道总小回合数）。',
      labelUpkeep: '每局代谢消耗（生存成本）',
      ecoNetPreview: '净能量：共赢 {cc} · 互撕 {dd} · 收割 {dc} / {cd}',
      payoffTitleEco: '净能量矩阵（基础收益 − {upkeep} 代谢）',
      payoffTitleClassic: '经典收益矩阵（5 / 0 规则）',
      labelMaxPop: '环境承载上限（最大存活人数）',
      hintMaxPop: '达到上限时满能量个体暂停分裂，防止种群无限膨胀。',
      rrInfoHtml: '全员循环赛自动安排 <strong>{rounds}</strong> 轮，让全部 <strong>{pairs}</strong> 对囚徒两两交手一次{bye}。',
      rrByeSuffix: '（每轮 1 人轮空）',
      rrNeedTwo: '请至少添加 2 名囚徒。',
      advSummaryEco: '最多 {rounds} 代 · 每代 {sub} 局 · 代谢 {upkeep}/局 · 上限 {cap} 人',
      advSummaryRR: '全员循环赛 · 每对连打 {sub} 局',
      advSummaryRandom: '随机匹配池 · {rounds} 轮换对手 · 每对连打 {sub} 局',
      launchSummaryEco: '{total} 名囚徒（{types} 种人格）· 生态演化战 · 上限 {cap} 人',
      launchSummaryRR: '{total} 名囚徒（{types} 种人格）· 全员循环赛（{rounds} 轮 × {sub} 局）',
      launchSummaryRandom: '{total} 名囚徒（{types} 种人格）· 随机匹配（{rounds} 轮 × {sub} 局）',
      errMinPrisoners: '池子里至少需要 2 名囚徒才能开始模拟。',
      errMaxPrisoners: '单次模拟人数上限为 120 名囚徒，请适当调小人数。',
      btnInstantResults: '⚡ 直接看复盘',
      btnStartSim: '▶ 开始厮杀模拟',

      // Arena view
      legendCC: '双赢 (+3/+3)',
      legendDC: '背叛收割 (+5/+0)',
      legendDD: '互相背叛 (+1/+1)',
      arenaRoundEco: '第 {macro} / {maxMacro} 代 · 小回合 {sub} / {maxSub}',
      arenaRoundTourney: '大回合 {macro} / {maxMacro} · 小回合 {sub} / {maxSub}',
      btnPause: '⏸ 暂停',
      btnPlay: '▶ 继续播放',
      btnPrevStepTitle: '上一步',
      btnNextStepTitle: '下一步',
      speedAria: '倍速',
      btnArenaToConfig: '← 修改配置',
      btnSkipToResults: '查看复盘结果 →',
      liveStatusTitle: '实时局势',
      liveCoopRateLbl: '当前累计合作率',
      liveDuelCountLbl: '已累计交锋次',
      liveAliveCapLbl: '当前存活 / 环境上限',
      liveBirthsLbl: '累计分裂繁衍',
      liveDeathsLbl: '累计斩杀淘汰',
      liveStandingsEcoTitle: '人格实时种群分布',
      liveStandingsTourneyTitle: '人格实时均分榜',
      clashFeedEcoTitle: '本步演化事件与交锋',
      clashFeedTourneyTitle: '本步交锋速报',
      lblCC: '双赢 {n}',
      lblCD: '背叛 {n}',
      lblDD: '双输 {n}',
      standingAlive: '{n}人',
      standingExtinct: '灭绝',
      standingTipAlive: '{name}: 存活 {count} 人，平均能量 {energy}',
      standingTipExtinct: '{name}: 已灭绝',
      feedEnergyDepleted: '能量耗尽',
      feedEliminated: '斩杀出局',
      feedReproduced: '分裂繁衍',
      feedAllExtinct: '☠ 池内已无存活个体，文明彻底灭绝。',
      moveShortC: '合',
      moveShortD: '背',
      moveFullC: '合作',
      moveFullD: '背叛',
      canvasExtinctTitle: '☠ 全员灭绝',
      canvasExtinctSub: '第 {round} 代 · 文明能量耗尽',
      canvasHoverScore: '{label}（{strat}）· {score} 分',
      canvasHoverDied: '{label}（{strat}）· 能量耗尽被斩杀',
      canvasHoverEnergy: '{label}（{strat}）· 能量 {energy}/{max} · {score} 分',

      // Results header & buttons
      resultsTitle: '赛后复盘与博弈分析',
      resultsMetaEco: '{mode} · 初始 {init} → 终局 {final} 人（上限 {cap}） · 代谢 {upkeep}/局 · {rounds} 代 × {sub} 局 · 种子 #{seed}',
      resultsMetaTourney: '{mode} · {total} 名囚徒 · {rounds} 大回合 × {sub} 小回合 · 种子 #{seed}',
      btnSaveShare: '🔗 保存并分享本局',
      btnSaving: '⏳ 正在保存...',
      btnSavedCopy: '✓ 已保存 · 复制链接',
      btnReplayArena: '▶ 重播厮杀画面',
      btnRerunSeed: '↻ 换种子再跑一局',
      btnResultsToConfig: '← 重新配置',
      savedMatchIdBadge: '对局 ID: {id}',
      snapshotBadge: '快照回放',
      snapshotBadgeTitle: '使用历史快照规则确定性复现，不影响当前人格库',
      copyUrlTitle: '点击复制分享链接',
      copyHint: '复制',

      // Eco Verdict Banner
      ecoRulesChip: '初始能量 {init} · ≤{kill} 斩杀 · ≥{repro} 繁衍',
      ecoMilestoneExtinct: '{name}：第 {round} 代灭绝',
      ecoVerdictExtinctTitle: '全员灭绝 · 第 {round} 代文明团灭',
      ecoVerdictExtinctTragedy: '「{coop}」在第 {coopRound} 代被背叛者榨干灭绝；失去合作红利后，「{defect}」陷入彼此互撕内耗，最终于第 {defectRound} 代全员饿死——印证了单纯善意易被淘汰、背叛人格无法独自存续。',
      ecoVerdictExtinctGeneral: '所有策略在激烈内耗中持续入不敷出（低于每回合 {upkeep} 代谢消耗），于第 {round} 代能量耗尽团灭。',
      ecoVerdictCounterTitle: '反制生态胜出 · 背叛人格第 {round} 代出局',
      ecoVerdictCounterDesc: '{defenders}凭借合作红利稳步繁衍，同时将「{defect}」拖入互撕消耗战，成功在第 {round} 代将其彻底淘汰，终局存活 {final} 人。',
      ecoVerdictCollapsingTitle: '背叛独存衰退期 · 文明濒临团灭',
      ecoVerdictCollapsingDesc: '「{coop}」已于第 {coopRound} 代被淘汰，池中仅剩 {defectCount} 名「{defect}」正以每回合 -{netLoss} 能量互相内耗（调高最大演化代数可观察其最终团灭）。',
      ecoVerdictThrivingTitle: '群体共赢稳态 · 存活 {final} / {cap} 人',
      ecoVerdictThrivingDesc: '群体维持高合作率（{coopPct}%），能量稳步增长并繁衍至环境承载上限附近，当前主导人格为「{top}」（占 {share}%）。',
      ecoVerdictCompletedTitle: '演替结束（共 {rounds} 代）· 存活 {final} 人',
      ecoVerdictCompletedDesc: '经过 {rounds} 代自然选择，累计繁衍 {births} 次、斩杀 {deaths} 次，种群峰值 {peak} 人，最终由「{top}」领跑（存活 {topCount} 人）。',
      defendersJoiner: '与',
      quoteWrap: '「{text}」',

      // KPIs
      kpiEcoOutcome: '生态结局',
      kpiEcoDominant: '终局主导人格',
      kpiAllDead: '☠ 全员灭绝',
      kpiAllDeadSub: '第 {round} 代全部能量耗尽',
      kpiDominantSub: '存活 {count} 人（占 {share}%）· 均能 {energy}',
      kpiPopEvolution: '种群规模演变',
      kpiPopPeakSub: '峰值 {peak} 人（第 {round} 代）· 上限 {cap}',
      kpiBirthsDeaths: '繁衍与斩杀总计',
      kpiBirthsDeathsSub: '累计诞生 {ever} 名个体 · {plays} 次交锋',
      kpiOverallCoop: '全场合作率',
      kpiCoopBreakdown: '双赢 {cc}% · 背叛 {cd}% · 双输 {dd}%',
      kpiChampStrat: '冠军人格（最高均分）',
      kpiChampSub: '均分 {avg} · 场均 {perPlay} 分/局',
      kpiMvp: '个人得分王 MVP',
      kpiMvpSub: '总分 {score} · 合作率 {coop}',
      kpiTotalScale: '博弈总规模',
      kpiTotalPlaysUnit: '次交锋',
      kpiTotalMatchesSub: '共 {matches} 场配对对决',

      // Results tabs & Strategy panels
      resultsTabAria: '复盘维度',
      tabStrategyTitle: '人格分析',
      tabStrategyDesc: '各策略宏观走势、总榜与对决矩阵',
      tabIndividualTitle: '个人数据',
      tabIndividualDesc: '个体走势曲线、个人榜与战绩历史实时联动',
      popChartTitle: '种群人口演化曲线',
      popChartSub: '追踪各人格随代际演替的存活人数兴衰、灭绝节点与总种群规模变化',
      popStyleStacked: '堆叠面积',
      popStyleLine: '折线对比',
      stratChartEcoTitle: '各人格能量与得分走势',
      stratChartEcoSub: '展示存活群体的平均能量（含 0 斩杀线与 100 繁衍线）及队内区间，人格灭绝后曲线自动中止',
      stratChartTourneyTitle: '各人格得分走势曲线',
      stratChartTourneySub: '展示各人格的平均曲线与队内最高/最低区间带，悬停查看任意回合详情',
      metricAvgEnergy: '平均能量',
      metricCurEnergy: '当前能量',
      metricTotalScore: '累计总分',
      metricAvgPerPlay: '场均得分',
      stratLbEcoTitle: '人格生态演替总榜',
      stratLbEcoSub: '各人格的初始与终局人数、灭绝代数、峰值规模、繁衍斩杀统计与合作率',
      stratLbTourneyTitle: '人格总榜',
      stratLbTourneySub: '各人格在本次实验中的平均总分、场均得分、队内波动与合作率',
      thRank: '排名',
      thStrategy: '人格策略',
      thInitFinal: '初始 → 终局',
      thEcoStatus: '生态状态',
      thPeak: '峰值',
      thBirthDeath: '繁衍 / 斩杀',
      thFinalEnergy: '终局均能',
      thCoopRate: '合作率',
      thOutcomeDist: '对局性质分布',
      thCount: '人数',
      thAvgTotal: '平均总分',
      thAvgPlay: '场均得分',
      thRange: '队内区间 (低 ~ 高)',
      statusAlivePct: '存活 {pct}%',
      statusExtinctAt: '第 {round} 代灭绝',
      avgPerPlayTooltip: '场均得分 {val} 分/局',
      outcomeUnit: '{label} {count}场',

      // H2H
      h2hTitle: '人格对决矩阵 & 下钻分析',
      h2hSub: '行 = 我方人格，列 = 对手人格；格子显示我方场均得分（下方小字为对手场均得分）。点击任意格子查看详细交锋过程。',
      h2hCorner: '我方 \\ 对手',
      h2hCellTitle: '点击查看 {row} vs {col} 详细对决',
      h2hEmptyHint: '点击左侧对决矩阵中的任意格子查看详情。',
      h2hNoMatches: '本场模拟中这两类人格没有直接交锋记录。',
      h2hMatchCount: '共 {matches} 场 · {plays} 小回合',
      h2hAvgCompare: '场均得分对比',
      h2hCoopCompare: '双方合作率',
      h2hDominant: '主要对局性质',
      h2hPillCC: '双赢 (C/C)',
      h2hPillDC: '我方收割 (D/C)',
      h2hPillCD: '我方被骗 (C/D)',
      h2hPillDD: '双输 (D/D)',
      h2hPickerLabel: '抽样逐回合复盘：',
      h2hOptionText: '大回合 {round} · {pRow} ({sRow}分) vs {pCol} ({sCol}分)',
      h2hOptionTextEco: '第 {round} 代 · {pRow} ({sRow}分) vs {pCol} ({sCol}分)',

      // Individual tab
      indChartTitle: '个体走势',
      indLegendAria: '曲线分段着色图例',
      btnClearPin: '✕ 取消锁定',
      btnClearPinTitle: '取消当前回合锁定',
      indScopeAll: '全员',
      indScopeOnly: '仅当前',
      btnChartExpand: '↕ 展开',
      btnChartCompact: '↕ 紧凑',
      btnChartExpandTitle: '切换曲线高度',
      indLbTitle: '个人排行榜',
      indLbSub: '点击切换追踪个体',
      indLbFilterAria: '按人格筛选个人榜',
      optAllPersonas: '全部人格',
      indHistTitle: '个人历史战绩',
      indHistSub: '悬停联动曲线 · 点击任意一行展开逐小回合出招',
      btnPrevRankTitle: '按排名查看上一名',
      btnNextRankTitle: '按排名查看下一名',
      indOppFilterAria: '按对手人格筛选',
      optAllOpponents: '全部对手',
      optOpponentPrefix: '对手：{name}',
      indOutcomeFilterAria: '按对局性质筛选',
      optAllOutcomes: '全部性质',
      btnExpandAll: '展开全部',
      btnCollapseAll: '收起全部',
      indTrackAlive: '存活 · 能量 {energy}',
      indTrackDied: '第{round}代斩杀',
      indTrackScore: '{score}分',
      thPrisoner: '囚徒',
      thStatus: '状态',
      thEnergy: '能量',
      thRepro: '繁衍',
      thMatches: '战局',
      thTotalScore: '总分',
      thAvgShort: '场均',
      thMatchDist: '战局性质分布',
      statusAliveShort: '存活',
      statusDiedShort: 'R{round}灭',
      indRowTitleEco: '点击查看 {label} 的能量走势与战绩历史（累计 {score} 分）',
      indRowTitleTourney: '点击查看 {label} 的走势曲线与战绩历史',
      miniDotsTitle: '上排为我方出招，下排为对手出招（绿=共赢 红=背叛收割 橙=互相背叛 灰=被骗）',
      ribbonByeTitle: '{prefix} · 轮空',
      ribbonMatchTitle: '{prefix} vs {opp} · {outcome} ({s1}:{s2})',
      roundPrefixEco: '第 {round} 代',
      roundPrefixTourney: '大回合 {round}',
      roundBadgeEco: '第{round}代',
      roundBadgeTourney: '第{round}轮',
      originChild: '第{gen}代 · 源自 {parent}',
      originFounder: '创始代',
      lifeSurvived: '存活至终局',
      lifeDied: '第 {round} 代斩杀',
      statEnergy: '能量',
      statRepro: '繁衍',
      statReproTimes: '{n}次',
      statTotalScore: '总分',
      statAvg: '场均',
      statCoop: '合作率',
      careerRibbonLabel: '生涯色带 ({count}{unit})',
      indEmptyState: '当前筛选条件下没有对应的对局记录。',
      byeIsolated: '孤立无援（无对手可匹配，持续扣除代谢能量）',
      byeNormal: '本轮轮空（未配对）',
      byeRightEco: '能量 {energy}{died}',
      byeDiedSuffix: ' · ☠斩杀',
      byeRightTourney: '累计 {score}',
      ecoBadgeRepro: '✦ 繁衍+{n}',
      ecoBadgeDied: '☠ 斩杀',
      rowDeltaEnergy: '{delta}能',
      rowRemainEnergy: '余 {energy}',
      rowAvgShort: '均{avg}',
      rowCumScore: '累计 {score}',
      oppJumpTitle: '点击切换到 {label} 的个人数据',
      moveStripHeader: '小回合',
      moveTileTitle: '第{sub}小回合: {label} 选择{move}，得 {pts} 分',

      // Charts Canvas & Tooltips
      chartInitHeader: '初始状态 (第 0 步)',
      chartStepHeaderEco: '第 {macro} 代 · 小回合 {sub} (第 {step} 步)',
      chartStepHeaderTourney: '大回合 {macro} · 小回合 {sub} (第 {step} 步)',
      chartUnitEnergy: '{val} 能量',
      chartUnitAvg: '{val} 分/局',
      chartUnitPts: '{val} 分',
      chartAliveInline: ' ({n}人)',
      chartExtinct: '已灭绝',
      chartUnborn: '未出生（第{round}代分裂）',
      chartEliminatedAt: '已于第{round}代斩杀',
      chartNoteBye: '{prefix}：本轮轮空',
      chartNoteIsolated: '{prefix}：孤立无援（代谢扣能）',
      chartOpponentLabel: '对手 {label}',
      chartNoteMatchEco: '● {outcome}（{s1} : {s2} · 能量{delta}）· 点击定位',
      chartNoteMatchTourney: '● {outcome}（{s1} : {s2} · 均分 {avg}）· 点击定位',
      bmRepro: '{val} 分裂繁衍线',
      bmInit: '{val} 初始线',
      bmKill: '{val} 斩杀线',
      bmWinWin: '3.0 共赢线',
      bmLoseLose: '1.0 双输线',
      chartAxisStart: '起点',
      chartAxisGen: '第{n}代',
      chartAxisRound: '第{n}轮',
      chartCalloutBye: '{prefix} · 轮空',
      chartCalloutIsolated: '{prefix} · 孤立扣能',
      chartCalloutEnergyTail: ' ({delta}能)',
      chartCalloutScoreTail: ' (+{pts}分)',
      popTooltipInit: '初始生态 · 共 {alive} 人',
      popTooltipGen: '第 {macro} 代 · 存活 {alive} / {cap} 人',
      popTooltipExtinct: '0 (已灭绝)',
      popTooltipCount: '{count} 人 ({pct}%)',
      popCapLine: '环境承载上限 {cap} 人',

      // Modals: Create Persona
      createModalTitle: '创建自定义人格',
      createModalSub: '用大白话描述你的博弈性格，Gemini 会将其编译成可复现的确定性规则并共享到公共人格库。',
      modalCloseAria: '关闭',
      lblAuthor: '你的昵称',
      phAuthor: '例如：小明 / Joyce',
      lblPersonaName: '人格名字',
      phPersonaName: '例如：记仇老六 / 残血狂暴',
      lblPersonaPrompt: '策略行为描述（自然语言）',
      phPersonaPrompt: '写清楚开局怎么出、对方背叛或合作后怎么反应、跨大回合再遇到老对手记不记仇、残血时要不要变脸……',
      promptExamplesLabel: '灵感参考：',
      exGrudgeLabel: '跨轮记仇老六',
      exLowHpLabel: '残血狂暴保命',
      exPeriodicLabel: '宽容周期偷袭',
      capHistory: '✓ 本局出招历史',
      capMemory: '✓ 跨大回合认人记忆',
      capSelfState: '✓ 自身能量与生涯统计',
      capHidden: '✕ 不透漏总小回合数与对手底牌',
      lblInvite: '邀请口令',
      phInvite: '请输入站长提供的创建口令',
      btnCancel: '取消',
      btnCompile: '✨ 用 Gemini 编译成确定性算法',
      btnCompiling: '⏳ Gemini 正在编译并试跑体检...',
      previewRulesTitle: '翻译后的确定性规则（按优先级从上到下匹配）',
      previewAuditionTitle: '自动试镜体检（对阵 5 种经典人格各 10 局）',
      chkAutoAddPool: '发布后自动加入右侧「本场参赛池」（6 名）',
      btnBackEdit: '← 修改描述重试',
      btnPublish: '✓ 确认发布到公共人格库',
      btnPublishing: '⏳ 正在发布...',
      ruleDefaultIdx: '兜底',
      ruleDefaultDesc: '以上条件均未命中时的默认出招',
      ruleFallbackLabel: '规则 {n}',
      probeFirstMove: '陌生首手',
      probeRematch: '跨轮再遇背叛者',
      probeLowEnergy: '残血(15能量)首手',
      actC: '合作 (C)',
      actD: '背叛 (D)',
      actCopy: '模仿对手上一手',
      actOpposite: '与对手上一手相反',
      actRandom: '{c}% 合作 / {d}% 背叛',
      offlineBannerNoApi: '当前为纯静态预览模式，未连接到自定义人格后端（<code>/prisoner/api</code>）。部署或通过 Docker Compose 启动 <code>prisoner_api</code> 并配置 <code>GEMINI_API_KEY</code> 后即可实时编译并发布人格。',
      offlineBannerNoKey: '后端已在线，但尚未在 <code>.env</code> 中配置 <code>GEMINI_API_KEY</code>（可在 Google AI Studio 免费申请）。配置后重启容器即可启用实时编译。',
      errAuthorRequired: '请先填写你的昵称。',
      errNameRequired: '请给你的囚徒人格起一个名字。',
      errPromptShort: '请用至少几个字描述这个人格的决策逻辑。',
      errCompileFailed: '编译失败（HTTP {status}）',
      errCompileGeneric: '编译失败，请稍后重试。',
      errPublishFailed: '发布失败（HTTP {status}）',
      errPublishGeneric: '发布失败，请重试。',
      previewTitleFormat: '{name}（by {author}）',

      // Modal: Inspect Persona
      inspectModalTitle: '人格策略详情',
      inspectPromptTitle: '作者原始描述',
      inspectRulesTitle: '确定性规则清单',

      // Modal: Match History
      historyModalTitle: '历史战绩与按 ID 回放',
      historyModalSub: '每一场保存的对局都记录了完整种子与自定义人格快照，点击即可 100% 精准复现。',
      lblLoadMatchId: '按对局 ID 快速载入',
      phLoadMatchId: '输入对局 ID（例如 k7m9p2x4q）或粘贴分享链接...',
      btnLoadMatch: '载入回放',
      btnLoadingMatch: '载入中...',
      storageTitle: '服务器对局容量（满额自动 FIFO 轮转最早记录）',
      storageCounts: '已存 {count} / {max} 场',
      storageBytes: '已占用 {used} / {max}',
      historyLoading: '正在加载最近对局...',
      historyEmpty: '还没有保存过对局。跑完一局后点击复盘页「🔗 保存并分享本局」即可永久留档。',
      historyOffline: '当前无法连接到对局存储后端（<code>/prisoner/api/matches</code>）。',
      historyAiPill: '✨ 含 AI 战报',
      historyCurrentPill: '当前查看',
      historyCoopRate: '合作率 {pct}%',
      historyEcoStats: '{rounds} 代 · {init}→{final}人',
      historyTourneyStats: '{total} 人 · {rounds}×{sub}',
      historyParticipantCount: '{n}人',
      timeJustNow: '刚刚',
      timeMinAgo: '{n} 分钟前',
      timeHrAgo: '{n} 小时前',

      // Notices & Errors
      closeNoticeAria: '关闭提示',
      noticeCopiedId: '已复制对局链接（ID: {id}）',
      noticeShareUrl: '分享链接：{url}',
      noticeCopiedShare: '已复制分享链接（对局 ID: {id}）',
      noticeSavedUrl: '对局已保存，分享链接：{url}',
      noticeSavedCopied: '对局已保存（ID: {id}），分享链接已复制到剪贴板！',
      noticeSavedManual: '对局已保存（ID: {id}），可直接分享当前地址栏链接。',
      errSaveMatch: '保存对局失败，请稍后重试。',
      errRerunSeed: '换种子重跑失败。',
      errStoreNotLoaded: '对局存储模块未加载。',
      errEnterMatchId: '请输入有效的对局 ID。',
      errEnterMatchIdOrUrl: '请输入对局 ID 或分享链接。',
      errIncompleteMatch: '服务器返回的对局数据不完整。',
      errMatchNotFound: '未找到对局「{id}」：该 ID 可能不存在或已因容量轮转被清理。',
      errLoadMatchFailed: '载入对局「{id}」失败。',
      errLoadThisMatch: '载入该对局失败。',
      errLoadHistory: '无法加载历史战绩。',
      errLoadRetry: '未能载入该对局，请稍后重试。',
      errNetworkApi: '无法连接到后端服务，请确认 API 已启动或检查网络连接。',
      errRequestHttp: '请求失败（HTTP {status}）',
      errNoSimToSave: '当前没有可保存的对局数据。',
      errBadReplayConfig: '对局配置不完整，无法回放。',
      errNoParticipantsReplay: '该对局没有有效参赛人格，无法回放。',
      errMissingStrategySnap: '对局引用的策略「{sid}」缺少快照且不在人格库中，无法复现。',
      errNoDigestSim: '缺少有效的模拟结果，无法构建战报摘要。',

      // AI Commentary Card
      aiTitle: '✨ AI 战报速评',
      aiBadgeCached: '已缓存 · 0 消耗',
      aiBadgePersisted: '已随对局保存',
      aiSubAutoOn: '进入复盘页将自动生成中英双语高光速评，点击或悬停要点可与下方图表联动。',
      aiSubAutoOff: '已关闭自动解说：点击右侧按钮按需生成中英双语高光速评（不点击零消耗）。',
      aiToggleLabel: '自动解说',
      aiToggleTitle: '开启后进入复盘页自动生成 AI 战报速评；关闭则需手动点击生成',
      aiBtnGenerate: '✨ 生成 AI 战报解说',
      aiBtnGenerating: '⏳ 正在生成...',
      aiBtnRetry: '↻ 重试',
      aiLoadingText: 'Gemini 正在提炼本场高光转折与博弈要点（自动生成中英双语），请稍候...',
      aiErrorFallback: '生成 AI 战报解说失败，请稍后重试。',
      aiRateLimitIp: '作者用的是免费的API_TOKEN，所以你被限流了！（每小时上限{limit}次）',
      aiHttpError: 'AI 战报生成失败（HTTP {status}）',
      aiHoverHint: '悬停或聚焦任意战报要点，即可在下方走势图高亮对应时段',
      aiSpotlightTitle: '悬停在下方图表高亮「{label}」对应时段',
      aiSecOpening: '开局',
      aiSecTurning: '关键转折',
      aiSecVerdict: '最终复盘',
      aiSecHighlight: '战报亮点',
      aiPhaseOpening: '开局阶段',
      aiPhaseVerdict: '终局阶段',
      aiLegacyOnlyNote: '此历史存档仅保存了旧版中文战报。',

      // Match Outcomes
      outcome_mutual_win_label: '共赢',
      outcome_mutual_win_short: '共赢',
      outcome_exploit_label: '掠夺收割',
      outcome_exploit_short: '收割',
      outcome_exploit_extreme: '完美收割',
      outcome_mixed_label: '混乱拉锯',
      outcome_mixed_short: '拉锯',
      outcome_mutual_burn_label: '两败俱伤',
      outcome_mutual_burn_short: '互撕',
      outcome_exploited_label: '惨遭收割',
      outcome_exploited_short: '被割',
      outcome_exploited_extreme: '单方屠杀',
    },

    en: {
      pageTitle: "Prisoner's Dilemma Lab — Game Theory Simulator",
      brandTitle: "Prisoner's Dilemma Lab",
      brandSub: 'Game Theory Simulator',
      stageNavAria: 'Simulation stages',
      stageConfig: 'Setup',
      stageArena: 'Live Arena',
      stageResults: 'Analysis',
      historyBtn: '📜 History',
      historyBtnTitle: 'Browse saved matches or replay by Match ID',
      langSwitchAria: 'Switch language',

      // Config view
      configHeroTitle: 'Build Your Prisoner Pool',
      configHeroSub: 'Pick a mode, mix strategy personas, and watch cooperation, betrayal, and evolution play out.',
      rulesToggleBtn: 'Payoffs & Rules',
      ecoChipInit: '⚡ Start Energy <strong>50</strong>',
      ecoChipKill: '☠ ≤ 0 Eliminated',
      ecoChipRepro: '✦ ≥ 100 Reproduces',
      payoffCC: 'Mutual Cooperate (C, C)',
      payoffDC: 'Defect vs Cooperate (D, C)',
      payoffCD: 'Cooperate vs Defect (C, D)',
      payoffDD: 'Mutual Defect (D, D)',
      gameplayAria: 'Game modes',
      gameplayEcoTitle: 'Eco-Evolution',
      gameplayEcoPill: 'Eliminate · Reproduce',
      gameplayEcoSub: 'Survival Mode',
      gameplayEcoDesc: 'Metabolic upkeep turns payoffs into energy: hit 0 to be eliminated, reach 100 to split and reproduce.',
      gameplayTourneyTitle: 'Tournament',
      gameplayTourneyPill: 'Total · Avg Score',
      gameplayTourneySub: 'Classic Mode',
      gameplayTourneyDesc: 'A fixed roster plays the full schedule to benchmark each persona\'s scoring power across iterated games.',

      // Library & Pool
      libraryTitle: 'Persona Library',
      btnCreatePersona: '＋ New Persona',
      btnCreatePersonaTitle: 'Describe a strategy in plain language to compile with Gemini and share to the library',
      filterAria: 'Filter personas by source',
      filterAll: 'All',
      filterBuiltin: 'Classic',
      filterCustom: 'Community',
      filterAllCount: 'All ({n})',
      filterBuiltinCount: 'Classic ({n})',
      filterCustomCount: 'Community ({n})',
      searchPlaceholder: 'Search persona name or strategy...',
      searchAria: 'Search persona library',
      libTotalCount: '{n} total',
      libFilteredCount: 'Showing {shown} / {total}',
      libEmptyCustomTitle: 'No community personas yet',
      libEmptyCustomDesc: 'Click "New Persona" above to describe a strategy in plain text—once compiled by Gemini and published, it appears here for everyone.',
      libEmptySearchTitle: 'No matching personas found',
      libEmptySearchDesc: 'Try clearing your search query or switching back to "All".',
      badgeBuiltin: 'Classic',
      badgeCustomBy: 'by {author}',
      anonymous: 'Anonymous',
      unnamedPersona: 'Untitled Persona',
      btnInspectRules: 'Rules',
      btnInspectRulesTitle: 'Inspect original prompt and compiled deterministic rules',
      btnInPool: 'In Pool',
      btnInPoolTitle: 'Click to remove from Match Pool',
      btnAddToPool: '＋ Add',

      poolTitle: 'Match Pool',
      poolTotalBadge: '{n} prisoners',
      poolTypesBadge: '{n} personas',
      btnEqualize: 'Equalize',
      btnEqualizeTitle: 'Set every persona in the pool to 6 prisoners',
      btnClearPool: 'Clear',
      btnClearPoolTitle: 'Clear current Match Pool',
      presetsLabel: 'Presets',
      presetsAria: 'Quick presets',
      presetDescPrefix: 'Preset: {desc}',
      poolEmptyTitle: 'Your Match Pool is empty',
      poolEmptyDesc: 'Click <strong>＋ Add</strong> from the Persona Library on the left, or pick a quick preset above.',
      poolSharePct: 'Share {pct}%',
      poolDecreaseAria: 'Decrease',
      poolIncreaseAria: 'Increase',
      poolRemoveTitle: 'Remove from pool',
      popStackTooltip: '{name}: {count}',

      // Advanced drawer
      advancedBadge: '⚙ Advanced Rules',
      chevronExpand: 'Expand ▾',
      chevronCollapse: 'Collapse ▴',
      matchmakingLabel: 'Matchmaking',
      modeRoundRobin: 'Round-Robin',
      modeRandomMatching: 'Random Pool',
      modeEcoEvolution: 'Eco-Evolution',
      modeFallback: 'Match',
      labelMacroEco: 'Max Generations',
      labelMacroTourney: 'Macro-Rounds (Re-pairings)',
      unitGen: 'gen',
      unitRound: 'rds',
      unitPlay: 'plays',
      unitPerPlay: '/ play',
      unitPerson: 'cap',
      hintMacroEco: 'After each generation, energy ≤0 is eliminated and ≥100 splits; ends early on total extinction.',
      hintMacroTourney: 'At the start of each macro-round, all prisoners shuffle into fresh random pairs.',
      labelSubEco: 'Plays per Generation',
      labelSubTourney: 'Plays per Pairing',
      hintSubRounds: 'Consecutive plays against the same opponent (prisoners do not know the total length).',
      labelUpkeep: 'Metabolic Upkeep (Cost / Play)',
      ecoNetPreview: 'Net Energy: Win-Win {cc} · Mutual D {dd} · Exploit {dc} / {cd}',
      payoffTitleEco: 'Net Energy Matrix (Base Payoff − {upkeep} Upkeep)',
      payoffTitleClassic: 'Classic Payoff Matrix (5 / 0 Rule)',
      labelMaxPop: 'Carrying Capacity (Max Alive)',
      hintMaxPop: 'Reproduction pauses at the population cap to prevent runaway growth.',
      rrInfoHtml: 'Round-Robin schedules <strong>{rounds}</strong> rounds so all <strong>{pairs}</strong> unique pairs meet once{bye}.',
      rrByeSuffix: ' (1 bye per round)',
      rrNeedTwo: 'Add at least 2 prisoners to start.',
      advSummaryEco: 'Up to {rounds} gen · {sub} plays/gen · Upkeep {upkeep}/play · Cap {cap}',
      advSummaryRR: 'Round-Robin · {sub} plays per pair',
      advSummaryRandom: 'Random Pool · {rounds} rounds · {sub} plays per pair',
      launchSummaryEco: '{total} prisoners ({types} personas) · Eco-Evolution · Cap {cap}',
      launchSummaryRR: '{total} prisoners ({types} personas) · Round-Robin ({rounds} × {sub})',
      launchSummaryRandom: '{total} prisoners ({types} personas) · Random Pool ({rounds} × {sub})',
      errMinPrisoners: 'Add at least 2 prisoners to start the simulation.',
      errMaxPrisoners: 'Maximum initial pool size is 120 prisoners. Please reduce the count.',
      btnInstantResults: '⚡ Instant Analysis',
      btnStartSim: '▶ Start Simulation',

      // Arena view
      legendCC: 'Win-Win (+3/+3)',
      legendDC: 'Exploit (+5/+0)',
      legendDD: 'Mutual D (+1/+1)',
      arenaRoundEco: 'Gen {macro} / {maxMacro} · Play {sub} / {maxSub}',
      arenaRoundTourney: 'Round {macro} / {maxMacro} · Play {sub} / {maxSub}',
      btnPause: '⏸ Pause',
      btnPlay: '▶ Play',
      btnPrevStepTitle: 'Previous step',
      btnNextStepTitle: 'Next step',
      speedAria: 'Playback speed',
      btnArenaToConfig: '← Edit Setup',
      btnSkipToResults: 'View Analysis →',
      liveStatusTitle: 'Live Telemetry',
      liveCoopRateLbl: 'Cumulative Coop Rate',
      liveDuelCountLbl: 'Total Plays',
      liveAliveCapLbl: 'Alive / Capacity',
      liveBirthsLbl: 'Total Births',
      liveDeathsLbl: 'Total Eliminated',
      liveStandingsEcoTitle: 'Live Population Split',
      liveStandingsTourneyTitle: 'Live Avg Standings',
      clashFeedEcoTitle: 'Evolution & Duel Feed',
      clashFeedTourneyTitle: 'Live Duel Feed',
      lblCC: 'C/C {n}',
      lblCD: 'C/D {n}',
      lblDD: 'D/D {n}',
      standingAlive: '{n}',
      standingExtinct: 'Extinct',
      standingTipAlive: '{name}: {count} alive, avg energy {energy}',
      standingTipExtinct: '{name}: Extinct',
      feedEnergyDepleted: 'Energy depleted',
      feedEliminated: 'Eliminated',
      feedReproduced: 'Reproduced',
      feedAllExtinct: '☠ No survivors left — civilization went extinct.',
      moveShortC: 'C',
      moveShortD: 'D',
      moveFullC: 'Cooperate',
      moveFullD: 'Defect',
      canvasExtinctTitle: '☠ Total Extinction',
      canvasExtinctSub: 'Gen {round} · Civilization Depleted',
      canvasHoverScore: '{label} ({strat}) · {score} pts',
      canvasHoverDied: '{label} ({strat}) · Eliminated (0 E)',
      canvasHoverEnergy: '{label} ({strat}) · Energy {energy}/{max} · {score} pts',

      // Results header & buttons
      resultsTitle: 'Post-Match Analysis',
      resultsMetaEco: '{mode} · {init} → {final} alive (Cap {cap}) · Upkeep {upkeep}/play · {rounds} gen × {sub} plays · Seed #{seed}',
      resultsMetaTourney: '{mode} · {total} prisoners · {rounds} rounds × {sub} plays · Seed #{seed}',
      btnSaveShare: '🔗 Save & Share',
      btnSaving: '⏳ Saving...',
      btnSavedCopy: '✓ Saved · Copy Link',
      btnReplayArena: '▶ Replay Arena',
      btnRerunSeed: '↻ New Seed',
      btnResultsToConfig: '← New Setup',
      savedMatchIdBadge: 'Match ID: {id}',
      snapshotBadge: 'Snapshot Replay',
      snapshotBadgeTitle: 'Replayed deterministically from saved snapshots without modifying your live library',
      copyUrlTitle: 'Click to copy share link',
      copyHint: 'Copy',

      // Eco Verdict Banner
      ecoRulesChip: 'Start {init} E · ≤{kill} Eliminated · ≥{repro} Reproduces',
      ecoMilestoneExtinct: '{name}: Extinct at Gen {round}',
      ecoVerdictExtinctTitle: 'Total Extinction · Collapsed at Gen {round}',
      ecoVerdictExtinctTragedy: '"{coop}" was drained to extinction by Gen {coopRound}. Without cooperators to exploit, "{defect}" starved in mutual defection and died out by Gen {defectRound}.',
      ecoVerdictExtinctGeneral: 'All personas fell below the {upkeep}/play metabolic cost amid mutual defection, collapsing to zero energy by Gen {round}.',
      ecoVerdictCounterTitle: 'Retaliators Prevail · Defectors Out at Gen {round}',
      ecoVerdictCounterDesc: '{defenders} grew through mutual cooperation while punishing "{defect}" into starvation, eliminating defectors by Gen {round} with {final} survivors.',
      ecoVerdictCollapsingTitle: 'Defector Decay · Collapse Imminent',
      ecoVerdictCollapsingDesc: '"{coop}" went extinct at Gen {coopRound}, leaving {defectCount} "{defect}" burning -{netLoss} E per play in mutual defection (increase max generations to watch total collapse).',
      ecoVerdictThrivingTitle: 'Cooperative Equilibrium · {final} / {cap} Alive',
      ecoVerdictThrivingDesc: 'High cooperation ({coopPct}%) drove steady growth near carrying capacity, led by "{top}" ({share}% share).',
      ecoVerdictCompletedTitle: 'Evolution Complete ({rounds} Gen) · {final} Alive',
      ecoVerdictCompletedDesc: 'Over {rounds} generations ({births} births, {deaths} deaths, peak {peak}), "{top}" finished on top with {topCount} survivors.',
      defendersJoiner: ' & ',
      quoteWrap: '"{text}"',

      // KPIs
      kpiEcoOutcome: 'Ecosystem Outcome',
      kpiEcoDominant: 'Dominant Persona',
      kpiAllDead: '☠ Total Extinction',
      kpiAllDeadSub: 'All energy depleted at Gen {round}',
      kpiDominantSub: '{count} alive ({share}% share) · Avg {energy} E',
      kpiPopEvolution: 'Population Trajectory',
      kpiPopPeakSub: 'Peak {peak} (Gen {round}) · Cap {cap}',
      kpiBirthsDeaths: 'Births & Eliminations',
      kpiBirthsDeathsSub: '{ever} total born · {plays} plays',
      kpiOverallCoop: 'Overall Coop Rate',
      kpiCoopBreakdown: 'C/C {cc}% · C/D {cd}% · D/D {dd}%',
      kpiChampStrat: 'Champion Persona (Top Avg)',
      kpiChampSub: 'Avg {avg} · {perPlay} pts/play',
      kpiMvp: 'Individual MVP',
      kpiMvpSub: 'Total {score} pts · Coop {coop}',
      kpiTotalScale: 'Simulation Scale',
      kpiTotalPlaysUnit: 'plays',
      kpiTotalMatchesSub: '{matches} paired matches',

      // Results tabs & Strategy panels
      resultsTabAria: 'Analysis views',
      tabStrategyTitle: 'Persona Analysis',
      tabStrategyDesc: 'Macro curves, strategy standings & head-to-head matrix',
      tabIndividualTitle: 'Individual Data',
      tabIndividualDesc: 'Linked individual curves, rankings & match logs',
      popChartTitle: 'Population Evolution',
      popChartSub: 'Track surviving counts, extinction milestones, and total population across generations',
      popStyleStacked: 'Stacked Area',
      popStyleLine: 'Lines',
      stratChartEcoTitle: 'Energy & Score Trajectories',
      stratChartEcoSub: 'Average energy of living cohorts (with 0-elimination & 100-reproduction lines) and min–max bands; lines end on extinction',
      stratChartTourneyTitle: 'Persona Score Curves',
      stratChartTourneySub: 'Average score curves with cohort min–max bands; hover to inspect any step',
      metricAvgEnergy: 'Avg Energy',
      metricCurEnergy: 'Energy',
      metricTotalScore: 'Total Score',
      metricAvgPerPlay: 'Avg / Play',
      stratLbEcoTitle: 'Ecosystem Standings',
      stratLbEcoSub: 'Initial vs final population, extinction gen, peak count, births/deaths, and cooperation rate',
      stratLbTourneyTitle: 'Persona Leaderboard',
      stratLbTourneySub: 'Average total score, per-play average, cohort range, and cooperation rate',
      thRank: 'Rank',
      thStrategy: 'Persona',
      thInitFinal: 'Start → End',
      thEcoStatus: 'Status',
      thPeak: 'Peak',
      thBirthDeath: 'Birth / Death',
      thFinalEnergy: 'End Energy',
      thCoopRate: 'Coop Rate',
      thOutcomeDist: 'Outcome Mix',
      thCount: 'Count',
      thAvgTotal: 'Avg Total',
      thAvgPlay: 'Avg / Play',
      thRange: 'Cohort Range (Low ~ High)',
      statusAlivePct: 'Alive {pct}%',
      statusExtinctAt: 'Extinct G{round}',
      avgPerPlayTooltip: 'Avg {val} pts/play',
      outcomeUnit: '{label}: {count}',

      // H2H
      h2hTitle: 'Head-to-Head Matrix & Drill-Down',
      h2hSub: 'Row = Subject persona, Column = Opponent. Cells show row avg/play (opponent below). Click any cell to inspect rounds.',
      h2hCorner: 'Row \\ Opp',
      h2hCellTitle: 'Click to inspect {row} vs {col}',
      h2hEmptyHint: 'Click any cell in the matrix on the left to inspect matchups.',
      h2hNoMatches: 'These two personas did not meet directly in this simulation.',
      h2hMatchCount: '{matches} matches · {plays} plays',
      h2hAvgCompare: 'Avg Score / Play',
      h2hCoopCompare: 'Cooperation Rate',
      h2hDominant: 'Dominant Outcome',
      h2hPillCC: 'Win-Win (C/C)',
      h2hPillDC: 'Exploit (D/C)',
      h2hPillCD: 'Suckered (C/D)',
      h2hPillDD: 'Mutual D (D/D)',
      h2hPickerLabel: 'Sample Match Log:',
      h2hOptionText: 'Round {round} · {pRow} ({sRow}) vs {pCol} ({sCol})',
      h2hOptionTextEco: 'Gen {round} · {pRow} ({sRow}) vs {pCol} ({sCol})',

      // Individual tab
      indChartTitle: 'Individual Trajectory',
      indLegendAria: 'Outcome segment color legend',
      btnClearPin: '✕ Unpin',
      btnClearPinTitle: 'Clear pinned round',
      indScopeAll: 'All',
      indScopeOnly: 'Selected',
      btnChartExpand: '↕ Expand',
      btnChartCompact: '↕ Compact',
      btnChartExpandTitle: 'Toggle chart height',
      indLbTitle: 'Individual Leaderboard',
      indLbSub: 'Click any row to track',
      indLbFilterAria: 'Filter individual leaderboard by persona',
      optAllPersonas: 'All Personas',
      indHistTitle: 'Individual Match History',
      indHistSub: 'Hover to spotlight curve · Click a row for move-by-move log',
      btnPrevRankTitle: 'Previous rank',
      btnNextRankTitle: 'Next rank',
      indOppFilterAria: 'Filter by opponent persona',
      optAllOpponents: 'All Opponents',
      optOpponentPrefix: 'vs {name}',
      indOutcomeFilterAria: 'Filter by match outcome',
      optAllOutcomes: 'All Outcomes',
      btnExpandAll: 'Expand All',
      btnCollapseAll: 'Collapse All',
      indTrackAlive: 'Alive · {energy} E',
      indTrackDied: 'Out Gen {round}',
      indTrackScore: '{score} pts',
      thPrisoner: 'Prisoner',
      thStatus: 'Status',
      thEnergy: 'Energy',
      thRepro: 'Births',
      thMatches: 'Mix',
      thTotalScore: 'Score',
      thAvgShort: 'Avg',
      thMatchDist: 'Outcome Mix',
      statusAliveShort: 'Alive',
      statusDiedShort: 'G{round} ☠',
      indRowTitleEco: 'Click to view {label}\'s energy curve & history ({score} total pts)',
      indRowTitleTourney: 'Click to view {label}\'s score curve & history',
      miniDotsTitle: 'Top row = subject moves, bottom row = opponent moves (Green=C/C, Pink/Red=D/C, Amber=D/D, Gray=C/D)',
      ribbonByeTitle: '{prefix} · Bye',
      ribbonMatchTitle: '{prefix} vs {opp} · {outcome} ({s1}:{s2})',
      roundPrefixEco: 'Gen {round}',
      roundPrefixTourney: 'Round {round}',
      roundBadgeEco: 'G{round}',
      roundBadgeTourney: 'R{round}',
      originChild: 'Gen {gen} · from {parent}',
      originFounder: 'Founder',
      lifeSurvived: 'Survived',
      lifeDied: 'Out Gen {round}',
      statEnergy: 'Energy',
      statRepro: 'Offspring',
      statReproTimes: '{n}',
      statTotalScore: 'Score',
      statAvg: 'Avg',
      statCoop: 'Coop',
      careerRibbonLabel: 'Career Ribbon ({count} {unit})',
      indEmptyState: 'No matches match the current filters.',
      byeIsolated: 'Isolated (no opponent available, burning metabolic upkeep)',
      byeNormal: 'Bye round (unpaired)',
      byeRightEco: '{energy} E{died}',
      byeDiedSuffix: ' · ☠ Out',
      byeRightTourney: 'Total {score}',
      ecoBadgeRepro: '✦ Split +{n}',
      ecoBadgeDied: '☠ Out',
      rowDeltaEnergy: '{delta} E',
      rowRemainEnergy: '{energy} E',
      rowAvgShort: 'avg {avg}',
      rowCumScore: 'Sum {score}',
      oppJumpTitle: 'Click to switch to {label}',
      moveStripHeader: 'Play',
      moveTileTitle: 'Play {sub}: {label} chose {move} (+{pts})',

      // Charts Canvas & Tooltips
      chartInitHeader: 'Initial State (Step 0)',
      chartStepHeaderEco: 'Gen {macro} · Play {sub} (Step {step})',
      chartStepHeaderTourney: 'Round {macro} · Play {sub} (Step {step})',
      chartUnitEnergy: '{val} E',
      chartUnitAvg: '{val} /play',
      chartUnitPts: '{val} pts',
      chartAliveInline: ' ({n})',
      chartExtinct: 'Extinct',
      chartUnborn: 'Unborn (split Gen {round})',
      chartEliminatedAt: 'Eliminated at Gen {round}',
      chartNoteBye: '{prefix}: Bye round',
      chartNoteIsolated: '{prefix}: Isolated (upkeep drain)',
      chartOpponentLabel: 'vs {label}',
      chartNoteMatchEco: '● {outcome} ({s1} : {s2} · {delta} E) · Click to pin',
      chartNoteMatchTourney: '● {outcome} ({s1} : {s2} · avg {avg}) · Click to pin',
      bmRepro: '{val} Reproduce',
      bmInit: '{val} Start',
      bmKill: '{val} Eliminate',
      bmWinWin: '3.0 Mutual C',
      bmLoseLose: '1.0 Mutual D',
      chartAxisStart: 'Start',
      chartAxisGen: 'G{n}',
      chartAxisRound: 'R{n}',
      chartCalloutBye: '{prefix} · Bye',
      chartCalloutIsolated: '{prefix} · Isolated',
      chartCalloutEnergyTail: ' ({delta} E)',
      chartCalloutScoreTail: ' (+{pts})',
      popTooltipInit: 'Initial · {alive} Total',
      popTooltipGen: 'Gen {macro} · {alive} / {cap} Alive',
      popTooltipExtinct: '0 (Extinct)',
      popTooltipCount: '{count} ({pct}%)',
      popCapLine: 'Carrying Cap: {cap}',

      // Modals: Create Persona
      createModalTitle: 'Create Custom Persona',
      createModalSub: 'Describe your strategy in plain language. Gemini compiles it into deterministic rules and shares it to the public library.',
      modalCloseAria: 'Close',
      lblAuthor: 'Your Nickname',
      phAuthor: 'e.g. Alex / Joyce',
      lblPersonaName: 'Persona Name',
      phPersonaName: 'e.g. Grudge Holder / Low-HP Berserker',
      lblPersonaPrompt: 'Strategy Description (Natural Language)',
      phPersonaPrompt: 'Describe the opening move, how to react to cooperation or betrayal, cross-round grudges, low-energy desperation moves...',
      promptExamplesLabel: 'Examples:',
      exGrudgeLabel: 'Grudge Holder',
      exLowHpLabel: 'Low-HP Berserker',
      exPeriodicLabel: 'Periodic Backstabber',
      capHistory: '✓ Current match history',
      capMemory: '✓ Cross-round opponent memory',
      capSelfState: '✓ Own energy & career stats',
      capHidden: '✕ Total round count & opponent identity hidden',
      lblInvite: 'Invite Code',
      phInvite: 'Enter the invite code from the host',
      btnCancel: 'Cancel',
      btnCompile: '✨ Compile with Gemini',
      btnCompiling: '⏳ Compiling & auditioning...',
      previewRulesTitle: 'Compiled Deterministic Rules (matched top-to-bottom)',
      previewAuditionTitle: 'Automated Audition (10 plays vs 5 classic personas)',
      chkAutoAddPool: 'Add to Match Pool (6 prisoners) after publishing',
      btnBackEdit: '← Edit & Retry',
      btnPublish: '✓ Publish to Public Library',
      btnPublishing: '⏳ Publishing...',
      ruleDefaultIdx: 'Default',
      ruleDefaultDesc: 'Fallback move when none of the rules above match',
      ruleFallbackLabel: 'Rule {n}',
      probeFirstMove: 'First Move (Stranger)',
      probeRematch: 'Rematch vs Betrayer',
      probeLowEnergy: 'Low Energy (15 E)',
      actC: 'Cooperate (C)',
      actD: 'Defect (D)',
      actCopy: 'Copy opponent\'s last',
      actOpposite: 'Opposite of opponent\'s last',
      actRandom: '{c}% C / {d}% D',
      offlineBannerNoApi: 'Static preview mode: custom persona backend (<code>/prisoner/api</code>) is offline. Run <code>prisoner_api</code> with <code>GEMINI_API_KEY</code> to compile and publish personas.',
      offlineBannerNoKey: 'Backend is online, but <code>GEMINI_API_KEY</code> is not configured in <code>.env</code>. Add a key and restart to enable live compilation.',
      errAuthorRequired: 'Please enter your nickname.',
      errNameRequired: 'Please give your persona a name.',
      errPromptShort: 'Please describe the strategy logic in at least a few words.',
      errCompileFailed: 'Compilation failed (HTTP {status})',
      errCompileGeneric: 'Compilation failed. Please try again.',
      errPublishFailed: 'Publish failed (HTTP {status})',
      errPublishGeneric: 'Publish failed. Please try again.',
      previewTitleFormat: '{name} (by {author})',

      // Modal: Inspect Persona
      inspectModalTitle: 'Persona Strategy Details',
      inspectPromptTitle: 'Original Prompt',
      inspectRulesTitle: 'Deterministic Rules',

      // Modal: Match History
      historyModalTitle: 'Match History & Replay by ID',
      historyModalSub: 'Every saved match stores its exact seed and custom persona snapshots for 100% deterministic replay.',
      lblLoadMatchId: 'Load by Match ID',
      phLoadMatchId: 'Enter Match ID (e.g. k7m9p2x4q) or paste a share link...',
      btnLoadMatch: 'Load Replay',
      btnLoadingMatch: 'Loading...',
      storageTitle: 'Server Storage Capacity (oldest matches FIFO-evicted when full)',
      storageCounts: '{count} / {max} matches',
      storageBytes: 'Using {used} / {max}',
      historyLoading: 'Loading recent matches...',
      historyEmpty: 'No saved matches yet. Finish a simulation and click "🔗 Save & Share" to archive it.',
      historyOffline: 'Cannot reach match storage backend (<code>/prisoner/api/matches</code>).',
      historyAiPill: '✨ AI Report',
      historyCurrentPill: 'Viewing',
      historyCoopRate: 'Coop {pct}%',
      historyEcoStats: '{rounds} gen · {init}→{final}',
      historyTourneyStats: '{total} · {rounds}×{sub}',
      historyParticipantCount: '{n}',
      timeJustNow: 'Just now',
      timeMinAgo: '{n}m ago',
      timeHrAgo: '{n}h ago',

      // Notices & Errors
      closeNoticeAria: 'Dismiss notice',
      noticeCopiedId: 'Share link copied (ID: {id})',
      noticeShareUrl: 'Share link: {url}',
      noticeCopiedShare: 'Share link copied (Match ID: {id})',
      noticeSavedUrl: 'Match saved. Share link: {url}',
      noticeSavedCopied: 'Match saved (ID: {id}) and share link copied!',
      noticeSavedManual: 'Match saved (ID: {id}). Share the URL in your address bar.',
      errSaveMatch: 'Failed to save match. Please try again.',
      errRerunSeed: 'Failed to rerun with a new seed.',
      errStoreNotLoaded: 'Match storage module is not loaded.',
      errEnterMatchId: 'Please enter a valid Match ID.',
      errEnterMatchIdOrUrl: 'Please enter a Match ID or share URL.',
      errIncompleteMatch: 'Server returned incomplete match data.',
      errMatchNotFound: 'Match "{id}" not found (invalid ID or evicted from storage).',
      errLoadMatchFailed: 'Failed to load match "{id}".',
      errLoadThisMatch: 'Failed to load this match.',
      errLoadHistory: 'Failed to load match history.',
      errLoadRetry: 'Could not load match. Please try again.',
      errNetworkApi: 'Cannot connect to backend API. Check that the server is running.',
      errRequestHttp: 'Request failed (HTTP {status})',
      errNoSimToSave: 'No simulation data available to save.',
      errBadReplayConfig: 'Incomplete match config; cannot replay.',
      errNoParticipantsReplay: 'No valid personas in this match; cannot replay.',
      errMissingStrategySnap: 'Strategy "{sid}" is missing a snapshot and not in the library.',
      errNoDigestSim: 'No valid simulation result available to build digest.',

      // AI Commentary Card
      aiTitle: '✨ AI Match Commentary',
      aiBadgeCached: 'Cached · 0 Cost',
      aiBadgePersisted: 'Saved with Match',
      aiSubAutoOn: 'Bilingual AI highlights generate automatically on Analysis. Hover any bullet to spotlight charts below.',
      aiSubAutoOff: 'Auto-commentary is off. Click the button on the right to generate bilingual highlights on demand.',
      aiToggleLabel: 'Auto',
      aiToggleTitle: 'Automatically generate AI commentary when entering Analysis; turn off for manual on-demand generation',
      aiBtnGenerate: '✨ Generate AI Commentary',
      aiBtnGenerating: '⏳ Generating...',
      aiBtnRetry: '↻ Retry',
      aiLoadingText: 'Gemini is analyzing key turning points (generating both Chinese & English)...',
      aiErrorFallback: 'Failed to generate AI commentary. Please try again.',
      aiRateLimitIp: 'The author is using a free API token, so you got rate-limited! (Limit: {limit}/hour)',
      aiHttpError: 'AI commentary failed (HTTP {status})',
      aiHoverHint: 'Hover or focus any bullet to spotlight that phase on the charts below',
      aiSpotlightTitle: 'Hover to spotlight "{label}" on the charts below',
      aiSecOpening: 'Opening',
      aiSecTurning: 'Turning Points',
      aiSecVerdict: 'Final Verdict',
      aiSecHighlight: 'Highlights',
      aiPhaseOpening: 'Opening Phase',
      aiPhaseVerdict: 'Endgame Phase',
      aiLegacyOnlyNote: 'This archived match only has a legacy Chinese commentary.',

      // Match Outcomes
      outcome_mutual_win_label: 'Win-Win',
      outcome_mutual_win_short: 'Win-Win',
      outcome_exploit_label: 'Exploit',
      outcome_exploit_short: 'Exploit',
      outcome_exploit_extreme: 'Total Exploit',
      outcome_mixed_label: 'Mixed',
      outcome_mixed_short: 'Mixed',
      outcome_mutual_burn_label: 'Mutual Burn',
      outcome_mutual_burn_short: 'Burn',
      outcome_exploited_label: 'Exploited',
      outcome_exploited_short: 'Suckered',
      outcome_exploited_extreme: 'Crushed',
    },
  };

  function _normalizeLangCode(raw) {
    const val = String(raw || '').trim().toLowerCase();
    if (!val) return null;
    if (val === 'en' || val.startsWith('en-') || val.startsWith('en_')) return 'en';
    if (val === 'zh' || val.startsWith('zh-') || val.startsWith('zh_')) return 'zh';
    return null;
  }

  function _readLangFromUrl() {
    try {
      const search = global.location && global.location.search;
      if (!search) return null;
      const params = new URLSearchParams(search);
      return _normalizeLangCode(params.get('lang'));
    } catch (_) {
      return null;
    }
  }

  function _detectBrowserLang() {
    try {
      const nav = global.navigator;
      if (!nav) return 'en';
      const langs =
        Array.isArray(nav.languages) && nav.languages.length > 0
          ? nav.languages
          : nav.language
          ? [nav.language]
          : [];
      for (let i = 0; i < langs.length; i++) {
        const code = String(langs[i] || '').trim().toLowerCase();
        if (!code) continue;
        if (code === 'zh' || code.startsWith('zh-') || code.startsWith('zh_')) return 'zh';
        return 'en';
      }
    } catch (_) {
      // ignore navigator failures
    }
    return 'en';
  }

  function _readInitialLang() {
    // 1. Explicit URL parameter (?lang=en / ?lang=zh) always wins
    const urlLang = _readLangFromUrl();
    if (urlLang) return urlLang;

    // 2. Saved user preference in localStorage
    try {
      const saved = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'zh') return saved;
    } catch (_) {
      // ignore storage failures
    }

    // 3. Auto-detect from browser language (zh* -> zh, everything else -> en)
    return _detectBrowserLang();
  }

  function _syncUrlLangIfPresent(lang) {
    try {
      if (!global.location || !global.history || typeof global.history.replaceState !== 'function') {
        return;
      }
      const url = new URL(global.location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.set('lang', lang);
        global.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch (_) {
      // ignore history errors
    }
  }

  let currentLang = _readInitialLang();
  const listeners = new Set();

  function getLang() {
    return currentLang;
  }

  function isEn() {
    return currentLang === 'en';
  }

  function t(key, params) {
    const table = DICT[currentLang] || DICT.zh;
    let str = Object.prototype.hasOwnProperty.call(table, key)
      ? table[key]
      : Object.prototype.hasOwnProperty.call(DICT.zh, key)
      ? DICT.zh[key]
      : key;
    if (params && typeof params === 'object') {
      str = String(str).replace(/\{(\w+)\}/g, (_, k) =>
        params[k] !== undefined && params[k] !== null ? String(params[k]) : ''
      );
    }
    return str;
  }

  function applyDomTranslations(root) {
    const scope = root || global.document;
    if (!scope) return;

    if (global.document && !root) {
      global.document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
      global.document.title = t('pageTitle');
    }

    scope.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    scope.querySelectorAll('[data-i18n-html]').forEach((el) => {
      el.innerHTML = t(el.dataset.i18nHtml);
    });
    scope.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
    });
    scope.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.setAttribute('title', t(el.dataset.i18nTitle));
    });
    scope.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      el.setAttribute('aria-label', t(el.dataset.i18nAria));
    });
    scope.querySelectorAll('[data-lang-btn]').forEach((btn) => {
      const active = btn.dataset.langBtn === currentLang;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function setLang(lang) {
    const next = lang === 'en' ? 'en' : 'zh';
    if (next === currentLang) {
      applyDomTranslations();
      return;
    }
    currentLang = next;
    try {
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, currentLang);
      }
    } catch (_) {
      // ignore
    }
    _syncUrlLangIfPresent(currentLang);
    applyDomTranslations();
    listeners.forEach((fn) => {
      try {
        fn(currentLang);
      } catch (err) {
        if (global.console && global.console.error) {
          global.console.error('I18n listener error:', err);
        }
      }
    });
  }

  function toggleLang() {
    setLang(currentLang === 'zh' ? 'en' : 'zh');
  }

  function onChange(fn) {
    if (typeof fn === 'function') listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // ==================== Domain Localization Helpers ====================
  function getStrategyName(strat) {
    if (!strat) return '';
    if (currentLang === 'en') {
      if (strat.source === 'custom') return strat.name || '';
      return strat.englishName || strat.name || '';
    }
    return strat.name || strat.englishName || '';
  }

  function getStrategyShortName(strat) {
    if (!strat) return '';
    if (currentLang === 'en') {
      if (strat.source === 'custom') return strat.shortName || strat.name || '';
      return strat.englishShortName || strat.englishName || strat.shortName || strat.name || '';
    }
    return strat.shortName || strat.name || '';
  }

  function getStrategyPrefix(strat) {
    if (!strat) return '';
    if (currentLang === 'en') {
      if (strat.source === 'custom') return strat.namePrefix || strat.shortName || strat.name || '';
      return strat.englishPrefix || strat.code || strat.englishShortName || strat.name || '';
    }
    return strat.namePrefix || strat.shortName || strat.name || '';
  }

  function getStrategyTag(strat) {
    if (!strat) return '';
    if (currentLang === 'en') {
      if (strat.source === 'custom') {
        return strat.tag === '社区自创' ? 'Community' : (strat.tag || 'Community');
      }
      return strat.englishTag || strat.tag || '';
    }
    return strat.tag || '';
  }

  function getStrategyDesc(strat) {
    if (!strat) return '';
    if (currentLang === 'en') {
      if (strat.source === 'custom') return strat.description || '';
      return strat.englishDescription || strat.description || '';
    }
    return strat.description || '';
  }

  function getStrategyById(strategyId) {
    const reg = global.PDSim && global.PDSim.strategyRegistry;
    return reg ? reg.get(strategyId) : null;
  }

  function getStrategyNameById(strategyId, fallbackName) {
    const strat = getStrategyById(strategyId);
    if (strat) return getStrategyName(strat);
    return fallbackName || strategyId || '';
  }

  function getPrisonerLabel(prisoner) {
    if (!prisoner) return '';
    const strat = getStrategyById(prisoner.strategyId);
    if (strat && prisoner.strategyIndex !== undefined && prisoner.strategyIndex !== null) {
      return `${getStrategyPrefix(strat)}#${prisoner.strategyIndex}`;
    }
    return prisoner.label || '';
  }

  function getPresetName(preset) {
    if (!preset) return '';
    return currentLang === 'en' ? (preset.englishName || preset.name) : preset.name;
  }

  function getPresetDesc(preset) {
    if (!preset) return '';
    return currentLang === 'en' ? (preset.englishDesc || preset.desc) : preset.desc;
  }

  function getOutcomeLabel(outcomeType, isExtreme) {
    const type = outcomeType || 'mixed';
    if (isExtreme) {
      const extKey = `outcome_${type}_extreme`;
      if (Object.prototype.hasOwnProperty.call(DICT.zh, extKey)) {
        return t(extKey);
      }
    }
    return t(`outcome_${type}_label`);
  }

  function getOutcomeShortLabel(outcomeType) {
    return t(`outcome_${outcomeType || 'mixed'}_short`);
  }

  function formatEcoVerdict(sim) {
    if (!sim || !sim.ecoSummary) {
      return { title: '', narrative: '' };
    }
    const es = sim.ecoSummary;
    const eco = sim.config.eco;
    const byId = new Map((sim.strategyLeaderboard || []).map((s) => [s.strategyId, s]));
    const coop = byId.get('always_cooperate');
    const defect = byId.get('always_defect');
    const tft = byId.get('tit_for_tat');
    const grim = byId.get('grim_trigger');
    const top = (sim.strategyLeaderboard || [])[0];
    const coopName = getStrategyNameById('always_cooperate', '永远合作');
    const defectName = getStrategyNameById('always_defect', '永远背叛');
    const topName = top ? getStrategyNameById(top.strategyId, top.name) : '';

    if (es.verdictType === 'extinction') {
      const title = t('ecoVerdictExtinctTitle', { round: es.extinctionMacroRound });
      const isTragedy =
        coop &&
        defect &&
        coop.extinctMacroRound !== null &&
        defect.extinctMacroRound !== null &&
        coop.extinctMacroRound <= defect.extinctMacroRound;
      const narrative = isTragedy
        ? t('ecoVerdictExtinctTragedy', {
            coop: coopName,
            coopRound: coop.extinctMacroRound,
            defect: defectName,
            defectRound: defect.extinctMacroRound,
          })
        : t('ecoVerdictExtinctGeneral', {
            upkeep: eco.upkeepCost.toFixed(1),
            round: es.extinctionMacroRound,
          });
      return { title, narrative };
    }

    if (es.verdictType === 'counter_win' && defect) {
      const defenders = [tft, grim]
        .filter((s) => s && s.survived)
        .map((s) => t('quoteWrap', { text: getStrategyNameById(s.strategyId, s.name) }))
        .join(t('defendersJoiner'));
      return {
        title: t('ecoVerdictCounterTitle', { round: defect.extinctMacroRound }),
        narrative: t('ecoVerdictCounterDesc', {
          defenders,
          defect: defectName,
          round: defect.extinctMacroRound,
          final: es.finalPopulation,
        }),
      };
    }

    if (es.verdictType === 'collapsing' && coop && defect) {
      return {
        title: t('ecoVerdictCollapsingTitle'),
        narrative: t('ecoVerdictCollapsingDesc', {
          coop: coopName,
          coopRound: coop.extinctMacroRound,
          defectCount: defect.finalCount,
          defect: defectName,
          netLoss: (eco.upkeepCost - 1).toFixed(1),
        }),
      };
    }

    if (es.verdictType === 'thriving' && top) {
      return {
        title: t('ecoVerdictThrivingTitle', {
          final: es.finalPopulation,
          cap: eco.maxPopulation,
        }),
        narrative: t('ecoVerdictThrivingDesc', {
          coopPct: ((sim.summary ? sim.summary.overallCoopRate : 0) * 100).toFixed(1),
          top: topName,
          share: (top.finalShare * 100).toFixed(0),
        }),
      };
    }

    return {
      title: t('ecoVerdictCompletedTitle', {
        rounds: es.executedMacroRounds,
        final: es.finalPopulation,
      }),
      narrative: t('ecoVerdictCompletedDesc', {
        rounds: es.executedMacroRounds,
        births: es.totalBirths,
        deaths: es.totalDeaths,
        peak: es.peakPopulation,
        top: topName,
        topCount: top ? top.finalCount : 0,
      }),
    };
  }

  global.PDSim = global.PDSim || {};
  global.PDSim.I18n = {
    getLang,
    setLang,
    toggleLang,
    isEn,
    t,
    onChange,
    applyDomTranslations,
    getStrategyName,
    getStrategyShortName,
    getStrategyPrefix,
    getStrategyTag,
    getStrategyDesc,
    getStrategyNameById,
    getPrisonerLabel,
    getPresetName,
    getPresetDesc,
    getOutcomeLabel,
    getOutcomeShortLabel,
    formatEcoVerdict,
  };
})(window);
