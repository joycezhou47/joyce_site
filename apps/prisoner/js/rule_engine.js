/**
 * Safe Deterministic Strategy Blueprint Evaluator (v1)
 *
 * Evaluates structured JSON rule blueprints compiled by Gemini from natural language.
 * Zero eval(), zero new Function(), bounded O(rules) execution, 100% deterministic via ctx.rng().
 *
 * Supported v1 observables:
 *  - Current match: subRound, isFirstSubRound, oppLastMove, oppPrevMove, myLastMove,
 *    oppFirstMove, oppDefectsInMatch, oppCoopsInMatch, oppDefectRateInMatch,
 *    oppConsecutiveDefects, oppConsecutiveCoops, myDefectsInMatch,
 *    myConsecutiveDefects, myConsecutiveCoops
 *  - Cross-round opponent memory: hasMetOpponentBefore, oppPastMatches, oppPastDefects,
 *    oppPastCoops, oppTotalDefects, oppTotalDefectRate, oppEverDefectedMe,
 *    oppLastMatchLastMove
 *  - Self & Eco state: macroRound, isEco, myEnergy, myScore, myTotalPlays,
 *    myTotalDefectsReceived, myTotalDefectRateReceived, myAgeMacroRounds
 */
(function (global) {
  'use strict';

  const { MOVE } = global.PDSim;

  function countTrailing(arr, move) {
    let c = 0;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] === move) c++;
      else break;
    }
    return c;
  }

  function extractObservables(ctx) {
    const myH = ctx.myHistory || [];
    const oppH = ctx.opponentHistory || [];
    const oppMem = ctx.opponentMemory || {};
    const self = ctx.selfState || {};

    let oppDefectsInMatch = 0;
    let oppCoopsInMatch = 0;
    for (let i = 0; i < oppH.length; i++) {
      if (oppH[i] === MOVE.DEFECT) oppDefectsInMatch++;
      else oppCoopsInMatch++;
    }

    let myDefectsInMatch = 0;
    for (let i = 0; i < myH.length; i++) {
      if (myH[i] === MOVE.DEFECT) myDefectsInMatch++;
    }

    const pastDefects = oppMem.pastOppDefects || 0;
    const pastCoops = oppMem.pastOppCoops || 0;
    const totalOppDefects = pastDefects + oppDefectsInMatch;
    const totalOppPlays = (oppMem.pastPlaysCount || 0) + oppH.length;

    const myTotalDefectsReceived = self.totalDefectsReceived || 0;
    const myTotalPlays = self.totalPlays || 0;

    return {
      // Current match
      subRound: ctx.subRound || 1,
      isFirstSubRound: (ctx.subRound || 1) === 1,
      oppLastMove: oppH.length > 0 ? oppH[oppH.length - 1] : null,
      oppPrevMove: oppH.length > 1 ? oppH[oppH.length - 2] : null,
      myLastMove: myH.length > 0 ? myH[myH.length - 1] : null,
      oppFirstMove: oppH.length > 0 ? oppH[0] : null,
      oppDefectsInMatch,
      oppCoopsInMatch,
      oppDefectRateInMatch: oppH.length > 0 ? oppDefectsInMatch / oppH.length : 0,
      oppConsecutiveDefects: countTrailing(oppH, MOVE.DEFECT),
      oppConsecutiveCoops: countTrailing(oppH, MOVE.COOPERATE),
      myDefectsInMatch,
      myConsecutiveDefects: countTrailing(myH, MOVE.DEFECT),
      myConsecutiveCoops: countTrailing(myH, MOVE.COOPERATE),

      // Cross-round opponent memory
      hasMetOpponentBefore: Boolean(oppMem.hasMetBefore),
      oppPastMatches: oppMem.pastMatchesCount || 0,
      oppPastDefects: pastDefects,
      oppPastCoops: pastCoops,
      oppTotalDefects: totalOppDefects,
      oppTotalDefectRate: totalOppPlays > 0 ? totalOppDefects / totalOppPlays : 0,
      oppEverDefectedMe: Boolean(oppMem.everDefectedMe),
      oppLastMatchLastMove: oppMem.lastMatchLastOppMove || null,

      // Self & Eco state
      macroRound: ctx.macroRound || 1,
      isEco: Boolean(self.isEco),
      myEnergy: typeof self.energy === 'number' ? self.energy : null,
      myScore: self.score || 0,
      myTotalPlays,
      myTotalDefectsReceived,
      myTotalDefectRateReceived: myTotalPlays > 0 ? myTotalDefectsReceived / myTotalPlays : 0,
      myAgeMacroRounds: self.ageMacroRounds || 1,
    };
  }

  function evaluateCondition(cond, obs, depth) {
    if (!cond || typeof cond !== 'object' || depth > 8) return false;
    if (cond.always === true) return true;

    if (Array.isArray(cond.all)) {
      if (cond.all.length === 0) return true;
      for (let i = 0; i < cond.all.length; i++) {
        if (!evaluateCondition(cond.all[i], obs, depth + 1)) return false;
      }
      return true;
    }

    if (Array.isArray(cond.any)) {
      if (cond.any.length === 0) return false;
      for (let i = 0; i < cond.any.length; i++) {
        if (evaluateCondition(cond.any[i], obs, depth + 1)) return true;
      }
      return false;
    }

    if (cond.not && typeof cond.not === 'object') {
      return !evaluateCondition(cond.not, obs, depth + 1);
    }

    const field = cond.field;
    if (!field || !(field in obs)) return false;

    const actual = obs[field];
    const target = cond.value;
    const op = cond.op;

    if (op === '==') return actual === target;
    if (op === '!=') return actual !== target;

    if (typeof actual !== 'number' || typeof target !== 'number') {
      return false;
    }

    if (op === '>') return actual > target;
    if (op === '>=') return actual >= target;
    if (op === '<') return actual < target;
    if (op === '<=') return actual <= target;
    if (op === 'mod_eq') {
      const mod = Number(cond.mod);
      if (!Number.isFinite(mod) || mod <= 0) return false;
      return actual % mod === target;
    }

    return false;
  }

  function resolveAction(action, obs, rng) {
    if (!action || typeof action !== 'object') return MOVE.COOPERATE;
    switch (action.type) {
      case 'C':
        return MOVE.COOPERATE;
      case 'D':
        return MOVE.DEFECT;
      case 'COPY_OPP_LAST': {
        if (obs.oppLastMove === MOVE.DEFECT) return MOVE.DEFECT;
        if (obs.oppLastMove === MOVE.COOPERATE) return MOVE.COOPERATE;
        return action.fallback === 'D' ? MOVE.DEFECT : MOVE.COOPERATE;
      }
      case 'OPPOSITE_OPP_LAST': {
        if (obs.oppLastMove === MOVE.DEFECT) return MOVE.COOPERATE;
        if (obs.oppLastMove === MOVE.COOPERATE) return MOVE.DEFECT;
        return action.fallback === 'D' ? MOVE.DEFECT : MOVE.COOPERATE;
      }
      case 'RANDOM': {
        const p = typeof action.coopProb === 'number' ? Math.max(0, Math.min(1, action.coopProb)) : 0.5;
        return rng() < p ? MOVE.COOPERATE : MOVE.DEFECT;
      }
      default:
        return MOVE.COOPERATE;
    }
  }

  /**
   * Compile a validated JSON blueprint into a pure decide(ctx) => 'C' | 'D' function.
   */
  function compileBlueprint(blueprint) {
    const rules = Array.isArray(blueprint && blueprint.rules) ? blueprint.rules : [];
    const defaultAction = (blueprint && blueprint.defaultAction) || { type: 'C' };

    return function decide(ctx) {
      const obs = extractObservables(ctx);
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (rule && evaluateCondition(rule.when, obs, 0)) {
          return resolveAction(rule.action, obs, ctx.rng);
        }
      }
      return resolveAction(defaultAction, obs, ctx.rng);
    };
  }

  /**
   * Format a blueprint's action into concise localized text for UI display.
   */
  function formatActionLabel(action) {
    const I18n = global.PDSim && global.PDSim.I18n;
    const t = I18n ? I18n.t : (k) => k;
    if (!action || typeof action !== 'object') return I18n ? t('actC') : '合作 (C)';
    switch (action.type) {
      case 'C':
        return I18n ? t('actC') : '合作 (C)';
      case 'D':
        return I18n ? t('actD') : '背叛 (D)';
      case 'COPY_OPP_LAST':
        return I18n ? t('actCopy') : '模仿对手上一手';
      case 'OPPOSITE_OPP_LAST':
        return I18n ? t('actOpposite') : '与对手上一手相反';
      case 'RANDOM': {
        const pct = Math.round(Math.max(0, Math.min(1, Number(action.coopProb ?? 0.5))) * 100);
        return I18n ? t('actRandom', { c: pct, d: 100 - pct }) : `${pct}% 合作 / ${100 - pct}% 背叛`;
      }
      default:
        return I18n ? t('actC') : '合作 (C)';
    }
  }

  /**
   * Convert a stored custom persona record from the backend into a StrategyRegistry entry.
   */
  function createCustomStrategyEntry(record) {
    const bp = record.blueprint || {};
    const name = record.name || bp.name || '未命名人格';
    const shortName = name.length > 6 ? name.slice(0, 6) : name;
    return {
      id: record.id,
      name,
      englishName: 'Custom',
      shortName,
      namePrefix: shortName,
      code: 'USER',
      source: 'custom',
      author: record.author || '匿名',
      tag: record.tag || bp.tag || '社区自创',
      description: record.summary || bp.summary || record.prompt || '',
      prompt: record.prompt || '',
      blueprint: bp,
      createdAt: record.createdAt || null,
      decide: compileBlueprint(bp),
    };
  }

  global.PDSim = global.PDSim || {};
  global.PDSim.compileBlueprint = compileBlueprint;
  global.PDSim.formatActionLabel = formatActionLabel;
  global.PDSim.createCustomStrategyEntry = createCustomStrategyEntry;
})(window);
