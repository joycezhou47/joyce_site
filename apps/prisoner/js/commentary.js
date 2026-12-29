/**
 * P1: On-Demand AI Post-Match Commentary Module
 * Exposes window.PDSim.Commentary:
 * - buildDigest(sim): compresses a full simulation into a ~1-2KB structured narrative digest
 * - requestCommentary({ digest, matchId, forceRegenerate, inviteCode }): calls POST /commentary
 * - renderCard(container, options): XSS-safe DOM renderer (zero innerHTML for LLM text)
 */
(function (global) {
  'use strict';

  const PDSim = global.PDSim || {};
  const { strategyRegistry } = PDSim;
  const API_BASE = (global.PRISONER_API_BASE || './api').replace(/\/+$/, '');
  const AUTO_COMMENTARY_STORAGE_KEY = 'pd_auto_commentary';

  function getAutoCommentaryEnabled() {
    try {
      const saved = global.localStorage && global.localStorage.getItem(AUTO_COMMENTARY_STORAGE_KEY);
      if (saved === 'false') return false;
      return true;
    } catch (_) {
      return true;
    }
  }

  function setAutoCommentaryEnabled(enabled) {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(AUTO_COMMENTARY_STORAGE_KEY, enabled ? 'true' : 'false');
      }
    } catch (_) {
      // Ignore storage quota/privacy mode failures
    }
  }

  function round1(n) {
    return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
  }

  function round2(n) {
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  }

  function round3(n) {
    return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
  }

  function _phaseCoopRates(sim) {
    const overall = round3(sim.summary ? sim.summary.overallCoopRate : 0);
    const frames = Array.isArray(sim.frames) ? sim.frames : [];
    if (frames.length < 3) {
      return { overall, early: overall, late: overall };
    }

    const coopMoves = (o) => (o ? (o.CC || 0) * 2 + (o.CD || 0) : 0);
    const totalMoves = (o) => (o ? ((o.CC || 0) + (o.CD || 0) + (o.DD || 0)) * 2 : 0);

    const earlyIdx = Math.max(0, Math.floor(frames.length / 3) - 1);
    const lateStartIdx = Math.max(0, Math.floor((frames.length * 2) / 3) - 1);
    const lastIdx = frames.length - 1;

    const earlyOut = frames[earlyIdx] && frames[earlyIdx].outcomes;
    const earlyTotal = totalMoves(earlyOut);
    const early = earlyTotal > 0 ? round3(coopMoves(earlyOut) / earlyTotal) : overall;

    const lateBaseOut = frames[lateStartIdx] && frames[lateStartIdx].outcomes;
    const lastOut = frames[lastIdx] && frames[lastIdx].outcomes;
    const lateDeltaCoops = coopMoves(lastOut) - coopMoves(lateBaseOut);
    const lateDeltaMoves = totalMoves(lastOut) - totalMoves(lateBaseOut);
    const late = lateDeltaMoves > 0 ? round3(lateDeltaCoops / lateDeltaMoves) : overall;

    return { overall, early, late };
  }

  function _sampleCheckpoints(macroRounds, isEco, specialRounds, lineupCount) {
    const maxR = Math.max(1, Math.floor(macroRounds || 1));
    const startR = isEco ? 0 : 1;
    const set = new Set([startR, maxR]);

    const baseTarget = lineupCount > 15 ? 5 : lineupCount > 10 ? 7 : 10;
    const maxTotal = lineupCount > 15 ? 6 : lineupCount > 10 ? 9 : 12;
    const targetCount = Math.min(baseTarget, maxR - startR + 1);
    if (targetCount > 2) {
      for (let i = 1; i < targetCount - 1; i++) {
        const r = Math.round(startR + ((maxR - startR) * i) / (targetCount - 1));
        set.add(Math.max(startR, Math.min(maxR, r)));
      }
    }

    // Add key milestone rounds (peaks / extinctions) up to maxTotal checkpoints
    for (const r of specialRounds) {
      if (set.size >= maxTotal) break;
      if (Number.isInteger(r) && r >= startR && r <= maxR) {
        set.add(r);
      }
    }

    return Array.from(set).sort((a, b) => a - b);
  }

  function _detectRebound(valuesByRound, targetName) {
    // valuesByRound: array of { round, val }
    if (valuesByRound.length < 4) return null;
    let peakVal = valuesByRound[0].val;
    let peakRound = valuesByRound[0].round;
    let bestTrough = null;
    let bestEvent = null;

    for (let i = 1; i < valuesByRound.length; i++) {
      const { round, val } = valuesByRound[i];
      if (!bestTrough) {
        if (val > peakVal) {
          peakVal = val;
          peakRound = round;
        } else {
          const drop = peakVal - val;
          if (drop >= Math.max(3, Math.ceil(peakVal * 0.25))) {
            bestTrough = {
              peakRound,
              peakVal,
              troughRound: round,
              troughVal: val,
              reboundRound: round,
              reboundVal: val,
            };
          }
        }
      } else {
        if (val < bestTrough.troughVal) {
          bestTrough.troughVal = val;
          bestTrough.troughRound = round;
          bestTrough.reboundVal = val;
          bestTrough.reboundRound = round;
        } else if (val > bestTrough.reboundVal) {
          bestTrough.reboundVal = val;
          bestTrough.reboundRound = round;
          const rise = bestTrough.reboundVal - bestTrough.troughVal;
          if (rise >= Math.max(3, Math.ceil(Math.max(1, bestTrough.troughVal) * 0.25))) {
            if (!bestEvent || rise > bestEvent.reboundVal - bestEvent.troughVal) {
              bestEvent = { ...bestTrough };
            }
          }
        }
      }
    }

    if (!bestEvent) return null;
    return {
      type: 'rebound',
      target: targetName,
      dropFromRound: bestEvent.peakRound,
      dropFromVal: bestEvent.peakVal,
      troughRound: bestEvent.troughRound,
      troughVal: bestEvent.troughVal,
      reboundRound: bestEvent.reboundRound,
      reboundVal: bestEvent.reboundVal,
    };
  }

  function _detectTurningPoints(sim, coopRate) {
    const points = [];
    const isEco = Boolean(sim.isEco);
    const macroRounds = sim.config.macroRounds || 1;
    const subRounds = sim.config.subRounds || 1;
    const totalSteps = sim.config.totalSteps || 0;

    if (isEco && sim.ecoSummary) {
      const es = sim.ecoSummary;
      if (es.peakPopulationMacroRound > 0 && es.peakPopulation > es.initialPopulation) {
        points.push({
          type: 'peak_population',
          round: es.peakPopulationMacroRound,
          population: es.peakPopulation,
          hitCap: es.peakPopulation >= sim.config.eco.maxPopulation,
        });
      }

      // Chronological extinctions
      const extinctSorted = (es.extinctList || [])
        .slice()
        .sort((a, b) => (a.extinctMacroRound || 0) - (b.extinctMacroRound || 0));
      for (const ex of extinctSorted) {
        points.push({
          type: 'extinction',
          strategy: ex.name,
          round: ex.extinctMacroRound,
        });
      }

      // Trough & rebound on total population
      const totalPopByRound = [];
      for (let m = 0; m <= macroRounds; m++) {
        const sIdx = Math.min(totalSteps, m * subRounds);
        const val = sim.totalPopulationSeries ? sim.totalPopulationSeries[sIdx] : null;
        if (typeof val === 'number') {
          totalPopByRound.push({ round: m, val });
        }
      }
      const popRebound = _detectRebound(totalPopByRound, '总种群');
      if (popRebound) points.push(popRebound);

      // Trough & rebound on top surviving strategy (captures "bottom rebound comeback")
      const topSurvivor = (sim.strategyLeaderboard || []).find((r) => r.survived);
      if (topSurvivor && sim.strategySeries && sim.strategySeries[topSurvivor.strategyId]) {
        const series = sim.strategySeries[topSurvivor.strategyId].aliveCount || [];
        const stratByRound = [];
        for (let m = 0; m <= macroRounds; m++) {
          const sIdx = Math.min(totalSteps, m * subRounds);
          const val = series[sIdx];
          if (typeof val === 'number') stratByRound.push({ round: m, val });
        }
        const stratRebound = _detectRebound(stratByRound, topSurvivor.name);
        if (stratRebound) points.push(stratRebound);
      }

      if (es.finalPopulation === 0) {
        points.push({
          type: 'total_collapse',
          round: es.extinctionMacroRound,
        });
      } else if (sim.summary && sim.summary.topStrategy && sim.summary.topStrategy.finalShare >= 0.75) {
        points.push({
          type: 'dominant_takeover',
          strategy: sim.summary.topStrategy.name,
          finalSharePct: Math.round(sim.summary.topStrategy.finalShare * 100),
        });
      } else if (coopRate.late >= 0.85) {
        points.push({
          type: 'coop_equilibrium',
          lateCoopPct: Math.round(coopRate.late * 100),
        });
      }
    } else {
      // Tournament mode: detect lead changes across macro-rounds
      const activeIds = sim.activeStrategyIds || [];
      let prevLeader = null;
      let switches = 0;
      for (let m = 1; m <= macroRounds; m++) {
        const sIdx = Math.min(totalSteps, m * subRounds);
        let bestId = null;
        let bestScore = -Infinity;
        for (const sid of activeIds) {
          const arr = sim.strategySeries && sim.strategySeries[sid] && sim.strategySeries[sid].avgScore;
          const v = arr ? arr[sIdx] : null;
          if (typeof v === 'number' && v > bestScore) {
            bestScore = v;
            bestId = sid;
          }
        }
        if (bestId && prevLeader && bestId !== prevLeader && switches < 4) {
          const fromStrat = strategyRegistry.get(prevLeader);
          const toStrat = strategyRegistry.get(bestId);
          points.push({
            type: 'lead_change',
            round: m,
            from: fromStrat ? fromStrat.name : prevLeader,
            to: toStrat ? toStrat.name : bestId,
          });
          switches++;
        }
        if (bestId) prevLeader = bestId;
      }

      if (Math.abs(coopRate.late - coopRate.early) >= 0.12) {
        points.push({
          type: 'coop_shift',
          earlyPct: Math.round(coopRate.early * 100),
          latePct: Math.round(coopRate.late * 100),
        });
      }

      const lb = sim.strategyLeaderboard || [];
      if (lb.length >= 2) {
        points.push({
          type: 'final_margin',
          winner: lb[0].name,
          runnerUp: lb[1].name,
          scoreGap: round1(lb[0].avgScore - lb[1].avgScore),
        });
      }
    }

    return points.slice(0, 10);
  }

  function _extractKeyH2H(sim) {
    const ids = sim.activeStrategyIds || [];
    const pairs = [];

    for (let i = 0; i < ids.length; i++) {
      for (let j = i; j < ids.length; j++) {
        const aId = ids[i];
        const bId = ids[j];
        const stat = sim.h2hStats && sim.h2hStats[sim.pairKey(aId, bId)];
        if (!stat || !stat.totalPlays || stat.matchesCount <= 0) continue;

        const stratA = strategyRegistry.get(aId);
        const stratB = strategyRegistry.get(bId);
        const aAvg = round2(stat.rowScore / stat.totalPlays);
        const bAvg = round2(stat.colScore / stat.totalPlays);
        const diff = Math.abs(aAvg - bAvg);
        const ccPct = Math.round(((stat.outcomes.CC || 0) / stat.totalPlays) * 100);
        const ddPct = Math.round(((stat.outcomes.DD || 0) / stat.totalPlays) * 100);

        let kind = 'contested';
        if (diff >= 0.8) kind = 'exploit';
        else if (aId !== bId && ccPct >= 75) kind = 'alliance';
        else if (ddPct >= 65) kind = 'mutual_burn';

        const interest =
          diff * 1.6 +
          (aId !== bId ? 0.5 : 0) +
          (kind === 'alliance' || kind === 'mutual_burn' ? 0.7 : 0) +
          Math.min(0.5, stat.matchesCount / 40);

        pairs.push({
          interest,
          item: {
            a: stratA ? stratA.name : aId,
            b: stratB ? stratB.name : bId,
            aAvg,
            bAvg,
            matches: stat.matchesCount,
            ccPct,
            ddPct,
            kind,
          },
        });
      }
    }

    pairs.sort((x, y) => y.interest - x.interest);
    return pairs.slice(0, 8).map((p) => p.item);
  }

  function _findFinalMatchForDeaths(sim, sid, round) {
    const prisoners = Array.isArray(sim.prisoners) ? sim.prisoners : [];
    const matches = Array.isArray(sim.matches) ? sim.matches : [];
    const deadIds = new Set();
    for (const p of prisoners) {
      if (p && p.strategyId === sid && p.diedMacroRound === round) {
        deadIds.add(p.id);
      }
    }
    if (deadIds.size === 0) {
      return { killedBy: null, scoreSelf: null, scoreOpp: null };
    }

    let chosen = null;
    for (const m of matches) {
      if (!m || m.macroRound !== round) continue;
      let isA = deadIds.has(m.aId);
      let isB = deadIds.has(m.bId);
      if (!isA && !isB) continue;
      // Prefer match against a different strategy if multiple died in the same round
      const selfIsA = isA && (!isB || m.aStrategy === sid);
      const oppStratId = selfIsA ? m.bStrategy : m.aStrategy;
      const scoreSelf = selfIsA ? m.scoreA : m.scoreB;
      const scoreOpp = selfIsA ? m.scoreB : m.scoreA;
      const candidate = {
        oppStratId,
        scoreSelf,
        scoreOpp,
        deficit: scoreOpp - scoreSelf,
        crossStrat: oppStratId !== sid,
      };
      if (
        !chosen ||
        (candidate.crossStrat && !chosen.crossStrat) ||
        (candidate.crossStrat === chosen.crossStrat && candidate.deficit > chosen.deficit)
      ) {
        chosen = candidate;
      }
    }

    if (!chosen) {
      return { killedBy: '代谢耗尽', scoreSelf: null, scoreOpp: null };
    }
    const oppStrat = strategyRegistry.get(chosen.oppStratId);
    return {
      killedBy: oppStrat ? oppStrat.name : chosen.oppStratId,
      scoreSelf: chosen.scoreSelf,
      scoreOpp: chosen.scoreOpp,
    };
  }

  function _extractEcoDramaFacts(sim) {
    const loneSurvivors = [];
    const extinctionEvents = [];
    const peakCollapses = [];

    if (!sim.isEco || !sim.strategySeries) {
      return { loneSurvivors, extinctionEvents, peakCollapses };
    }

    const macroRounds = sim.config.macroRounds || 1;
    const subRounds = sim.config.subRounds || 1;
    const totalSteps = sim.config.totalSteps || 0;
    const activeIds = sim.activeStrategyIds || [];
    const lb = sim.strategyLeaderboard || [];

    const aliveAtRound = (sid, r) => {
      const arr = sim.strategySeries[sid] && sim.strategySeries[sid].aliveCount;
      if (!arr || arr.length === 0) return 0;
      const idx = Math.min(totalSteps, Math.max(0, r * subRounds), arr.length - 1);
      const v = arr[idx];
      return typeof v === 'number' ? v : 0;
    };

    const stratName = (sid) => {
      const s = strategyRegistry.get(sid);
      return s ? s.name : sid;
    };

    // 1. Lone Survivors: dropped to 1 (from >= 2) and stayed at 1 for >= 2 macroRounds
    for (const sid of activeIds) {
      let hadMulti = aliveAtRound(sid, 0) >= 2;
      let startRound = null;
      let bestStreak = null;

      for (let m = 1; m <= macroRounds; m++) {
        const c = aliveAtRound(sid, m);
        if (startRound === null) {
          if (c >= 2) {
            hadMulti = true;
          } else if (hadMulti && c === 1) {
            startRound = m;
          }
        } else {
          if (c === 1) {
            if (m === macroRounds) {
              const dur = m - startRound;
              if (dur >= 2 && (!bestStreak || dur > bestStreak.durationRounds)) {
                bestStreak = {
                  strategy: stratName(sid),
                  startRound,
                  endRound: m,
                  durationRounds: dur,
                  fate: 'survived',
                  killedBy: null,
                };
              }
            }
          } else if (c === 0) {
            const dur = m - startRound;
            if (dur >= 2 && (!bestStreak || dur > bestStreak.durationRounds)) {
              const finalInfo = _findFinalMatchForDeaths(sim, sid, m);
              bestStreak = {
                strategy: stratName(sid),
                startRound,
                endRound: m,
                durationRounds: dur,
                fate: 'extinct',
                killedBy: finalInfo.killedBy,
              };
            }
            startRound = null;
          } else {
            // Rebounded back to >= 2
            const dur = m - startRound;
            if (dur >= 2 && (!bestStreak || dur > bestStreak.durationRounds)) {
              bestStreak = {
                strategy: stratName(sid),
                startRound,
                endRound: m,
                durationRounds: dur,
                fate: 'survived',
                killedBy: null,
              };
            }
            startRound = null;
            hadMulti = true;
          }
        }
      }

      if (bestStreak) {
        loneSurvivors.push(bestStreak);
      }
    }

    loneSurvivors.sort((a, b) => b.durationRounds - a.durationRounds);

    // 2. Extinction Events: killer, final match score, and post-extinction gainer (+10..15 rounds)
    const extinctRows = lb
      .filter((r) => r.extinctMacroRound !== null && r.extinctMacroRound !== undefined)
      .slice()
      .sort((a, b) => a.extinctMacroRound - b.extinctMacroRound);

    for (const row of extinctRows) {
      const r = row.extinctMacroRound;
      const finalInfo = _findFinalMatchForDeaths(sim, row.strategyId, r);
      const targetR = Math.min(macroRounds, r + 15);
      let gainerName = null;
      let bestGain = 0;

      if (targetR > r) {
        for (const otherSid of activeIds) {
          if (otherSid === row.strategyId) continue;
          const delta = aliveAtRound(otherSid, targetR) - aliveAtRound(otherSid, r);
          if (delta > bestGain) {
            bestGain = delta;
            gainerName = stratName(otherSid);
          }
        }
      }

      extinctionEvents.push({
        strategy: stratName(row.strategyId),
        round: r,
        killedBy: finalInfo.killedBy,
        scoreSelf: finalInfo.scoreSelf,
        scoreOpp: finalInfo.scoreOpp,
        postExtinctionGainer: bestGain >= 2 && gainerName ? `${gainerName}(+${bestGain})` : null,
      });
    }

    // 3. Peak Collapses: surged >= 1.5x initial & >= 6, then crashed to <= 40% of peak
    for (const row of lb) {
      const initC = row.initialCount || 0;
      const peakC = row.peakCount || 0;
      const finalC = row.finalCount || 0;
      if (peakC >= 6 && peakC >= initC * 1.5 && finalC <= peakC * 0.4) {
        peakCollapses.push({
          strategy: stratName(row.strategyId),
          peakCount: peakC,
          peakRound: row.peakMacroRound,
          finalCount: finalC,
        });
      }
    }

    peakCollapses.sort((a, b) => (b.peakCount - b.finalCount) - (a.peakCount - a.finalCount));

    return {
      loneSurvivors: loneSurvivors.slice(0, 6),
      extinctionEvents: extinctionEvents.slice(0, 8),
      peakCollapses: peakCollapses.slice(0, 6),
    };
  }

  function _t(key, params) {
    const I18n = global.PDSim && global.PDSim.I18n;
    return I18n ? I18n.t(key, params) : key;
  }

  function _getLang() {
    const I18n = global.PDSim && global.PDSim.I18n;
    return I18n ? I18n.getLang() : 'zh';
  }

  /**
   * Parse commentary from API response, cached SQLite string, or {zh, en} object.
   * Returns { zh: string, en: string } or null if empty.
   */
  function parseBilingualCommentary(raw) {
    if (!raw) return null;
    if (typeof raw === 'object') {
      const zh = String(raw.zh || '').trim();
      const en = String(raw.en || '').trim();
      if (!zh && !en) return null;
      return { zh, en };
    }
    const text = String(raw).trim();
    if (!text) return null;
    if (text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && ('zh' in parsed || 'en' in parsed)) {
          const zh = String(parsed.zh || '').trim();
          const en = String(parsed.en || '').trim();
          if (!zh && !en) return null;
          return { zh, en };
        }
      } catch (_) {
        // Fall through to legacy plain text
      }
    }
    return { zh: text, en: '' };
  }

  function serializeBilingualCommentary(value) {
    const parsed = parseBilingualCommentary(value);
    if (!parsed) return '';
    if (parsed.zh && parsed.en) {
      return JSON.stringify({ zh: parsed.zh, en: parsed.en });
    }
    return parsed.zh || parsed.en;
  }

  function resolveCommentaryForLang(value, lang) {
    const parsed = parseBilingualCommentary(value);
    if (!parsed) return { text: '', isLegacyFallback: false };
    const targetLang = lang || _getLang();
    if (targetLang === 'en') {
      if (parsed.en) return { text: parsed.en, isLegacyFallback: false };
      return { text: parsed.zh, isLegacyFallback: Boolean(parsed.zh) };
    }
    if (parsed.zh) return { text: parsed.zh, isLegacyFallback: false };
    return { text: parsed.en, isLegacyFallback: false };
  }

  /**
   * Compress a completed simulation object into a ~1-2KB structured narrative digest for Gemini.
   */
  function buildDigest(sim) {
    if (!sim || !sim.config) {
      throw new Error(_t('errNoDigestSim'));
    }

    const isEco = Boolean(sim.isEco);
    const macroRounds = sim.config.macroRounds || 1;
    const subRounds = sim.config.subRounds || 1;
    const totalSteps = sim.config.totalSteps || 0;
    const coopRate = _phaseCoopRates(sim);

    const strategyCount = (sim.strategyLeaderboard || []).length;
    const summaryCap = strategyCount > 15 ? 48 : 80;
    const lineup = (sim.strategyLeaderboard || []).map((row, idx) => {
      const strat = strategyRegistry.get(row.strategyId);
      const isCustom = Boolean(strat && strat.source === 'custom');
      const entry = {
        id: row.strategyId,
        name: strat ? strat.name : row.name,
        englishName: strat && !isCustom ? strat.englishName || strat.name : strat ? strat.name : row.name,
        isCustom,
        tag: (strat && strat.tag) || '',
        summary: String((strat && strat.description) || '').slice(0, summaryCap),
        rank: idx + 1,
        initialCount: isEco ? row.initialCount : row.count,
        finalCount: isEco ? row.finalCount : row.count,
        avgScore: round1(row.avgScore),
        avgPerPlay: round2(row.avgPerPlay),
        coopRate: round3(row.coopRate),
      };
      if (isEco) {
        entry.finalAvgEnergy = round1(row.avgFinalEnergy);
        entry.peakCount = row.peakCount;
        entry.peakMacroRound = row.peakMacroRound;
        entry.extinctMacroRound = row.extinctMacroRound;
      }
      return entry;
    });

    const specialRounds = [];
    if (isEco && sim.ecoSummary) {
      if (sim.ecoSummary.peakPopulationMacroRound > 0) {
        specialRounds.push(sim.ecoSummary.peakPopulationMacroRound);
      }
      for (const ex of sim.ecoSummary.extinctList || []) {
        if (ex.extinctMacroRound) specialRounds.push(ex.extinctMacroRound);
      }
    }

    const includeTimelineEnergy = lineup.length <= 15;
    const checkpoints = _sampleCheckpoints(macroRounds, isEco, specialRounds, lineup.length);
    const timeline = checkpoints.map((m) => {
      const sIdx = Math.min(totalSteps, m * subRounds);
      const frame = sIdx > 0 && sim.frames ? sim.frames[sIdx - 1] : null;
      const point = {
        round: m,
        coopRate: frame ? round3(frame.coopRate) : null,
      };
      if (isEco) {
        point.totalAlive = sim.totalPopulationSeries ? sim.totalPopulationSeries[sIdx] : null;
        const pop = {};
        const energy = includeTimelineEnergy ? {} : null;
        for (const sid of sim.activeStrategyIds || []) {
          const strat = strategyRegistry.get(sid);
          const key = strat ? strat.name : sid;
          const series = sim.strategySeries && sim.strategySeries[sid];
          if (!series) continue;
          const aliveVal = series.aliveCount ? series.aliveCount[sIdx] : null;
          if (typeof aliveVal === 'number') pop[key] = aliveVal;
          if (energy) {
            const eVal = series.avgEnergy ? series.avgEnergy[sIdx] : null;
            if (typeof eVal === 'number' && Number.isFinite(eVal)) energy[key] = round1(eVal);
          }
        }
        point.pop = pop;
        if (energy) point.energy = energy;
      } else {
        const avgScore = {};
        for (const sid of sim.activeStrategyIds || []) {
          const strat = strategyRegistry.get(sid);
          const key = strat ? strat.name : sid;
          const series = sim.strategySeries && sim.strategySeries[sid];
          const v = series && series.avgScore ? series.avgScore[sIdx] : null;
          if (typeof v === 'number' && Number.isFinite(v)) avgScore[key] = round1(v);
        }
        point.avgScore = avgScore;
      }
      return point;
    });

    const turningPoints = _detectTurningPoints(sim, coopRate);
    const keyH2H = _extractKeyH2H(sim);
    const { loneSurvivors, extinctionEvents, peakCollapses } = _extractEcoDramaFacts(sim);

    const digest = {
      mode: sim.config.mode,
      isEco,
      macroRounds,
      subRounds,
      totalPlays: sim.summary ? sim.summary.totalPlays : 0,
      initialPrisoners: sim.summary ? sim.summary.totalPrisoners : 0,
      finalPrisoners: isEco && sim.ecoSummary
        ? sim.ecoSummary.finalPopulation
        : sim.summary
        ? sim.summary.totalPrisoners
        : 0,
      coopRate,
      eco: isEco && sim.ecoSummary
        ? {
            upkeepCost: sim.config.eco.upkeepCost,
            maxPopulation: sim.config.eco.maxPopulation,
            totalBirths: sim.ecoSummary.totalBirths,
            totalDeaths: sim.ecoSummary.totalDeaths,
            verdictType: sim.ecoSummary.verdictType,
            verdictTitle: sim.ecoSummary.verdictTitle,
            endedReason: sim.ecoSummary.endedReason,
            extinctionMacroRound: sim.ecoSummary.extinctionMacroRound,
          }
        : null,
      lineup,
      timeline,
      turningPoints,
      loneSurvivors,
      extinctionEvents,
      peakCollapses,
      keyH2H,
    };

    return digest;
  }

  // ==================== API Client ====================
  async function requestCommentary({ digest, matchId = null, inviteCode = null }) {
    let resp;
    try {
      resp = await fetch(`${API_BASE}/commentary`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          digest,
          matchId: matchId || null,
          inviteCode: inviteCode || null,
          lang: _getLang(),
        }),
      });
    } catch (_) {
      const err = new Error(_t('errNetworkApi'));
      err.status = 0;
      throw err;
    }

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const rawDetail = String(data.detail || '');
      const err = new Error(rawDetail || _t('aiHttpError', { status: resp.status }));
      err.status = resp.status;
      err.data = data;
      if (
        resp.status === 429 &&
        (rawDetail.includes('每小时上限') || /\/hour\)/i.test(rawDetail) || rawDetail.includes('API_TOKEN'))
      ) {
        const m = rawDetail.match(/(\d+)\s*(?:次|\/hour)/i);
        err.errorCode = 'ip_rate_limit';
        err.rateLimit = m ? Number(m[1]) : 10;
        err.message = _t('aiRateLimitIp', { limit: err.rateLimit });
      }
      throw err;
    }
    return data;
  }

  // ==================== XSS-Safe Commentary Card Renderer ====================
  function _el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined && textContent !== null) {
      node.textContent = String(textContent);
    }
    return node;
  }

  function _normalizeSectionMeta(rawHeader) {
    const norm = String(rawHeader || '').trim().toLowerCase();
    if (
      rawHeader === '开局' ||
      rawHeader === '开局格局' ||
      norm === 'opening' ||
      norm === 'setup'
    ) {
      return { label: _t('aiSecOpening'), cls: 'is-opening' };
    }
    if (
      rawHeader === '关键转折' ||
      norm === 'turning points' ||
      norm === 'key turning points' ||
      norm === 'highlights'
    ) {
      return { label: _t('aiSecTurning'), cls: 'is-turning' };
    }
    return { label: _t('aiSecVerdict'), cls: 'is-verdict' };
  }

  /**
   * Parse structured ZH (【开局】/【关键转折】/【最终复盘】) or EN ([Opening]/[Turning Points]/[Final Verdict])
   * bullet commentary into sections. Returns null for legacy free-form prose.
   */
  function _parseStructuredCommentary(text) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const headerRe =
      /^(?:【(开局|开局格局|关键转折|最终复盘|终局复盘)】|\[(Opening|Setup|Turning Points|Key Turning Points|Highlights|Final Verdict|Verdict|Takeaways)\])\s*[：:]?\s*(.*)$/i;
    const bulletRe = /^(?:[-•·]\s*|\*\s+|\d+[.、]\s*)(.+)$/;

    const sections = [];
    let current = null;
    let sawBullet = false;

    for (const line of lines) {
      const hm = line.match(headerRe);
      if (hm) {
        const rawHdr = hm[1] || hm[2] || '';
        const trailing = hm[3] || '';
        const meta = _normalizeSectionMeta(rawHdr);
        current = { label: meta.label, cls: meta.cls, items: [] };
        sections.push(current);
        if (trailing.trim()) {
          const inlineText = trailing.trim();
          const ibm = inlineText.match(bulletRe);
          if (ibm) sawBullet = true;
          current.items.push(ibm ? ibm[1].trim() : inlineText);
        }
        continue;
      }

      const bm = line.match(bulletRe);
      if (bm) {
        sawBullet = true;
        if (!current) {
          current = { label: _t('aiSecHighlight'), cls: 'is-turning', items: [] };
          sections.push(current);
        }
        current.items.push(bm[1].trim());
      } else if (current) {
        current.items.push(line);
      } else {
        // Leading unheaded prose line
        return null;
      }
    }

    const nonEmpty = sections.filter((s) => s.items.length > 0);
    if (nonEmpty.length === 0 || (!sawBullet && nonEmpty.every((s) => s.items.length === 1 && s.items[0].length > 95))) {
      return null;
    }
    return nonEmpty;
  }

  function extractRoundRange(itemText, sectionCls, macroRounds) {
    const maxR = Math.max(1, Math.floor(Number(macroRounds) || 1));
    const text = String(itemText || '');
    const clampR = (n) => Math.max(0, Math.min(maxR, Math.floor(n)));

    // 1. Explicit range: 第 37-45 代 / Gen 37-45 / Round 37-45 / R37-R45
    let m = text.match(/第\s*(\d+)\s*[-–—~至]\s*(\d+)\s*(?:代|大回合|轮)/);
    if (!m) {
      m = text.match(/\b(?:Gens?|Generations?|Rounds?)\s*(\d+)\s*(?:[-–—~]|to)\s*(?:Gens?|Rounds?|R)?\s*(\d+)\b/i);
    }
    if (!m) {
      m = text.match(/\bR(\d+)\s*[-–—~]\s*R?(\d+)\b/i);
    }
    if (m) {
      const a = clampR(Number(m[1]));
      const b = clampR(Number(m[2]));
      return {
        startRound: Math.min(a, b),
        endRound: Math.max(a, b),
        label: m[0].replace(/\s+/g, ' ').trim(),
      };
    }

    // 2. Single round: 第 17 代 / Gen 17 / Round 17 / R17
    m = text.match(/第\s*(\d+)\s*(?:代|大回合|轮)/);
    if (!m) {
      m = text.match(/\b(?:Gen|Generation|Round)\s*(\d+)\b/i);
    }
    if (!m) {
      m = text.match(/\bR(\d+)\b/i);
    }
    if (m) {
      const r = clampR(Number(m[1]));
      return {
        startRound: r,
        endRound: r,
        label: m[0].replace(/\s+/g, ' ').trim(),
      };
    }

    // 3. Fallback by section semantics
    if (sectionCls === 'is-opening') {
      return {
        startRound: 0,
        endRound: Math.max(1, Math.round(maxR * 0.2)),
        label: _t('aiPhaseOpening'),
      };
    }
    if (sectionCls === 'is-verdict') {
      return {
        startRound: Math.max(1, Math.round(maxR * 0.8)),
        endRound: maxR,
        label: _t('aiPhaseVerdict'),
      };
    }
    return null;
  }

  function _getOrCreateSpotlightEl(wrap) {
    let el = wrap.querySelector(':scope > .commentary-chart-spotlight');
    if (!el) {
      el = _el('div', 'commentary-chart-spotlight');
      el.setAttribute('aria-hidden', 'true');
      el.appendChild(_el('span', 'commentary-spotlight-pill', ''));
      wrap.appendChild(el);
    }
    return el;
  }

  /**
   * Overlay a glowing vertical band on all currently visible charts (zero edits to charts.js).
   */
  function spotlightCharts(charts, sim, range) {
    if (!sim || !sim.config || !range) {
      clearChartSpotlights(charts);
      return;
    }

    const totalSteps = Math.max(1, Number(sim.config.totalSteps) || 1);
    const subRounds = Math.max(1, Number(sim.config.subRounds) || 1);
    const startStep =
      range.startRound <= 0 ? 0 : Math.max(0, (range.startRound - 1) * subRounds);
    const endStep = Math.min(
      totalSteps,
      Math.max(startStep + subRounds, range.endRound * subRounds)
    );
    const startRatio = Math.max(0, Math.min(1, startStep / totalSteps));
    const endRatio = Math.max(startRatio, Math.min(1, endStep / totalSteps));

    const list = Array.isArray(charts) ? charts : [];
    for (const chart of list) {
      if (!chart || !chart.canvas) continue;
      const canvas = chart.canvas;
      const wrap = canvas.parentElement;
      if (!wrap || canvas.clientWidth <= 0 || canvas.clientHeight <= 0) {
        if (wrap) {
          const existing = wrap.querySelector(':scope > .commentary-chart-spotlight');
          if (existing) existing.classList.remove('is-visible');
        }
        continue;
      }

      const rawPlot =
        typeof chart._getPlotRect === 'function'
          ? chart._getPlotRect()
          : {
              x: (chart.padding && chart.padding.left) || 48,
              y: (chart.padding && chart.padding.top) || 24,
              w: Math.max(
                10,
                canvas.clientWidth -
                  ((chart.padding && chart.padding.left) || 48) -
                  ((chart.padding && chart.padding.right) || 20)
              ),
              h: Math.max(
                10,
                canvas.clientHeight -
                  ((chart.padding && chart.padding.top) || 24) -
                  ((chart.padding && chart.padding.bottom) || 28)
              ),
            };

      const scaleX = chart.width > 0 ? canvas.clientWidth / chart.width : 1;
      const scaleY = chart.height > 0 ? canvas.clientHeight / chart.height : 1;
      const offsetLeft = canvas.offsetLeft || 0;
      const offsetTop = canvas.offsetTop || 0;

      const plotX = offsetLeft + rawPlot.x * scaleX;
      const plotY = offsetTop + rawPlot.y * scaleY;
      const plotW = Math.max(10, rawPlot.w * scaleX);
      const plotH = Math.max(10, rawPlot.h * scaleY);

      let x1 = plotX + startRatio * plotW;
      let x2 = plotX + endRatio * plotW;
      const minW = Math.min(14, plotW);
      if (x2 - x1 < minW) {
        const mid = (x1 + x2) / 2;
        x1 = Math.max(plotX, Math.min(plotX + plotW - minW, mid - minW / 2));
        x2 = x1 + minW;
      }

      const el = _getOrCreateSpotlightEl(wrap);
      el.style.left = `${x1.toFixed(1)}px`;
      el.style.top = `${plotY.toFixed(1)}px`;
      el.style.width = `${Math.max(minW, x2 - x1).toFixed(1)}px`;
      el.style.height = `${plotH.toFixed(1)}px`;

      const pill = el.querySelector('.commentary-spotlight-pill');
      if (pill) {
        pill.textContent = range.label || '';
        pill.classList.toggle('hidden', !range.label);
        const centerX = (x1 + x2) / 2;
        const nearLeft = centerX - plotX < 44;
        const nearRight = plotX + plotW - centerX < 44;
        pill.classList.toggle('is-align-left', nearLeft && !nearRight);
        pill.classList.toggle('is-align-right', nearRight && !nearLeft);
      }
      el.classList.add('is-visible');
    }
  }

  function clearChartSpotlights(charts) {
    if (Array.isArray(charts)) {
      for (const chart of charts) {
        const wrap = chart && chart.canvas && chart.canvas.parentElement;
        if (!wrap) continue;
        const el = wrap.querySelector(':scope > .commentary-chart-spotlight');
        if (el) el.classList.remove('is-visible');
      }
    }
    document.querySelectorAll('.commentary-chart-spotlight.is-visible').forEach((el) => {
      el.classList.remove('is-visible');
    });
  }

  function _renderHighlightBody(commentary, { sim, onHighlightRange, onClearHighlight }) {
    const sections = _parseStructuredCommentary(commentary);
    if (!sections) {
      // Graceful fallback for older cached prose matches
      const body = _el('div', 'ai-commentary-body');
      const paragraphs = String(commentary)
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const para of paragraphs) {
        body.appendChild(_el('p', 'ai-commentary-para', para));
      }
      return body;
    }

    const wrap = _el('div', 'ai-commentary-sections');
    const macroRounds = (sim && sim.config && sim.config.macroRounds) || 1;
    const roundPrefixRe =
      /^((?:第\s*\d+(?:\s*[-–—~至]\s*\d+)?\s*(?:代|大回合|轮)|(?:Gens?|Generations?|Rounds?)\s*\d+(?:\s*(?:[-–—~]|to)\s*(?:Gens?|Rounds?|R)?\s*\d+)?|R\d+(?:\s*[-–—~]\s*R?\d+)?))\s*[：:]\s*(.+)$/i;
    const allInteractiveItems = [];

    for (const sec of sections) {
      const secEl = _el('div', 'commentary-section');
      const hdr = _el('div', 'commentary-section-hdr');
      hdr.appendChild(_el('span', `commentary-section-tag ${sec.cls}`, sec.label));
      secEl.appendChild(hdr);

      const list = _el('ul', 'commentary-list');
      for (const itemText of sec.items) {
        const li = _el('li', 'commentary-item');
        const rm = itemText.match(roundPrefixRe);
        if (rm) {
          li.appendChild(_el('span', 'commentary-round-pill', rm[1].replace(/\s+/g, ' ').trim()));
          li.appendChild(_el('span', 'commentary-item-text', rm[2].trim()));
        } else {
          li.appendChild(_el('span', 'commentary-bullet-dot'));
          li.appendChild(_el('span', 'commentary-item-text', itemText));
        }

        const range = sim ? extractRoundRange(itemText, sec.cls, macroRounds) : null;
        if (range && typeof onHighlightRange === 'function') {
          li.classList.add('is-interactive');
          li.tabIndex = 0;
          li.title = _t('aiSpotlightTitle', { label: range.label });
          allInteractiveItems.push(li);

          const activate = () => {
            for (const other of allInteractiveItems) {
              if (other !== li) other.classList.remove('is-active');
            }
            li.classList.add('is-active');
            onHighlightRange(range);
          };
          const deactivate = () => {
            li.classList.remove('is-active');
            if (typeof onClearHighlight === 'function') onClearHighlight();
          };

          li.addEventListener('mouseenter', activate);
          li.addEventListener('focus', activate);
          li.addEventListener('mouseleave', deactivate);
          li.addEventListener('blur', deactivate);
        }

        list.appendChild(li);
      }
      secEl.appendChild(list);
      wrap.appendChild(secEl);
    }

    if (allInteractiveItems.length > 0) {
      wrap.appendChild(_el('div', 'ai-commentary-hover-hint', _t('aiHoverHint')));
    }

    return wrap;
  }

  /**
   * Render the AI Commentary card using pure DOM APIs & textContent (zero innerHTML).
   * state: 'idle' | 'loading' | 'ready' | 'error'
   */
  function renderCard(
    container,
    {
      status = 'idle',
      commentary = null,
      model = '',
      cached = false,
      persisted = false,
      error = '',
      autoEnabled = true,
      sim = null,
      onGenerate,
      onToggleAuto,
      onHighlightRange,
      onClearHighlight,
    }
  ) {
    if (!container) return;
    container.textContent = '';
    container.className = `ai-commentary-card is-${status}`;

    const resolved = resolveCommentaryForLang(commentary, _getLang());
    const displayText = resolved.text;

    // Header row
    const head = _el('div', 'ai-commentary-head');
    const titleBlock = _el('div');
    const titleWrap = _el('div', 'ai-commentary-title-wrap');
    titleWrap.appendChild(_el('h3', 'ai-commentary-title', _t('aiTitle')));

    if (status === 'ready') {
      const badges = _el('span', 'ai-commentary-badges');
      if (cached) {
        badges.appendChild(_el('span', 'ai-commentary-badge is-cached', _t('aiBadgeCached')));
      } else if (model) {
        badges.appendChild(_el('span', 'ai-commentary-badge is-model', model));
      }
      if (persisted) {
        badges.appendChild(_el('span', 'ai-commentary-badge is-persisted', _t('aiBadgePersisted')));
      }
      titleWrap.appendChild(badges);
    }

    titleBlock.appendChild(titleWrap);

    if (status === 'idle') {
      titleBlock.appendChild(
        _el('p', 'ai-commentary-sub', autoEnabled ? _t('aiSubAutoOn') : _t('aiSubAutoOff'))
      );
    } else if (status === 'ready' && resolved.isLegacyFallback) {
      titleBlock.appendChild(_el('p', 'ai-commentary-sub', _t('aiLegacyOnlyNote')));
    }
    head.appendChild(titleBlock);

    const actions = _el('div', 'ai-commentary-actions');

    // Subtle "Auto Commentary" preference toggle (persisted in localStorage)
    const toggleLabel = _el('label', 'ai-auto-toggle');
    toggleLabel.title = _t('aiToggleTitle');
    const toggleInput = document.createElement('input');
    toggleInput.type = 'checkbox';
    toggleInput.id = 'chk-auto-commentary';
    toggleInput.className = 'ai-auto-toggle-input';
    toggleInput.checked = Boolean(autoEnabled);
    if (typeof onToggleAuto === 'function') {
      toggleInput.addEventListener('change', (e) => onToggleAuto(Boolean(e.target.checked)));
    }
    const toggleTrack = _el('span', 'ai-auto-toggle-track');
    toggleTrack.appendChild(_el('span', 'ai-auto-toggle-thumb'));
    toggleLabel.appendChild(toggleInput);
    toggleLabel.appendChild(toggleTrack);
    toggleLabel.appendChild(_el('span', 'ai-auto-toggle-label', _t('aiToggleLabel')));
    actions.appendChild(toggleLabel);

    if (status === 'idle') {
      const genBtn = _el('button', 'btn-ai-generate', _t('aiBtnGenerate'));
      genBtn.type = 'button';
      genBtn.id = 'btn-generate-commentary';
      if (typeof onGenerate === 'function') {
        genBtn.addEventListener('click', onGenerate);
      }
      actions.appendChild(genBtn);
    } else if (status === 'loading') {
      const genBtn = _el('button', 'btn-ai-generate', _t('aiBtnGenerating'));
      genBtn.type = 'button';
      genBtn.id = 'btn-generate-commentary';
      genBtn.disabled = true;
      actions.appendChild(genBtn);
    } else if (status === 'error' && !displayText) {
      const retryBtn = _el('button', 'btn-ai-generate', _t('aiBtnRetry'));
      retryBtn.type = 'button';
      retryBtn.id = 'btn-generate-commentary';
      if (typeof onGenerate === 'function') {
        retryBtn.addEventListener('click', onGenerate);
      }
      actions.appendChild(retryBtn);
    }

    head.appendChild(actions);
    container.appendChild(head);

    // Body area per state
    if (status === 'loading') {
      const loadBox = _el('div', 'ai-commentary-loading');
      loadBox.appendChild(_el('span', 'ai-commentary-spinner'));
      loadBox.appendChild(_el('span', '', _t('aiLoadingText')));
      container.appendChild(loadBox);
    } else if (status === 'error') {
      const errBox = _el('div', 'ai-commentary-error');
      errBox.appendChild(_el('span', 'ai-commentary-error-text', error || _t('aiErrorFallback')));
      container.appendChild(errBox);
    }

    if (status === 'ready' && displayText) {
      container.appendChild(
        _renderHighlightBody(displayText, {
          sim,
          onHighlightRange,
          onClearHighlight,
        })
      );
    }
  }

  global.PDSim = PDSim;
  global.PDSim.Commentary = {
    getAutoCommentaryEnabled,
    setAutoCommentaryEnabled,
    parseBilingualCommentary,
    serializeBilingualCommentary,
    resolveCommentaryForLang,
    buildDigest,
    requestCommentary,
    extractRoundRange,
    spotlightCharts,
    clearChartSpotlights,
    renderCard,
  };
})(window);
