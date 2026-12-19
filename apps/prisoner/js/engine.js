/**
 * Pure Simulation Engine for Prisoner's Dilemma Population Simulator
 *
 * Supports:
 * - 'round_robin': Circle-method schedule so every pair plays exactly once
 *   across (N-1 or N) macro-rounds, with `subRounds` consecutive plays per pair.
 * - 'random_matching': `macroRounds` rounds of random pairing; each pair plays
 *   `subRounds` consecutive plays against the same opponent before re-pairing.
 * - Extensible `payoffMatrix` parameter (defaults to classic 5/0 matrix).
 */
(function (global) {
  'use strict';

  const {
    MOVE,
    DEFAULT_PAYOFF_MATRIX,
    DEFAULT_ECO_CONFIG,
    MATCH_OUTCOME_ORDER,
    createEmptyOutcomeCounts,
    classifyMatchOutcome,
    createRng,
    strategyRegistry,
  } = global.PDSim;

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function shuffleInPlace(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Generate round-robin macro-round pairings using the standard circle method.
   * Each element in the returned array is { pairs: [[idA, idB], ...], bye: id | null }.
   */
  function generateRoundRobinSchedule(prisonerIds, rng) {
    const ids = prisonerIds.slice();
    shuffleInPlace(ids, rng);

    const hasBye = ids.length % 2 === 1;
    if (hasBye) {
      ids.push(null);
    }

    const n = ids.length;
    const totalMacroRounds = n - 1;
    const schedule = [];
    const ring = ids.slice();

    for (let r = 0; r < totalMacroRounds; r++) {
      const pairs = [];
      let bye = null;

      for (let i = 0; i < n / 2; i++) {
        const a = ring[i];
        const b = ring[n - 1 - i];
        if (a === null) {
          bye = b;
        } else if (b === null) {
          bye = a;
        } else {
          pairs.push([a, b]);
        }
      }

      schedule.push({ pairs, bye });

      // Rotate all elements except index 0
      const last = ring.pop();
      ring.splice(1, 0, last);
    }

    return schedule;
  }

  /**
   * Generate random matching schedule for `macroRounds` macro-rounds.
   */
  function generateRandomSchedule(prisonerIds, macroRounds, rng) {
    const schedule = [];
    for (let r = 0; r < macroRounds; r++) {
      const pool = prisonerIds.slice();
      shuffleInPlace(pool, rng);
      const pairs = [];
      let bye = null;

      for (let i = 0; i + 1 < pool.length; i += 2) {
        pairs.push([pool[i], pool[i + 1]]);
      }
      if (pool.length % 2 === 1) {
        bye = pool[pool.length - 1];
      }

      schedule.push({ pairs, bye });
    }
    return schedule;
  }

  function resolvePayoff(moveA, moveB, matrix) {
    const key = moveA + moveB;
    return matrix[key];
  }

  function pairKey(stratA, stratB) {
    return stratA + '__vs__' + stratB;
  }

  /**
   * Build v1 decision context for strategy.decide(ctx):
   * - Current match history & 1-based subRound (totalSubRounds intentionally omitted)
   * - Cross-round per-opponent memory (recognizes specific opponent across macro-rounds)
   * - Self state (own energy in eco mode, score, lifetime plays & received defections)
   */
  function buildDecisionContext({
    prisoner,
    opponentId,
    myHistory,
    opponentHistory,
    subRound,
    macroRound,
    isEco,
    rng,
  }) {
    const past = prisoner._oppMemory.get(opponentId) || null;
    const pastOppDefects = past ? past.oppDefects : 0;
    const pastOppCoops = past ? past.oppCoops : 0;
    const curOppDefects = opponentHistory.reduce(
      (sum, m) => sum + (m === MOVE.DEFECT ? 1 : 0),
      0
    );

    return {
      myHistory,
      opponentHistory,
      subRound,
      macroRound,
      myId: prisoner.id,
      opponentId,
      rng,
      opponentMemory: {
        hasMetBefore: Boolean(past && past.matchesCount > 0),
        pastMatchesCount: past ? past.matchesCount : 0,
        pastPlaysCount: past ? past.playsCount : 0,
        pastMyMoves: past ? past.myMoves : [],
        pastOppMoves: past ? past.oppMoves : [],
        pastOppDefects,
        pastOppCoops,
        everDefectedMe: pastOppDefects > 0 || curOppDefects > 0,
        lastMatchLastOppMove: past ? past.lastMatchLastOppMove : null,
      },
      selfState: {
        isEco: Boolean(isEco),
        energy: isEco ? prisoner.energy : null,
        score: prisoner.score,
        totalPlays: prisoner.plays,
        totalDefectsReceived: prisoner.defectsReceived,
        totalCoopsReceived: prisoner.coopsReceived,
        ageMacroRounds: isEco
          ? Math.max(1, macroRound - (prisoner.bornMacroRound || 0))
          : macroRound,
        generation: isEco ? prisoner.generation || 1 : 1,
      },
    };
  }

  function recordMatchMemory(prisoner, opponentId, myHist, oppHist) {
    let mem = prisoner._oppMemory.get(opponentId);
    if (!mem) {
      mem = {
        matchesCount: 0,
        playsCount: 0,
        myMoves: [],
        oppMoves: [],
        oppDefects: 0,
        oppCoops: 0,
        lastMatchLastOppMove: null,
      };
      prisoner._oppMemory.set(opponentId, mem);
    }
    mem.matchesCount += 1;
    mem.playsCount += oppHist.length;
    for (let i = 0; i < myHist.length; i++) {
      mem.myMoves.push(myHist[i]);
    }
    for (let i = 0; i < oppHist.length; i++) {
      const m = oppHist[i];
      mem.oppMoves.push(m);
      if (m === MOVE.DEFECT) mem.oppDefects += 1;
      else mem.oppCoops += 1;
    }
    if (oppHist.length > 0) {
      mem.lastMatchLastOppMove = oppHist[oppHist.length - 1];
    }
  }

  /**
   * Run a complete simulation and return all data needed for animation,
   * score curves, leaderboards, and head-to-head drill-down.
   */
  function runSimulation(config) {
    if (config && config.mode === 'eco_evolution') {
      return runEcoEvolutionSimulation(config);
    }

    const {
      counts,
      mode = 'round_robin',
      macroRounds = 15,
      subRounds = 10,
      seed = Math.floor(Math.random() * 1e9),
      payoffMatrix = DEFAULT_PAYOFF_MATRIX,
    } = config;

    const rng = createRng(seed);
    const allStrategies = strategyRegistry.getAll();

    // Instantiate prisoners
    const prisoners = [];
    const activeStrategyIds = [];
    let nextId = 1;

    for (const strat of allStrategies) {
      const count = Math.max(0, Math.floor(counts[strat.id] || 0));
      if (count > 0) {
        activeStrategyIds.push(strat.id);
      }
      for (let i = 0; i < count; i++) {
        const stratIndex = i + 1;
        const prefix = strat.namePrefix || strat.shortName || strat.name;
        prisoners.push({
          id: nextId,
          strategyIndex: stratIndex,
          label: `${prefix}#${stratIndex}`,
          strategyId: strat.id,
          strategyName: strat.name,
          shortName: strat.shortName,
          color: strat.color,
          score: 0,
          plays: 0,
          cooperations: 0,
          defections: 0,
          defectsReceived: 0,
          coopsReceived: 0,
          _oppMemory: new Map(),
          matchesWon: 0,
          matchesDrawn: 0,
          matchesLost: 0,
          outcomeCounts: createEmptyOutcomeCounts(),
          scoreSeries: [0], // index 0 = before step 1
          avgSeries: [0],
          matchHistory: [], // chronological per-macro-round log
        });
        nextId++;
      }
    }

    if (prisoners.length < 2) {
      throw new Error('至少需要 2 名囚徒才能开始比赛。');
    }

    const prisonerById = new Map();
    const strategyGroups = new Map();
    for (const sid of activeStrategyIds) {
      strategyGroups.set(sid, []);
    }
    for (const p of prisoners) {
      prisonerById.set(p.id, p);
      strategyGroups.get(p.strategyId).push(p);
    }

    const prisonerIds = prisoners.map((p) => p.id);
    const schedule =
      mode === 'round_robin'
        ? generateRoundRobinSchedule(prisonerIds, rng)
        : generateRandomSchedule(prisonerIds, Math.max(1, Math.floor(macroRounds)), rng);

    const effectiveMacroRounds = schedule.length;
    const effectiveSubRounds = Math.max(1, Math.floor(subRounds));

    // Strategy-level time series (index 0 = initial state)
    const strategySeries = {};
    for (const sid of activeStrategyIds) {
      strategySeries[sid] = {
        avgScore: [0],
        minScore: [0],
        maxScore: [0],
        avgPerPlay: [0],
      };
    }

    // Head-to-head directional aggregates: stratA vs stratB
    const h2hStats = {};
    for (const a of activeStrategyIds) {
      for (const b of activeStrategyIds) {
        h2hStats[pairKey(a, b)] = {
          rowStrategy: a,
          colStrategy: b,
          matchesCount: 0,
          totalPlays: 0,
          rowScore: 0,
          colScore: 0,
          rowCoops: 0,
          colCoops: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          matchOutcomes: createEmptyOutcomeCounts(),
          outcomes: { CC: 0, CD: 0, DC: 0, DD: 0 },
          matchIds: [],
        };
      }
    }

    // Match records for drill-down inspection
    const matches = [];
    // Step frames for live arena playback
    const frames = [];

    let globalStep = 0;
    let totalPlays = 0;
    let totalCooperations = 0;
    const globalOutcomes = { CC: 0, CD: 0, DD: 0 };

    let nextMatchId = 1;

    for (let mIdx = 0; mIdx < effectiveMacroRounds; mIdx++) {
      const roundSpec = schedule[mIdx];

      // Initialize match objects for this macro-round
      const activeMatches = roundSpec.pairs.map(([idA, idB]) => {
        const pA = prisonerById.get(idA);
        const pB = prisonerById.get(idB);
        return {
          matchId: nextMatchId++,
          macroRound: mIdx + 1,
          aId: idA,
          bId: idB,
          aStrategy: pA.strategyId,
          bStrategy: pB.strategyId,
          historyA: [],
          historyB: [],
          scoreA: 0,
          scoreB: 0,
          rounds: [],
        };
      });

      // Execute each sub-round simultaneously across all pairs
      for (let sIdx = 0; sIdx < effectiveSubRounds; sIdx++) {
        globalStep++;
        const frameDuels = [];

        for (const match of activeMatches) {
          const pA = prisonerById.get(match.aId);
          const pB = prisonerById.get(match.bId);
          const stratA = strategyRegistry.get(match.aStrategy);
          const stratB = strategyRegistry.get(match.bStrategy);

          const moveA = stratA.decide(
            buildDecisionContext({
              prisoner: pA,
              opponentId: pB.id,
              myHistory: match.historyA,
              opponentHistory: match.historyB,
              subRound: sIdx + 1,
              macroRound: mIdx + 1,
              isEco: false,
              rng,
            })
          );

          const moveB = stratB.decide(
            buildDecisionContext({
              prisoner: pB,
              opponentId: pA.id,
              myHistory: match.historyB,
              opponentHistory: match.historyA,
              subRound: sIdx + 1,
              macroRound: mIdx + 1,
              isEco: false,
              rng,
            })
          );

          const [ptsA, ptsB] = resolvePayoff(moveA, moveB, payoffMatrix);

          match.historyA.push(moveA);
          match.historyB.push(moveB);
          match.scoreA += ptsA;
          match.scoreB += ptsB;
          match.rounds.push({
            subRound: sIdx + 1,
            moveA,
            moveB,
            ptsA,
            ptsB,
          });

          pA.score += ptsA;
          pB.score += ptsB;
          pA.plays += 1;
          pB.plays += 1;
          if (moveA === MOVE.COOPERATE) {
            pA.cooperations += 1;
            pB.coopsReceived += 1;
            totalCooperations += 1;
          } else {
            pA.defections += 1;
            pB.defectsReceived += 1;
          }
          if (moveB === MOVE.COOPERATE) {
            pB.cooperations += 1;
            pA.coopsReceived += 1;
            totalCooperations += 1;
          } else {
            pB.defections += 1;
            pA.defectsReceived += 1;
          }

          totalPlays += 1;
          if (moveA === MOVE.COOPERATE && moveB === MOVE.COOPERATE) {
            globalOutcomes.CC += 1;
          } else if (moveA === MOVE.DEFECT && moveB === MOVE.DEFECT) {
            globalOutcomes.DD += 1;
          } else {
            globalOutcomes.CD += 1;
          }

          frameDuels.push({
            aId: pA.id,
            bId: pB.id,
            moveA,
            moveB,
            ptsA,
            ptsB,
          });
        }

        // Snapshot individual & strategy scores after this global step
        const strategyStandings = [];
        for (const p of prisoners) {
          p.scoreSeries.push(p.score);
          p.avgSeries.push(p.plays > 0 ? p.score / p.plays : 0);
        }

        for (const sid of activeStrategyIds) {
          const group = strategyGroups.get(sid);
          let sum = 0;
          let sumAvg = 0;
          let min = Infinity;
          let max = -Infinity;
          for (const p of group) {
            sum += p.score;
            sumAvg += p.plays > 0 ? p.score / p.plays : 0;
            if (p.score < min) min = p.score;
            if (p.score > max) max = p.score;
          }
          const avg = sum / group.length;
          const avgPlay = sumAvg / group.length;
          strategySeries[sid].avgScore.push(avg);
          strategySeries[sid].minScore.push(min);
          strategySeries[sid].maxScore.push(max);
          strategySeries[sid].avgPerPlay.push(avgPlay);

          strategyStandings.push({
            strategyId: sid,
            avgScore: avg,
          });
        }

        strategyStandings.sort((x, y) => y.avgScore - x.avgScore);

        frames.push({
          step: globalStep,
          macroRound: mIdx + 1,
          subRound: sIdx + 1,
          byeId: roundSpec.bye,
          duels: frameDuels,
          coopRate: totalPlays > 0 ? totalCooperations / (totalPlays * 2) : 0,
          outcomes: { ...globalOutcomes },
          strategyStandings,
        });
      }

      // Finalize completed matches from this macro-round
      for (const match of activeMatches) {
        const pA = prisonerById.get(match.aId);
        const pB = prisonerById.get(match.bId);
        recordMatchMemory(pA, pB.id, match.historyA, match.historyB);
        recordMatchMemory(pB, pA.id, match.historyB, match.historyA);

        if (match.scoreA > match.scoreB) {
          pA.matchesWon += 1;
          pB.matchesLost += 1;
        } else if (match.scoreA < match.scoreB) {
          pB.matchesWon += 1;
          pA.matchesLost += 1;
        } else {
          pA.matchesDrawn += 1;
          pB.matchesDrawn += 1;
        }

        const outA = classifyMatchOutcome(match.scoreA, match.scoreB, match.rounds.length);
        const outB = classifyMatchOutcome(match.scoreB, match.scoreA, match.rounds.length);
        pA.outcomeCounts[outA.type] += 1;
        pB.outcomeCounts[outB.type] += 1;

        pA.matchHistory.push({
          macroRound: match.macroRound,
          isBye: false,
          matchId: match.matchId,
          opponentId: pB.id,
          myScore: match.scoreA,
          oppScore: match.scoreB,
          myAvg: outA.myAvg,
          oppAvg: outA.oppAvg,
          outcomeType: outA.type,
          outcomeLabel: outA.label,
          isExtremeOutcome: outA.isExtreme,
          cumulativeScoreAfter: pA.score,
        });
        pB.matchHistory.push({
          macroRound: match.macroRound,
          isBye: false,
          matchId: match.matchId,
          opponentId: pA.id,
          myScore: match.scoreB,
          oppScore: match.scoreA,
          myAvg: outB.myAvg,
          oppAvg: outB.oppAvg,
          outcomeType: outB.type,
          outcomeLabel: outB.label,
          isExtremeOutcome: outB.isExtreme,
          cumulativeScoreAfter: pB.score,
        });

        matches.push(match);

        // Update directional H2H statistics (row = A, col = B)
        const recordDirectional = (rowStrat, colStrat, rScore, cScore, rHist, cHist, matchId, outType) => {
          const cell = h2hStats[pairKey(rowStrat, colStrat)];
          cell.matchesCount += 1;
          cell.totalPlays += rHist.length;
          cell.rowScore += rScore;
          cell.colScore += cScore;
          cell.matchOutcomes[outType] += 1;
          for (let i = 0; i < rHist.length; i++) {
            const rm = rHist[i];
            const cm = cHist[i];
            if (rm === MOVE.COOPERATE) cell.rowCoops += 1;
            if (cm === MOVE.COOPERATE) cell.colCoops += 1;
            cell.outcomes[rm + cm] += 1;
          }
          if (rScore > cScore) cell.wins += 1;
          else if (rScore < cScore) cell.losses += 1;
          else cell.draws += 1;
          cell.matchIds.push(matchId);
        };

        if (match.aStrategy === match.bStrategy) {
          // Mirror match: count once cleanly from both sides' perspective for symmetry
          const cell = h2hStats[pairKey(match.aStrategy, match.bStrategy)];
          cell.matchesCount += 1;
          cell.totalPlays += match.historyA.length;
          cell.rowScore += (match.scoreA + match.scoreB) / 2;
          cell.colScore += (match.scoreA + match.scoreB) / 2;
          cell.matchOutcomes[outA.type] += 0.5;
          cell.matchOutcomes[outB.type] += 0.5;
          for (let i = 0; i < match.historyA.length; i++) {
            const ma = match.historyA[i];
            const mb = match.historyB[i];
            if (ma === MOVE.COOPERATE) cell.rowCoops += 0.5;
            if (mb === MOVE.COOPERATE) cell.rowCoops += 0.5;
            if (ma === MOVE.COOPERATE) cell.colCoops += 0.5;
            if (mb === MOVE.COOPERATE) cell.colCoops += 0.5;
            cell.outcomes[ma + mb] += 0.5;
            cell.outcomes[mb + ma] += 0.5;
          }
          if (match.scoreA === match.scoreB) {
            cell.draws += 1;
          } else {
            cell.wins += 0.5;
            cell.losses += 0.5;
          }
          cell.matchIds.push(match.matchId);
        } else {
          recordDirectional(
            match.aStrategy,
            match.bStrategy,
            match.scoreA,
            match.scoreB,
            match.historyA,
            match.historyB,
            match.matchId,
            outA.type
          );
          recordDirectional(
            match.bStrategy,
            match.aStrategy,
            match.scoreB,
            match.scoreA,
            match.historyB,
            match.historyA,
            match.matchId,
            outB.type
          );
        }
      }
      // Record bye entry if a prisoner sat out this macro-round
      if (roundSpec.bye !== null) {
        const pBye = prisonerById.get(roundSpec.bye);
        if (pBye) {
          pBye.matchHistory.push({
            macroRound: mIdx + 1,
            isBye: true,
            cumulativeScoreAfter: pBye.score,
          });
        }
      }
    }

    // Build leaderboards
    const individualLeaderboard = prisoners
      .map((p) => ({
        ...p,
        avgPerPlay: p.plays > 0 ? p.score / p.plays : 0,
        coopRate: p.plays > 0 ? p.cooperations / p.plays : 0,
      }))
      .sort((a, b) => b.score - a.score || b.avgPerPlay - a.avgPerPlay || a.id - b.id);

    const strategyLeaderboard = activeStrategyIds
      .map((sid) => {
        const strat = strategyRegistry.get(sid);
        const group = individualLeaderboard.filter((p) => p.strategyId === sid);
        const count = group.length;
        const totalScore = group.reduce((s, p) => s + p.score, 0);
        const totalStratPlays = group.reduce((s, p) => s + p.plays, 0);
        const totalStratCoops = group.reduce((s, p) => s + p.cooperations, 0);
        const totalWins = group.reduce((s, p) => s + p.matchesWon, 0);
        const totalDraws = group.reduce((s, p) => s + p.matchesDrawn, 0);
        const totalLosses = group.reduce((s, p) => s + p.matchesLost, 0);
        const outcomeCounts = createEmptyOutcomeCounts();
        for (const p of group) {
          for (const k of MATCH_OUTCOME_ORDER) {
            outcomeCounts[k] += p.outcomeCounts[k] || 0;
          }
        }
        const scores = group.map((p) => p.score);
        return {
          strategyId: sid,
          name: strat.name,
          englishName: strat.englishName,
          shortName: strat.shortName,
          code: strat.code,
          color: strat.color,
          count,
          avgScore: totalScore / count,
          avgPerPlay: totalStratPlays > 0 ? totalScore / totalStratPlays : 0,
          minScore: Math.min(...scores),
          maxScore: Math.max(...scores),
          coopRate: totalStratPlays > 0 ? totalStratCoops / totalStratPlays : 0,
          wins: totalWins,
          draws: totalDraws,
          losses: totalLosses,
          outcomeCounts,
        };
      })
      .sort((a, b) => b.avgScore - a.avgScore);

    const matchById = new Map();
    for (const m of matches) {
      matchById.set(m.matchId, m);
    }

    return {
      config: {
        counts: { ...counts },
        mode,
        macroRounds: effectiveMacroRounds,
        subRounds: effectiveSubRounds,
        totalSteps: globalStep,
        seed,
        payoffMatrix,
      },
      prisoners,
      prisonerById,
      activeStrategyIds,
      strategySeries,
      frames,
      matches,
      matchById,
      h2hStats,
      pairKey,
      individualLeaderboard,
      strategyLeaderboard,
      summary: {
        totalPrisoners: prisoners.length,
        totalMatches: matches.length,
        totalPlays,
        overallCoopRate: totalPlays > 0 ? totalCooperations / (totalPlays * 2) : 0,
        outcomes: globalOutcomes,
        topStrategy: strategyLeaderboard[0],
        topPrisoner: individualLeaderboard[0],
      },
      isEco: false,
    };
  }

  /**
   * Mechanism C: Ecological Energy Pool Evolution
   * - Every prisoner starts with initialEnergy (default 50).
   * - Each sub-round, payoff is added and upkeepCost (default 2.0) is deducted.
   * - At the end of each macro-round:
   *   1) Prisoners with energy <= killThreshold (default 0) are eliminated.
   *   2) Surviving prisoners with energy >= reproThreshold (default 100) split
   *      to spawn a same-strategy offspring (carrying initialEnergy), up to maxPopulation.
   *      When at maxPopulation, excess energy caps at reproThreshold.
   * - Stops early if total population hits 0 (total extinction).
   */
  function runEcoEvolutionSimulation(config) {
    const {
      counts,
      macroRounds = 50,
      subRounds = 8,
      seed = Math.floor(Math.random() * 1e9),
      payoffMatrix = DEFAULT_PAYOFF_MATRIX,
      eco: ecoInput = {},
    } = config;

    const eco = {
      initialEnergy: ecoInput.initialEnergy ?? DEFAULT_ECO_CONFIG.initialEnergy,
      upkeepCost: round2(ecoInput.upkeepCost ?? DEFAULT_ECO_CONFIG.upkeepCost),
      killThreshold: ecoInput.killThreshold ?? DEFAULT_ECO_CONFIG.killThreshold,
      reproThreshold: ecoInput.reproThreshold ?? DEFAULT_ECO_CONFIG.reproThreshold,
      maxPopulation: Math.max(4, Math.floor(ecoInput.maxPopulation ?? DEFAULT_ECO_CONFIG.maxPopulation)),
    };

    const rng = createRng(seed);
    const allStrategies = strategyRegistry.getAll();

    const prisoners = [];
    const activeStrategyIds = [];
    const strategyNextIndex = new Map();
    const strategyGroups = new Map();
    const prisonerById = new Map();
    let nextId = 1;

    function createPrisoner(strat, opts) {
      const stratIndex = strategyNextIndex.get(strat.id) || 1;
      strategyNextIndex.set(strat.id, stratIndex + 1);
      const prefix = strat.namePrefix || strat.shortName || strat.name;
      const p = {
        id: nextId++,
        strategyIndex: stratIndex,
        label: `${prefix}#${stratIndex}`,
        strategyId: strat.id,
        strategyName: strat.name,
        shortName: strat.shortName,
        color: strat.color,
        score: 0,
        plays: 0,
        cooperations: 0,
        defections: 0,
        defectsReceived: 0,
        coopsReceived: 0,
        _oppMemory: new Map(),
        matchesWon: 0,
        matchesDrawn: 0,
        matchesLost: 0,
        outcomeCounts: createEmptyOutcomeCounts(),
        scoreSeries: opts.scoreSeries,
        avgSeries: opts.avgSeries,
        energySeries: opts.energySeries,
        matchHistory: [],
        // Eco fields
        energy: opts.energy,
        peakEnergy: opts.energy,
        alive: true,
        bornMacroRound: opts.bornMacroRound,
        bornStep: opts.bornStep,
        diedMacroRound: null,
        diedStep: null,
        parentId: opts.parentId,
        generation: opts.generation,
        offspringCount: 0,
      };
      prisoners.push(p);
      prisonerById.set(p.id, p);
      strategyGroups.get(strat.id).push(p);
      return p;
    }

    for (const strat of allStrategies) {
      const count = Math.max(0, Math.floor(counts[strat.id] || 0));
      if (count > 0) {
        activeStrategyIds.push(strat.id);
        strategyGroups.set(strat.id, []);
        strategyNextIndex.set(strat.id, 1);
      }
      for (let i = 0; i < count; i++) {
        createPrisoner(strat, {
          energy: eco.initialEnergy,
          bornMacroRound: 0,
          bornStep: 0,
          parentId: null,
          generation: 1,
          scoreSeries: [0],
          avgSeries: [0],
          energySeries: [eco.initialEnergy],
        });
      }
    }

    if (prisoners.length < 2) {
      throw new Error('至少需要 2 名囚徒才能开始演化模拟。');
    }

    const initialPopulation = prisoners.length;
    const effectiveMaxPop = Math.max(eco.maxPopulation, initialPopulation);
    eco.maxPopulation = effectiveMaxPop;

    const maxMacroRounds = Math.max(1, Math.floor(macroRounds));
    const effectiveSubRounds = Math.max(1, Math.floor(subRounds));

    const strategySeries = {};
    const stratEcoMeta = {};
    for (const sid of activeStrategyIds) {
      const initC = strategyGroups.get(sid).length;
      strategySeries[sid] = {
        aliveCount: [initC],
        avgEnergy: [eco.initialEnergy],
        minEnergy: [eco.initialEnergy],
        maxEnergy: [eco.initialEnergy],
        avgScore: [0],
        minScore: [0],
        maxScore: [0],
        avgPerPlay: [0],
      };
      stratEcoMeta[sid] = {
        initialCount: initC,
        peakCount: initC,
        peakMacroRound: 0,
        totalBirths: 0,
        totalDeaths: 0,
        extinctMacroRound: null,
      };
    }

    const totalPopulationSeries = [initialPopulation];
    let peakPopulation = initialPopulation;
    let peakPopulationMacroRound = 0;

    // Head-to-head directional aggregates
    const h2hStats = {};
    for (const a of activeStrategyIds) {
      for (const b of activeStrategyIds) {
        h2hStats[pairKey(a, b)] = {
          rowStrategy: a,
          colStrategy: b,
          matchesCount: 0,
          totalPlays: 0,
          rowScore: 0,
          colScore: 0,
          rowCoops: 0,
          colCoops: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          matchOutcomes: createEmptyOutcomeCounts(),
          outcomes: { CC: 0, CD: 0, DC: 0, DD: 0 },
          matchIds: [],
        };
      }
    }

    const matches = [];
    const frames = [];

    let globalStep = 0;
    let totalPlays = 0;
    let totalCooperations = 0;
    const globalOutcomes = { CC: 0, CD: 0, DD: 0 };
    let totalBirths = 0;
    let totalDeaths = 0;
    let nextMatchId = 1;
    let executedMacroRounds = 0;
    let endedReason = 'completed';
    let extinctionMacroRound = null;
    let extinctionStep = null;

    function recordStepSnapshot(macroRoundNum, subRoundNum, byeId, frameDuels, stepDeaths, stepBirths) {
      let aliveNow = 0;
      const aliveByStrategy = {};

      for (const p of prisoners) {
        if (p.alive) {
          aliveNow++;
          p.scoreSeries.push(p.score);
          p.avgSeries.push(p.plays > 0 ? p.score / p.plays : 0);
          p.energySeries.push(p.energy);
        } else if (p.diedStep === globalStep) {
          p.scoreSeries.push(p.score);
          p.avgSeries.push(p.plays > 0 ? p.score / p.plays : 0);
          p.energySeries.push(0);
        } else {
          p.scoreSeries.push(null);
          p.avgSeries.push(null);
          p.energySeries.push(null);
        }
      }

      totalPopulationSeries.push(aliveNow);
      if (aliveNow > peakPopulation) {
        peakPopulation = aliveNow;
        peakPopulationMacroRound = macroRoundNum;
      }

      const strategyStandings = [];
      for (const sid of activeStrategyIds) {
        const group = strategyGroups.get(sid);
        let cAlive = 0;
        let sumEnergy = 0;
        let minEnergy = Infinity;
        let maxEnergy = -Infinity;
        let sumScore = 0;
        let minScore = Infinity;
        let maxScore = -Infinity;
        let sumAvg = 0;

        let justDiedCount = 0;
        let justDiedScoreSum = 0;
        let justDiedAvgSum = 0;

        for (const p of group) {
          if (p.alive) {
            cAlive++;
            sumEnergy += p.energy;
            if (p.energy < minEnergy) minEnergy = p.energy;
            if (p.energy > maxEnergy) maxEnergy = p.energy;
            sumScore += p.score;
            if (p.score < minScore) minScore = p.score;
            if (p.score > maxScore) maxScore = p.score;
            sumAvg += p.plays > 0 ? p.score / p.plays : 0;
          } else if (p.diedStep === globalStep) {
            justDiedCount++;
            justDiedScoreSum += p.score;
            justDiedAvgSum += p.plays > 0 ? p.score / p.plays : 0;
          }
        }

        aliveByStrategy[sid] = cAlive;
        strategySeries[sid].aliveCount.push(cAlive);

        if (cAlive > stratEcoMeta[sid].peakCount) {
          stratEcoMeta[sid].peakCount = cAlive;
          stratEcoMeta[sid].peakMacroRound = macroRoundNum;
        }
        if (cAlive === 0 && stratEcoMeta[sid].extinctMacroRound === null) {
          stratEcoMeta[sid].extinctMacroRound = macroRoundNum;
        }

        if (cAlive > 0) {
          const avgE = round2(sumEnergy / cAlive);
          const avgS = sumScore / cAlive;
          const avgP = sumAvg / cAlive;
          strategySeries[sid].avgEnergy.push(avgE);
          strategySeries[sid].minEnergy.push(minEnergy);
          strategySeries[sid].maxEnergy.push(maxEnergy);
          strategySeries[sid].avgScore.push(avgS);
          strategySeries[sid].minScore.push(minScore);
          strategySeries[sid].maxScore.push(maxScore);
          strategySeries[sid].avgPerPlay.push(avgP);
          strategyStandings.push({
            strategyId: sid,
            aliveCount: cAlive,
            avgEnergy: avgE,
            avgScore: avgS,
          });
        } else if (justDiedCount > 0) {
          strategySeries[sid].avgEnergy.push(0);
          strategySeries[sid].minEnergy.push(0);
          strategySeries[sid].maxEnergy.push(0);
          strategySeries[sid].avgScore.push(justDiedScoreSum / justDiedCount);
          strategySeries[sid].minScore.push(justDiedScoreSum / justDiedCount);
          strategySeries[sid].maxScore.push(justDiedScoreSum / justDiedCount);
          strategySeries[sid].avgPerPlay.push(justDiedAvgSum / justDiedCount);
          strategyStandings.push({
            strategyId: sid,
            aliveCount: 0,
            avgEnergy: 0,
            avgScore: 0,
          });
        } else {
          strategySeries[sid].avgEnergy.push(null);
          strategySeries[sid].minEnergy.push(null);
          strategySeries[sid].maxEnergy.push(null);
          strategySeries[sid].avgScore.push(null);
          strategySeries[sid].minScore.push(null);
          strategySeries[sid].maxScore.push(null);
          strategySeries[sid].avgPerPlay.push(null);
          strategyStandings.push({
            strategyId: sid,
            aliveCount: 0,
            avgEnergy: 0,
            avgScore: 0,
          });
        }
      }

      strategyStandings.sort(
        (x, y) => y.aliveCount - x.aliveCount || y.avgEnergy - x.avgEnergy || y.avgScore - x.avgScore
      );

      frames.push({
        step: globalStep,
        macroRound: macroRoundNum,
        subRound: subRoundNum,
        byeId,
        duels: frameDuels,
        coopRate: totalPlays > 0 ? totalCooperations / (totalPlays * 2) : 0,
        outcomes: { ...globalOutcomes },
        strategyStandings,
        totalAlive: aliveNow,
        aliveByStrategy,
        totalBirths,
        totalDeaths,
        events: {
          deaths: stepDeaths,
          births: stepBirths,
        },
      });

      return aliveNow;
    }

    for (let mIdx = 0; mIdx < maxMacroRounds; mIdx++) {
      const aliveList = prisoners.filter((p) => p.alive);
      if (aliveList.length === 0) {
        endedReason = 'extinction';
        break;
      }

      const macroRoundNum = mIdx + 1;
      const energyAtStart = new Map();
      for (const p of aliveList) {
        energyAtStart.set(p.id, p.energy);
      }

      const pool = aliveList.map((p) => p.id);
      shuffleInPlace(pool, rng);
      const pairs = [];
      let byeId = null;

      if (pool.length === 1) {
        byeId = pool[0];
      } else {
        for (let i = 0; i + 1 < pool.length; i += 2) {
          pairs.push([pool[i], pool[i + 1]]);
        }
        if (pool.length % 2 === 1) {
          byeId = pool[pool.length - 1];
        }
      }

      const isLoneSurvivor = pool.length === 1;
      const activeMatches = pairs.map(([idA, idB]) => {
        const pA = prisonerById.get(idA);
        const pB = prisonerById.get(idB);
        return {
          matchId: nextMatchId++,
          macroRound: macroRoundNum,
          aId: idA,
          bId: idB,
          aStrategy: pA.strategyId,
          bStrategy: pB.strategyId,
          historyA: [],
          historyB: [],
          scoreA: 0,
          scoreB: 0,
          rounds: [],
        };
      });

      const diedThisRound = new Set();
      const reproCountThisRound = new Map();
      let aliveAfterMacro = aliveList.length;

      for (let sIdx = 0; sIdx < effectiveSubRounds; sIdx++) {
        globalStep++;
        const frameDuels = [];
        const stepDeaths = [];
        const stepBirths = [];

        if (isLoneSurvivor) {
          // Lone survivor cannot find a partner and pays metabolic upkeep until starving
          const lone = prisonerById.get(byeId);
          lone.energy = round2(lone.energy - eco.upkeepCost);
        } else {
          for (const match of activeMatches) {
            const pA = prisonerById.get(match.aId);
            const pB = prisonerById.get(match.bId);
            const stratA = strategyRegistry.get(match.aStrategy);
            const stratB = strategyRegistry.get(match.bStrategy);

            const moveA = stratA.decide(
              buildDecisionContext({
                prisoner: pA,
                opponentId: pB.id,
                myHistory: match.historyA,
                opponentHistory: match.historyB,
                subRound: sIdx + 1,
                macroRound: macroRoundNum,
                isEco: true,
                rng,
              })
            );

            const moveB = stratB.decide(
              buildDecisionContext({
                prisoner: pB,
                opponentId: pA.id,
                myHistory: match.historyB,
                opponentHistory: match.historyA,
                subRound: sIdx + 1,
                macroRound: macroRoundNum,
                isEco: true,
                rng,
              })
            );

            const [ptsA, ptsB] = resolvePayoff(moveA, moveB, payoffMatrix);
            const deltaA = round2(ptsA - eco.upkeepCost);
            const deltaB = round2(ptsB - eco.upkeepCost);

            match.historyA.push(moveA);
            match.historyB.push(moveB);
            match.scoreA += ptsA;
            match.scoreB += ptsB;
            match.rounds.push({
              subRound: sIdx + 1,
              moveA,
              moveB,
              ptsA,
              ptsB,
              deltaA,
              deltaB,
            });

            pA.score += ptsA;
            pB.score += ptsB;
            pA.energy = round2(pA.energy + deltaA);
            pB.energy = round2(pB.energy + deltaB);
            if (pA.energy > pA.peakEnergy) pA.peakEnergy = pA.energy;
            if (pB.energy > pB.peakEnergy) pB.peakEnergy = pB.energy;

            pA.plays += 1;
            pB.plays += 1;
            if (moveA === MOVE.COOPERATE) {
              pA.cooperations += 1;
              pB.coopsReceived += 1;
              totalCooperations += 1;
            } else {
              pA.defections += 1;
              pB.defectsReceived += 1;
            }
            if (moveB === MOVE.COOPERATE) {
              pB.cooperations += 1;
              pA.coopsReceived += 1;
              totalCooperations += 1;
            } else {
              pB.defections += 1;
              pA.defectsReceived += 1;
            }

            totalPlays += 1;
            if (moveA === MOVE.COOPERATE && moveB === MOVE.COOPERATE) {
              globalOutcomes.CC += 1;
            } else if (moveA === MOVE.DEFECT && moveB === MOVE.DEFECT) {
              globalOutcomes.DD += 1;
            } else {
              globalOutcomes.CD += 1;
            }

            frameDuels.push({
              aId: pA.id,
              bId: pB.id,
              moveA,
              moveB,
              ptsA,
              ptsB,
              deltaA,
              deltaB,
              energyA: pA.energy,
              energyB: pB.energy,
            });
          }
        }

        // End of macro-round: execution (<= killThreshold) & reproduction (>= reproThreshold)
        if (sIdx === effectiveSubRounds - 1) {
          let currentAliveCount = 0;
          const survivors = [];

          for (const p of aliveList) {
            if (p.energy <= eco.killThreshold + 1e-9) {
              p.alive = false;
              p.diedMacroRound = macroRoundNum;
              p.diedStep = globalStep;
              p.energy = Math.min(0, p.energy);
              totalDeaths++;
              stratEcoMeta[p.strategyId].totalDeaths++;
              diedThisRound.add(p.id);
              stepDeaths.push({
                id: p.id,
                strategyId: p.strategyId,
                label: p.label,
                color: p.color,
              });
            } else {
              currentAliveCount++;
              survivors.push(p);
            }
          }

          // Eligible reproducers sorted by highest energy first (random tie-break)
          const eligible = survivors
            .filter((p) => p.energy >= eco.reproThreshold - 1e-9)
            .map((p) => ({ p, tie: rng() }))
            .sort((a, b) => b.p.energy - a.p.energy || a.tie - b.tie)
            .map((x) => x.p);

          for (const parent of eligible) {
            while (parent.energy >= eco.reproThreshold - 1e-9) {
              if (currentAliveCount < eco.maxPopulation) {
                parent.energy = round2(parent.energy - eco.initialEnergy);
                parent.offspringCount += 1;
                const strat = strategyRegistry.get(parent.strategyId);
                const padLen = globalStep; // indices 0 .. globalStep - 1 are null
                const child = createPrisoner(strat, {
                  energy: eco.initialEnergy,
                  bornMacroRound: macroRoundNum,
                  bornStep: globalStep,
                  parentId: parent.id,
                  generation: parent.generation + 1,
                  scoreSeries: new Array(padLen).fill(null),
                  avgSeries: new Array(padLen).fill(null),
                  energySeries: new Array(padLen).fill(null),
                });
                currentAliveCount++;
                totalBirths++;
                stratEcoMeta[parent.strategyId].totalBirths++;
                reproCountThisRound.set(parent.id, (reproCountThisRound.get(parent.id) || 0) + 1);
                stepBirths.push({
                  id: child.id,
                  parentId: parent.id,
                  strategyId: child.strategyId,
                  label: child.label,
                  parentLabel: parent.label,
                  color: child.color,
                });
              } else {
                // Carrying capacity reached: cap energy so hoarding doesn't distort dynamics
                parent.energy = eco.reproThreshold;
                break;
              }
            }
          }
        }

        aliveAfterMacro = recordStepSnapshot(
          macroRoundNum,
          sIdx + 1,
          byeId,
          frameDuels,
          stepDeaths,
          stepBirths
        );
      }

      // Finalize completed matches from this macro-round
      for (const match of activeMatches) {
        const pA = prisonerById.get(match.aId);
        const pB = prisonerById.get(match.bId);
        recordMatchMemory(pA, pB.id, match.historyA, match.historyB);
        recordMatchMemory(pB, pA.id, match.historyB, match.historyA);

        if (match.scoreA > match.scoreB) {
          pA.matchesWon += 1;
          pB.matchesLost += 1;
        } else if (match.scoreA < match.scoreB) {
          pB.matchesWon += 1;
          pA.matchesLost += 1;
        } else {
          pA.matchesDrawn += 1;
          pB.matchesDrawn += 1;
        }

        const outA = classifyMatchOutcome(match.scoreA, match.scoreB, match.rounds.length);
        const outB = classifyMatchOutcome(match.scoreB, match.scoreA, match.rounds.length);
        pA.outcomeCounts[outA.type] += 1;
        pB.outcomeCounts[outB.type] += 1;

        const netA = round2(match.scoreA - eco.upkeepCost * match.rounds.length);
        const netB = round2(match.scoreB - eco.upkeepCost * match.rounds.length);

        pA.matchHistory.push({
          macroRound: match.macroRound,
          isBye: false,
          matchId: match.matchId,
          opponentId: pB.id,
          myScore: match.scoreA,
          oppScore: match.scoreB,
          myAvg: outA.myAvg,
          oppAvg: outA.oppAvg,
          outcomeType: outA.type,
          outcomeLabel: outA.label,
          isExtremeOutcome: outA.isExtreme,
          cumulativeScoreAfter: pA.score,
          energyDelta: netA,
          energyAfter: pA.alive ? pA.energy : 0,
          diedAfter: diedThisRound.has(pA.id),
          reproducedCount: reproCountThisRound.get(pA.id) || 0,
        });
        pB.matchHistory.push({
          macroRound: match.macroRound,
          isBye: false,
          matchId: match.matchId,
          opponentId: pA.id,
          myScore: match.scoreB,
          oppScore: match.scoreA,
          myAvg: outB.myAvg,
          oppAvg: outB.oppAvg,
          outcomeType: outB.type,
          outcomeLabel: outB.label,
          isExtremeOutcome: outB.isExtreme,
          cumulativeScoreAfter: pB.score,
          energyDelta: netB,
          energyAfter: pB.alive ? pB.energy : 0,
          diedAfter: diedThisRound.has(pB.id),
          reproducedCount: reproCountThisRound.get(pB.id) || 0,
        });

        matches.push(match);

        const recordDirectional = (rowStrat, colStrat, rScore, cScore, rHist, cHist, matchId, outType) => {
          const cell = h2hStats[pairKey(rowStrat, colStrat)];
          cell.matchesCount += 1;
          cell.totalPlays += rHist.length;
          cell.rowScore += rScore;
          cell.colScore += cScore;
          cell.matchOutcomes[outType] += 1;
          for (let i = 0; i < rHist.length; i++) {
            const rm = rHist[i];
            const cm = cHist[i];
            if (rm === MOVE.COOPERATE) cell.rowCoops += 1;
            if (cm === MOVE.COOPERATE) cell.colCoops += 1;
            cell.outcomes[rm + cm] += 1;
          }
          if (rScore > cScore) cell.wins += 1;
          else if (rScore < cScore) cell.losses += 1;
          else cell.draws += 1;
          cell.matchIds.push(matchId);
        };

        if (match.aStrategy === match.bStrategy) {
          const cell = h2hStats[pairKey(match.aStrategy, match.bStrategy)];
          cell.matchesCount += 1;
          cell.totalPlays += match.historyA.length;
          cell.rowScore += (match.scoreA + match.scoreB) / 2;
          cell.colScore += (match.scoreA + match.scoreB) / 2;
          cell.matchOutcomes[outA.type] += 0.5;
          cell.matchOutcomes[outB.type] += 0.5;
          for (let i = 0; i < match.historyA.length; i++) {
            const ma = match.historyA[i];
            const mb = match.historyB[i];
            if (ma === MOVE.COOPERATE) cell.rowCoops += 0.5;
            if (mb === MOVE.COOPERATE) cell.rowCoops += 0.5;
            if (ma === MOVE.COOPERATE) cell.colCoops += 0.5;
            if (mb === MOVE.COOPERATE) cell.colCoops += 0.5;
            cell.outcomes[ma + mb] += 0.5;
            cell.outcomes[mb + ma] += 0.5;
          }
          if (match.scoreA === match.scoreB) {
            cell.draws += 1;
          } else {
            cell.wins += 0.5;
            cell.losses += 0.5;
          }
          cell.matchIds.push(match.matchId);
        } else {
          recordDirectional(
            match.aStrategy,
            match.bStrategy,
            match.scoreA,
            match.scoreB,
            match.historyA,
            match.historyB,
            match.matchId,
            outA.type
          );
          recordDirectional(
            match.bStrategy,
            match.aStrategy,
            match.scoreB,
            match.scoreA,
            match.historyB,
            match.historyA,
            match.matchId,
            outB.type
          );
        }
      }

      if (byeId !== null) {
        const pBye = prisonerById.get(byeId);
        if (pBye) {
          const startE = energyAtStart.get(pBye.id) ?? pBye.energy;
          pBye.matchHistory.push({
            macroRound: macroRoundNum,
            isBye: true,
            isIsolated: isLoneSurvivor,
            cumulativeScoreAfter: pBye.score,
            energyDelta: isLoneSurvivor ? round2((pBye.alive ? pBye.energy : 0) - startE) : 0,
            energyAfter: pBye.alive ? pBye.energy : 0,
            diedAfter: diedThisRound.has(pBye.id),
            reproducedCount: reproCountThisRound.get(pBye.id) || 0,
          });
        }
      }

      executedMacroRounds = macroRoundNum;

      if (aliveAfterMacro === 0) {
        endedReason = 'extinction';
        extinctionMacroRound = macroRoundNum;
        extinctionStep = globalStep;
        break;
      }
    }

    const finalPopulation = prisoners.filter((p) => p.alive).length;

    // Build leaderboards (eco sorts survivors first, then energy, then total score)
    const individualLeaderboard = prisoners
      .map((p) => {
        const endRound = p.alive ? executedMacroRounds : p.diedMacroRound;
        const lifespanRounds = Math.max(0, endRound - p.bornMacroRound);
        return {
          ...p,
          lifespanRounds,
          avgPerPlay: p.plays > 0 ? p.score / p.plays : 0,
          coopRate: p.plays > 0 ? p.cooperations / p.plays : 0,
        };
      })
      .sort(
        (a, b) =>
          (b.alive ? 1 : 0) - (a.alive ? 1 : 0) ||
          b.energy - a.energy ||
          b.score - a.score ||
          b.lifespanRounds - a.lifespanRounds ||
          a.id - b.id
      );

    const strategyLeaderboard = activeStrategyIds
      .map((sid) => {
        const strat = strategyRegistry.get(sid);
        const group = individualLeaderboard.filter((p) => p.strategyId === sid);
        const aliveGroup = group.filter((p) => p.alive);
        const meta = stratEcoMeta[sid];
        const totalEver = group.length;
        const totalScore = group.reduce((s, p) => s + p.score, 0);
        const totalStratPlays = group.reduce((s, p) => s + p.plays, 0);
        const totalStratCoops = group.reduce((s, p) => s + p.cooperations, 0);
        const totalWins = group.reduce((s, p) => s + p.matchesWon, 0);
        const totalDraws = group.reduce((s, p) => s + p.matchesDrawn, 0);
        const totalLosses = group.reduce((s, p) => s + p.matchesLost, 0);
        const outcomeCounts = createEmptyOutcomeCounts();
        for (const p of group) {
          for (const k of MATCH_OUTCOME_ORDER) {
            outcomeCounts[k] += p.outcomeCounts[k] || 0;
          }
        }
        const scores = group.map((p) => p.score);
        const avgFinalEnergy =
          aliveGroup.length > 0
            ? round2(aliveGroup.reduce((s, p) => s + p.energy, 0) / aliveGroup.length)
            : 0;
        const avgLifespan =
          group.length > 0
            ? round2(group.reduce((s, p) => s + p.lifespanRounds, 0) / group.length)
            : 0;

        return {
          strategyId: sid,
          name: strat.name,
          englishName: strat.englishName,
          shortName: strat.shortName,
          code: strat.code,
          color: strat.color,
          count: aliveGroup.length,
          initialCount: meta.initialCount,
          finalCount: aliveGroup.length,
          finalShare: finalPopulation > 0 ? aliveGroup.length / finalPopulation : 0,
          peakCount: meta.peakCount,
          peakMacroRound: meta.peakMacroRound,
          totalEver,
          totalBirths: meta.totalBirths,
          totalDeaths: meta.totalDeaths,
          extinctMacroRound: meta.extinctMacroRound,
          survived: aliveGroup.length > 0,
          avgFinalEnergy,
          avgLifespan,
          avgScore: totalEver > 0 ? totalScore / totalEver : 0,
          avgPerPlay: totalStratPlays > 0 ? totalScore / totalStratPlays : 0,
          minScore: scores.length > 0 ? Math.min(...scores) : 0,
          maxScore: scores.length > 0 ? Math.max(...scores) : 0,
          coopRate: totalStratPlays > 0 ? totalStratCoops / totalStratPlays : 0,
          wins: totalWins,
          draws: totalDraws,
          losses: totalLosses,
          outcomeCounts,
        };
      })
      .sort(
        (a, b) =>
          b.finalCount - a.finalCount ||
          b.avgFinalEnergy - a.avgFinalEnergy ||
          (b.extinctMacroRound ?? Infinity) - (a.extinctMacroRound ?? Infinity) ||
          b.avgPerPlay - a.avgPerPlay
      );

    const overallCoopRate = totalPlays > 0 ? totalCooperations / (totalPlays * 2) : 0;
    const ecoSummary = buildEcoSummary({
      endedReason,
      extinctionMacroRound,
      executedMacroRounds,
      maxMacroRounds,
      initialPopulation,
      finalPopulation,
      peakPopulation,
      peakPopulationMacroRound,
      totalBirths,
      totalDeaths,
      overallCoopRate,
      eco,
      strategyLeaderboard,
    });

    const matchById = new Map();
    for (const m of matches) {
      matchById.set(m.matchId, m);
    }

    return {
      isEco: true,
      config: {
        counts: { ...counts },
        mode: 'eco_evolution',
        macroRounds: executedMacroRounds,
        maxMacroRounds,
        subRounds: effectiveSubRounds,
        totalSteps: globalStep,
        seed,
        payoffMatrix,
        eco,
      },
      prisoners,
      prisonerById,
      activeStrategyIds,
      strategySeries,
      totalPopulationSeries,
      ecoSummary,
      frames,
      matches,
      matchById,
      h2hStats,
      pairKey,
      individualLeaderboard,
      strategyLeaderboard,
      summary: {
        totalPrisoners: initialPopulation,
        totalEverPrisoners: prisoners.length,
        finalPopulation,
        totalMatches: matches.length,
        totalPlays,
        overallCoopRate,
        outcomes: globalOutcomes,
        topStrategy: strategyLeaderboard[0],
        topPrisoner: individualLeaderboard[0],
      },
    };
  }

  function buildEcoSummary(info) {
    const {
      endedReason,
      extinctionMacroRound,
      executedMacroRounds,
      maxMacroRounds,
      initialPopulation,
      finalPopulation,
      peakPopulation,
      peakPopulationMacroRound,
      totalBirths,
      totalDeaths,
      overallCoopRate,
      eco,
      strategyLeaderboard,
    } = info;

    const byId = new Map(strategyLeaderboard.map((s) => [s.strategyId, s]));
    const coop = byId.get('always_cooperate');
    const defect = byId.get('always_defect');
    const tft = byId.get('tit_for_tat');
    const grim = byId.get('grim_trigger');
    const survivors = strategyLeaderboard.filter((s) => s.finalCount > 0);
    const extinctList = strategyLeaderboard
      .filter((s) => s.extinctMacroRound !== null)
      .sort((a, b) => a.extinctMacroRound - b.extinctMacroRound);

    let verdictType = 'completed';
    let verdictTitle = '生态演替完成';
    let narrative = '';

    if (finalPopulation === 0) {
      verdictType = 'extinction';
      verdictTitle = `全员灭绝 · 第 ${extinctionMacroRound} 代文明团灭`;
      if (coop && defect && coop.extinctMacroRound !== null && defect.extinctMacroRound !== null && coop.extinctMacroRound <= defect.extinctMacroRound) {
        narrative = `「永远合作」在第 ${coop.extinctMacroRound} 代被背叛者榨干灭绝；失去合作红利后，「永远背叛」陷入彼此互撕内耗，最终于第 ${defect.extinctMacroRound} 代全员饿死——印证了单纯善意易被淘汰、背叛人格无法独自存续。`;
      } else {
        narrative = `所有策略在激烈内耗中持续入不敷出（低于每回合 ${eco.upkeepCost.toFixed(1)} 代谢消耗），于第 ${extinctionMacroRound} 代能量耗尽团灭。`;
      }
    } else if (
      defect &&
      !defect.survived &&
      ((tft && tft.survived) || (grim && grim.survived))
    ) {
      verdictType = 'counter_win';
      const defenders = [tft, grim].filter((s) => s && s.survived).map((s) => `「${s.name}」`).join('与');
      verdictTitle = `反制生态胜出 · 背叛人格第 ${defect.extinctMacroRound} 代出局`;
      narrative = `${defenders}凭借合作红利稳步繁衍，同时将「永远背叛」拖入互撕消耗战，成功在第 ${defect.extinctMacroRound} 代将其彻底淘汰，终局存活 ${finalPopulation} 人。`;
    } else if (
      coop &&
      !coop.survived &&
      defect &&
      defect.survived &&
      survivors.length === 1 &&
      survivors[0].strategyId === 'always_defect'
    ) {
      verdictType = 'collapsing';
      verdictTitle = '背叛独存衰退期 · 文明濒临团灭';
      narrative = `「永远合作」已于第 ${coop.extinctMacroRound} 代被淘汰，池中仅剩 ${defect.finalCount} 名「永远背叛」正以每回合 -${(eco.upkeepCost - 1).toFixed(1)} 能量互相内耗（调高最大演化代数可观察其最终团灭）。`;
    } else if (finalPopulation >= eco.maxPopulation * 0.85 && overallCoopRate >= 0.72) {
      verdictType = 'thriving';
      const top = strategyLeaderboard[0];
      verdictTitle = `群体共赢稳态 · 存活 ${finalPopulation} / ${eco.maxPopulation} 人`;
      narrative = `群体维持高合作率（${(overallCoopRate * 100).toFixed(1)}%），能量稳步增长并繁衍至环境承载上限附近，当前主导人格为「${top.name}」（占 ${(top.finalShare * 100).toFixed(0)}%）。`;
    } else {
      verdictType = 'completed';
      const top = strategyLeaderboard[0];
      verdictTitle = `演替结束（共 ${executedMacroRounds} 代）· 存活 ${finalPopulation} 人`;
      narrative = `经过 ${executedMacroRounds} 代自然选择，累计繁衍 ${totalBirths} 次、斩杀 ${totalDeaths} 次，种群峰值 ${peakPopulation} 人，最终由「${top.name}」领跑（存活 ${top.finalCount} 人）。`;
    }

    return {
      endedReason,
      extinctionMacroRound,
      executedMacroRounds,
      maxMacroRounds,
      initialPopulation,
      finalPopulation,
      peakPopulation,
      peakPopulationMacroRound,
      totalBirths,
      totalDeaths,
      verdictType,
      verdictTitle,
      narrative,
      extinctList: extinctList.map((s) => ({
        strategyId: s.strategyId,
        name: s.name,
        color: s.color,
        extinctMacroRound: s.extinctMacroRound,
      })),
    };
  }

  global.PDSim = global.PDSim || {};
  global.PDSim.runSimulation = runSimulation;
})(window);
