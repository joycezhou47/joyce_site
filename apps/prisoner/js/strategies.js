/**
 * Strategy Registry & Seeded PRNG for Prisoner's Dilemma Simulator
 *
 * Designed for future extensibility:
 * - Each strategy implements decide(ctx) => 'C' | 'D'
 * - ctx includes { myHistory, opponentHistory, subRound, macroRound, myId, opponentId, rng }
 *   so future strategies (e.g., remembering specific opponents or custom user-defined rules)
 *   can be registered without changing the simulation engine.
 */
(function (global) {
  'use strict';

  const MOVE = Object.freeze({
    COOPERATE: 'C',
    DEFECT: 'D',
  });

  const DEFAULT_PAYOFF_MATRIX = Object.freeze({
    CC: [3, 3],
    DD: [1, 1],
    DC: [5, 0],
    CD: [0, 5],
  });

  /**
   * Non-zero-sum match outcome taxonomy (5 tiers) based on per-round average payoff
   * under the classic 5/0 matrix (3.0 = mutual cooperation, 1.0 = mutual defection).
   */
  const MATCH_OUTCOMES = Object.freeze({
    mutual_win: Object.freeze({
      id: 'mutual_win',
      label: '共赢',
      shortLabel: '共赢',
      color: '#38e2b5',
      bgSoft: 'rgba(56, 226, 181, 0.14)',
      order: 0,
    }),
    exploit: Object.freeze({
      id: 'exploit',
      label: '掠夺收割',
      shortLabel: '收割',
      extremeLabel: '完美收割',
      color: '#e879f9',
      bgSoft: 'rgba(232, 121, 249, 0.14)',
      order: 1,
    }),
    mixed: Object.freeze({
      id: 'mixed',
      label: '混乱拉锯',
      shortLabel: '拉锯',
      color: '#58b4ff',
      bgSoft: 'rgba(88, 180, 255, 0.14)',
      order: 2,
    }),
    mutual_burn: Object.freeze({
      id: 'mutual_burn',
      label: '两败俱伤',
      shortLabel: '互撕',
      color: '#f5b942',
      bgSoft: 'rgba(245, 185, 66, 0.14)',
      order: 3,
    }),
    exploited: Object.freeze({
      id: 'exploited',
      label: '惨遭收割',
      shortLabel: '被割',
      extremeLabel: '单方屠杀',
      color: '#ff5c6c',
      bgSoft: 'rgba(255, 92, 108, 0.14)',
      order: 4,
    }),
  });

  const MATCH_OUTCOME_ORDER = Object.freeze([
    'mutual_win',
    'exploit',
    'mixed',
    'mutual_burn',
    'exploited',
  ]);

  function createEmptyOutcomeCounts() {
    return {
      mutual_win: 0,
      exploit: 0,
      mixed: 0,
      mutual_burn: 0,
      exploited: 0,
    };
  }

  function classifyMatchOutcome(myScore, oppScore, numSubRounds) {
    const n = Math.max(1, numSubRounds);
    const myAvg = myScore / n;
    const oppAvg = oppScore / n;
    const diff = myAvg - oppAvg;

    if (myAvg >= 2.5 && oppAvg >= 2.5) {
      return {
        type: 'mutual_win',
        label: MATCH_OUTCOMES.mutual_win.label,
        isExtreme: false,
        myAvg,
        oppAvg,
      };
    }
    if (myAvg >= 2.2 && diff >= 0.8) {
      const isExtreme = myAvg >= 3.5 && oppAvg <= 0.5;
      return {
        type: 'exploit',
        label: isExtreme ? MATCH_OUTCOMES.exploit.extremeLabel : MATCH_OUTCOMES.exploit.label,
        isExtreme,
        myAvg,
        oppAvg,
      };
    }
    if (oppAvg >= 2.2 && -diff >= 0.8) {
      const isExtreme = myAvg <= 0.5 && oppAvg >= 3.5;
      return {
        type: 'exploited',
        label: isExtreme ? MATCH_OUTCOMES.exploited.extremeLabel : MATCH_OUTCOMES.exploited.label,
        isExtreme,
        myAvg,
        oppAvg,
      };
    }
    if (myAvg < 2.2 && oppAvg < 2.2) {
      return {
        type: 'mutual_burn',
        label: MATCH_OUTCOMES.mutual_burn.label,
        isExtreme: false,
        myAvg,
        oppAvg,
      };
    }
    return {
      type: 'mixed',
      label: MATCH_OUTCOMES.mixed.label,
      isExtreme: false,
      myAvg,
      oppAvg,
    };
  }

  /**
   * Mulberry32 deterministic PRNG so experiments are reproducible by seed.
   */
  function createRng(seed) {
    let a = (seed >>> 0) || 1;
    return function nextRandom() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const MATCH_PALETTE = Object.freeze([
    { color: '#38e2b5', soft: 'rgba(56, 226, 181, 0.14)' },
    { color: '#ff5c6c', soft: 'rgba(255, 92, 108, 0.14)' },
    { color: '#58b4ff', soft: 'rgba(88, 180, 255, 0.14)' },
    { color: '#f5b942', soft: 'rgba(245, 185, 66, 0.14)' },
    { color: '#c084fc', soft: 'rgba(192, 132, 252, 0.14)' },
    { color: '#22d3ee', soft: 'rgba(34, 211, 238, 0.14)' },
    { color: '#fb923c', soft: 'rgba(251, 146, 60, 0.14)' },
    { color: '#f472b6', soft: 'rgba(244, 114, 182, 0.14)' },
    { color: '#a3e635', soft: 'rgba(163, 230, 53, 0.14)' },
    { color: '#818cf8', soft: 'rgba(129, 140, 248, 0.14)' },
    { color: '#2dd4bf', soft: 'rgba(45, 212, 191, 0.14)' },
    { color: '#facc15', soft: 'rgba(250, 204, 21, 0.14)' },
  ]);

  class StrategyRegistry {
    constructor() {
      this._strategies = new Map();
    }

    register(strategy) {
      if (!strategy || !strategy.id || typeof strategy.decide !== 'function') {
        throw new Error('Strategy must define an id and a decide(ctx) function.');
      }
      const fallback = MATCH_PALETTE[this._strategies.size % MATCH_PALETTE.length];
      this._strategies.set(strategy.id, {
        source: 'builtin', // 'builtin' | 'custom'
        author: null,
        color: fallback.color,
        colorSoft: fallback.soft,
        ...strategy,
      });
      return this;
    }

    setMatchColor(id, color, colorSoft) {
      const strat = this._strategies.get(id);
      if (!strat) return;
      strat.color = color;
      strat.colorSoft = colorSoft || 'rgba(148, 163, 184, 0.16)';
    }

    get(id) {
      return this._strategies.get(id) || null;
    }

    getAll() {
      return Array.from(this._strategies.values());
    }
  }

  const registry = new StrategyRegistry();

  registry
    .register({
      id: 'always_cooperate',
      name: '永远合作',
      englishName: 'Always Cooperate',
      shortName: '合作者',
      englishShortName: 'Cooperator',
      namePrefix: '合作',
      englishPrefix: 'Coop',
      code: 'ALL-C',
      color: '#38e2b5',
      colorSoft: 'rgba(56, 226, 181, 0.14)',
      tag: '纯粹善意',
      englishTag: 'Pure Trust',
      description: '无条件信任对手，无论发生什么，每一回合都选择合作。',
      englishDescription: 'Unconditionally trusts every opponent and chooses Cooperate on every single play.',
      decide() {
        return MOVE.COOPERATE;
      },
    })
    .register({
      id: 'always_defect',
      name: '永远背叛',
      englishName: 'Always Defect',
      shortName: '背叛者',
      englishShortName: 'Defector',
      namePrefix: '背叛',
      englishPrefix: 'Defect',
      code: 'ALL-D',
      color: '#ff5c6c',
      colorSoft: 'rgba(255, 92, 108, 0.14)',
      tag: '冷血掠夺',
      englishTag: 'Relentless',
      description: '永远把自身短期利益放在首位，无论对方如何，始终选择背叛。',
      englishDescription: 'Always puts short-term gain first and chooses Defect no matter what the opponent does.',
      decide() {
        return MOVE.DEFECT;
      },
    })
    .register({
      id: 'tit_for_tat',
      name: '以牙还牙',
      englishName: 'Tit-for-Tat',
      shortName: '以牙还牙',
      englishShortName: 'Tit-for-Tat',
      namePrefix: '以牙还牙',
      englishPrefix: 'TFT',
      code: 'TFT',
      color: '#58b4ff',
      colorSoft: 'rgba(88, 180, 255, 0.14)',
      tag: '镜像反制',
      englishTag: 'Reciprocal',
      description: '首回合善意合作，之后完全模仿当前对手上一回合的行为。',
      englishDescription: 'Starts by cooperating, then mirrors the current opponent\'s exact previous move.',
      decide(ctx) {
        if (ctx.opponentHistory.length === 0) {
          return MOVE.COOPERATE;
        }
        return ctx.opponentHistory[ctx.opponentHistory.length - 1];
      },
    })
    .register({
      id: 'grim_trigger',
      name: '冷酷触发',
      englishName: 'Grim Trigger',
      shortName: '冷酷触发',
      englishShortName: 'Grim Trigger',
      namePrefix: '冷酷',
      englishPrefix: 'Grim',
      code: 'GRIM',
      color: '#f5b942',
      colorSoft: 'rgba(245, 185, 66, 0.14)',
      tag: '绝不原谅',
      englishTag: 'Unforgiving',
      description: '初始选择合作，一旦当前对手出现过哪怕一次背叛，此后对其永远背叛。',
      englishDescription: 'Starts by cooperating, but defects permanently for the rest of the match after a single betrayal.',
      decide(ctx) {
        if (ctx.opponentHistory.includes(MOVE.DEFECT)) {
          return MOVE.DEFECT;
        }
        return MOVE.COOPERATE;
      },
    })
    .register({
      id: 'random',
      name: '随机应变',
      englishName: 'Random',
      shortName: '随机派',
      englishShortName: 'Random',
      namePrefix: '随机',
      englishPrefix: 'Rand',
      code: 'RAND',
      color: '#c084fc',
      colorSoft: 'rgba(192, 132, 252, 0.14)',
      tag: '混沌博弈',
      englishTag: 'Chaotic',
      description: '每回合以 50% / 50% 的概率随机选择合作或背叛，不可预测。',
      englishDescription: 'Flips a fair 50/50 coin every play to pick Cooperate or Defect unpredictably.',
      decide(ctx) {
        return ctx.rng() < 0.5 ? MOVE.COOPERATE : MOVE.DEFECT;
      },
    });

  const DEFAULT_ECO_CONFIG = Object.freeze({
    initialEnergy: 50,
    upkeepCost: 2.0,
    killThreshold: 0,
    reproThreshold: 100,
    maxPopulation: 80,
  });

  const PRESETS = [
    {
      id: 'eco_ecosystem',
      name: '五族生态演替',
      englishName: '5-Clan Ecosystem',
      isEco: true,
      desc: '五种经典人格同场生存竞争，观察自然选择下的淘汰、反制与繁衍',
      englishDesc: 'All 5 classic personas compete for survival—watch elimination, retaliation, and reproduction.',
      mode: 'eco_evolution',
      macroRounds: 65,
      subRounds: 10,
      eco: {
        upkeepCost: 2.0,
        maxPopulation: 90,
      },
      counts: {
        always_cooperate: 6,
        always_defect: 6,
        tit_for_tat: 6,
        grim_trigger: 6,
        random: 6,
      },
    },
    {
      id: 'eco_tragedy',
      name: '公地悲剧',
      englishName: 'Tragedy of Commons',
      isEco: true,
      desc: '仅纯善合作者 vs 背叛者：背叛者榨干合作者后陷入内耗，全员团灭',
      englishDesc: 'Pure cooperators vs defectors: defectors drain cooperators, then starve in mutual betrayal.',
      mode: 'eco_evolution',
      macroRounds: 50,
      subRounds: 6,
      eco: {
        upkeepCost: 2.0,
        maxPopulation: 80,
      },
      counts: {
        always_cooperate: 14,
        always_defect: 6,
        tit_for_tat: 0,
        grim_trigger: 0,
        random: 0,
      },
    },
    {
      id: 'eco_tft_counter',
      name: '以牙还牙反制',
      englishName: 'TFT Counterstrike',
      isEco: true,
      desc: '引入以牙还牙后，合作红利与精准报复彻底饿死背叛者',
      englishDesc: 'Tit-for-Tat combines cooperative growth with sharp retaliation to starve out defectors.',
      mode: 'eco_evolution',
      macroRounds: 60,
      subRounds: 10,
      eco: {
        upkeepCost: 2.0,
        maxPopulation: 80,
      },
      counts: {
        always_cooperate: 4,
        always_defect: 8,
        tit_for_tat: 12,
        grim_trigger: 0,
        random: 0,
      },
    },
    {
      id: 'balanced',
      name: '均衡混战',
      englishName: 'Balanced Mix',
      desc: '五种人格各 4 人，全员循环赛公平检验综合战力',
      englishDesc: '4 prisoners of each classic persona in a full round-robin benchmark.',
      mode: 'round_robin',
      macroRounds: 15,
      subRounds: 10,
      counts: {
        always_cooperate: 4,
        always_defect: 4,
        tit_for_tat: 4,
        grim_trigger: 4,
        random: 4,
      },
    },
    {
      id: 'nice_world',
      name: '善意社会',
      englishName: 'Kind Society',
      desc: '合作者与反制者占主导，混入少数背叛者',
      englishDesc: 'Cooperators and reciprocators dominate, with a few defectors mixed in.',
      mode: 'random_matching',
      macroRounds: 18,
      subRounds: 8,
      counts: {
        always_cooperate: 8,
        always_defect: 2,
        tit_for_tat: 6,
        grim_trigger: 4,
        random: 2,
      },
    },
    {
      id: 'dark_forest',
      name: '黑暗森林',
      englishName: 'Dark Forest',
      desc: '半数以上都是背叛者，善意策略能否突围？',
      englishDesc: 'Over half the pool are defectors—can cooperative strategies break through?',
      mode: 'random_matching',
      macroRounds: 20,
      subRounds: 6,
      counts: {
        always_cooperate: 2,
        always_defect: 12,
        tit_for_tat: 4,
        grim_trigger: 4,
        random: 2,
      },
    },
    {
      id: 'titans',
      name: '三强争霸',
      englishName: 'Clash of Titans',
      desc: '背叛、以牙还牙、冷酷触发正面硬刚',
      englishDesc: 'Always Defect, Tit-for-Tat, and Grim Trigger face off head-to-head.',
      mode: 'round_robin',
      macroRounds: 15,
      subRounds: 12,
      counts: {
        always_cooperate: 0,
        always_defect: 6,
        tit_for_tat: 7,
        grim_trigger: 7,
        random: 0,
      },
    },
    {
      id: 'mega_pool',
      name: '百人角斗场',
      englishName: 'Grand Arena (50)',
      desc: '50 人大池子随机匹配，检验大数定律',
      englishDesc: '50-prisoner random matching pool testing large-sample game dynamics.',
      mode: 'random_matching',
      macroRounds: 25,
      subRounds: 6,
      counts: {
        always_cooperate: 10,
        always_defect: 10,
        tit_for_tat: 10,
        grim_trigger: 10,
        random: 10,
      },
    },
  ];

  global.PDSim = global.PDSim || {};
  global.PDSim.MOVE = MOVE;
  global.PDSim.DEFAULT_PAYOFF_MATRIX = DEFAULT_PAYOFF_MATRIX;
  global.PDSim.DEFAULT_ECO_CONFIG = DEFAULT_ECO_CONFIG;
  global.PDSim.MATCH_OUTCOMES = MATCH_OUTCOMES;
  global.PDSim.MATCH_OUTCOME_ORDER = MATCH_OUTCOME_ORDER;
  global.PDSim.createEmptyOutcomeCounts = createEmptyOutcomeCounts;
  global.PDSim.classifyMatchOutcome = classifyMatchOutcome;
  global.PDSim.createRng = createRng;
  global.PDSim.MATCH_PALETTE = MATCH_PALETTE;
  global.PDSim.StrategyRegistry = StrategyRegistry;
  global.PDSim.strategyRegistry = registry;
  global.PDSim.PRESETS = PRESETS;
})(window);
