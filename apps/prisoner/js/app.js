/**
 * Main UI Controller for Prisoner's Dilemma Simulator
 * Coordinates Configuration -> Live Battle Arena -> Results (Strategy Analysis & Linked Individual Analytics)
 */
(function (global) {
  'use strict';

  const {
    MOVE,
    DEFAULT_ECO_CONFIG,
    MATCH_OUTCOMES,
    MATCH_OUTCOME_ORDER,
    strategyRegistry,
    PRESETS,
    runSimulation,
    BattleArena,
    ScoreCurveChart,
    PopulationChart,
  } = global.PDSim;

  const state = {
    stage: 'config', // 'config' | 'arena' | 'results'
    resultsTab: 'strategy', // 'strategy' | 'individual'
    activePresetId: 'balanced',
    config: {
      mode: 'round_robin',
      macroRounds: 15,
      subRounds: 10,
      eco: {
        upkeepCost: DEFAULT_ECO_CONFIG.upkeepCost,
        maxPopulation: DEFAULT_ECO_CONFIG.maxPopulation,
      },
      counts: {
        always_cooperate: 4,
        always_defect: 4,
        tit_for_tat: 4,
        grim_trigger: 4,
        random: 4,
      },
    },
    sim: null,
    // Individual analytics state
    indLbFilter: 'all',
    selectedPrisonerId: null,
    indOppFilter: 'all',
    indOutcomeFilter: 'all',
    pinnedMacroRound: null,
    expandedMacroRounds: new Set(),
    chartExpanded: false,
    // Strategy H2H state
    selectedH2H: null,
    selectedMatchId: null,
  };

  let arena = null;
  let popChart = null;
  let stratChart = null;
  let indChart = null;

  function $(id) {
    return document.getElementById(id);
  }

  function formatInt(n) {
    return Math.round(n).toLocaleString('en-US');
  }

  function formatPct(ratio) {
    return (ratio * 100).toFixed(1) + '%';
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function buildOutcomeDistBarHtml(counts, large) {
    const total = MATCH_OUTCOME_ORDER.reduce((sum, k) => sum + (counts[k] || 0), 0);
    if (total <= 0) return '<span style="color:var(--muted);">—</span>';
    const titleParts = MATCH_OUTCOME_ORDER.filter((k) => (counts[k] || 0) > 0).map(
      (k) => `${MATCH_OUTCOMES[k].label} ${Number.isInteger(counts[k]) ? counts[k] : counts[k].toFixed(1)}场`
    );
    const segs = MATCH_OUTCOME_ORDER.map((k) => {
      const c = counts[k] || 0;
      if (c <= 0) return '';
      const pct = (c / total) * 100;
      return `<div class="dist-seg" style="width:${pct}%; background:${MATCH_OUTCOMES[k].color};"></div>`;
    }).join('');
    return `<div class="dist-bar ${large ? 'dist-bar-lg' : ''}" title="${escapeHtml(titleParts.join(' · '))}">${segs}</div>`;
  }

  function dominantOutcomeSummary(counts) {
    let bestKey = 'mixed';
    let bestVal = -1;
    let total = 0;
    for (const k of MATCH_OUTCOME_ORDER) {
      const v = counts[k] || 0;
      total += v;
      if (v > bestVal) {
        bestVal = v;
        bestKey = k;
      }
    }
    if (total <= 0) return { meta: MATCH_OUTCOMES.mixed, pct: 0 };
    return { meta: MATCH_OUTCOMES[bestKey], pct: (bestVal / total) * 100 };
  }

  /* ==================== STAGE & RESULTS TAB NAVIGATION ==================== */
  function setStage(stage) {
    if ((stage === 'arena' || stage === 'results') && !state.sim) return;

    if (state.stage === 'arena' && stage !== 'arena' && arena) {
      arena.pause();
    }

    state.stage = stage;

    $('view-config').classList.toggle('hidden', stage !== 'config');
    $('view-arena').classList.toggle('hidden', stage !== 'arena');
    $('view-results').classList.toggle('hidden', stage !== 'results');

    document.querySelectorAll('.stage-pill').forEach((btn) => {
      const s = btn.dataset.stage;
      btn.classList.toggle('active', s === stage);
      if (s === 'arena' || s === 'results') {
        btn.disabled = !state.sim;
      }
    });

    if (stage === 'arena' && arena && state.sim) {
      arena._resize();
      arena.render();
    } else if (stage === 'results' && state.sim) {
      requestAnimationFrame(() => resizeActiveResultsChart());
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setResultsTab(tab) {
    state.resultsTab = tab;
    $('results-tab-strategy').classList.toggle('hidden', tab !== 'strategy');
    $('results-tab-individual').classList.toggle('hidden', tab !== 'individual');

    document.querySelectorAll('[data-results-tab]').forEach((btn) => {
      const isActive = btn.dataset.resultsTab === tab;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    requestAnimationFrame(() => resizeActiveResultsChart());
  }

  function resizeActiveResultsChart() {
    if (state.resultsTab === 'strategy') {
      if (popChart && state.sim && state.sim.isEco) popChart.resize();
      if (stratChart) stratChart.resize();
    } else if (state.resultsTab === 'individual' && indChart) {
      indChart.resize();
    }
  }

  /* ==================== VIEW 1: CONFIGURATION ==================== */
  function renderPresets() {
    const bar = $('presets-bar');
    bar.innerHTML = PRESETS.map(
      (p) => `
      <button type="button" class="preset-chip ${p.isEco ? 'preset-eco' : ''} ${state.activePresetId === p.id ? 'active' : ''}" data-preset="${p.id}" title="${escapeHtml(p.desc)}">
        ${escapeHtml(p.name)}
      </button>`
    ).join('');

    bar.querySelectorAll('.preset-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = PRESETS.find((p) => p.id === btn.dataset.preset);
        if (!preset) return;
        state.activePresetId = preset.id;
        state.config.mode = preset.mode;
        state.config.macroRounds = preset.macroRounds;
        state.config.subRounds = preset.subRounds;
        state.config.counts = { ...preset.counts };
        if (preset.eco) {
          state.config.eco = {
            upkeepCost: preset.eco.upkeepCost ?? DEFAULT_ECO_CONFIG.upkeepCost,
            maxPopulation: preset.eco.maxPopulation ?? DEFAULT_ECO_CONFIG.maxPopulation,
          };
        }
        syncConfigUI();
      });
    });
  }

  function renderStrategyCards() {
    const container = $('strategy-list');
    const strategies = strategyRegistry.getAll();

    container.innerHTML = strategies
      .map((s) => {
        const count = state.config.counts[s.id] || 0;
        return `
        <div class="strategy-card ${count === 0 ? 'is-zero' : ''}" data-strat-card="${s.id}" style="--strat-color:${s.color}; --strat-soft:${s.colorSoft};">
          <div>
            <div class="strat-head">
              <span class="strat-dot"></span>
              <span class="strat-name">${escapeHtml(s.name)}</span>
              <span class="strat-code">${escapeHtml(s.code)}</span>
              <span class="strat-tag">${escapeHtml(s.tag)}</span>
            </div>
            <p class="strat-desc">${escapeHtml(s.description)}</p>
          </div>
          <div class="strat-controls">
            <div class="stepper">
              <button type="button" class="stepper-btn" data-delta="-1" data-strat="${s.id}" aria-label="减少">−</button>
              <input type="number" class="stepper-input" min="0" max="40" value="${count}" data-num-strat="${s.id}" />
              <button type="button" class="stepper-btn" data-delta="1" data-strat="${s.id}" aria-label="增加">+</button>
            </div>
            <input type="range" class="range-slider" min="0" max="30" value="${Math.min(30, count)}" data-range-strat="${s.id}" />
          </div>
        </div>`;
      })
      .join('');

    container.querySelectorAll('.stepper-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.strat;
        const delta = Number(btn.dataset.delta);
        updateStrategyCount(sid, (state.config.counts[sid] || 0) + delta);
      });
    });

    container.querySelectorAll('[data-num-strat]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const sid = inp.dataset.numStrat;
        const val = parseInt(inp.value, 10);
        updateStrategyCount(sid, Number.isNaN(val) ? 0 : val);
      });
    });

    container.querySelectorAll('[data-range-strat]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const sid = inp.dataset.rangeStrat;
        updateStrategyCount(sid, parseInt(inp.value, 10) || 0);
      });
    });
  }

  function updateStrategyCount(strategyId, rawValue) {
    const val = Math.max(0, Math.min(40, Math.floor(rawValue)));
    state.config.counts[strategyId] = val;
    state.activePresetId = null;

    const card = document.querySelector(`[data-strat-card="${strategyId}"]`);
    if (card) {
      card.classList.toggle('is-zero', val === 0);
      const numEl = card.querySelector(`[data-num-strat="${strategyId}"]`);
      const rangeEl = card.querySelector(`[data-range-strat="${strategyId}"]`);
      if (numEl && Number(numEl.value) !== val) numEl.value = val;
      if (rangeEl) rangeEl.value = Math.min(30, val);
    }

    document.querySelectorAll('.preset-chip').forEach((el) => el.classList.remove('active'));
    updateConfigMetrics();
  }

  function syncConfigUI() {
    renderPresets();
    renderStrategyCards();

    document.querySelectorAll('.mode-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.mode === state.config.mode);
    });

    const isEco = state.config.mode === 'eco_evolution';
    $('input-macro-rounds').max = isEco ? 120 : 80;
    $('input-macro-rounds').value = state.config.macroRounds;
    $('val-macro-rounds').textContent = state.config.macroRounds;
    $('input-sub-rounds').value = state.config.subRounds;
    $('val-sub-rounds').textContent = state.config.subRounds;

    $('input-eco-upkeep').value = state.config.eco.upkeepCost;
    $('val-eco-upkeep').textContent = state.config.eco.upkeepCost.toFixed(1);
    $('input-eco-maxpop').value = state.config.eco.maxPopulation;
    $('val-eco-maxpop').textContent = state.config.eco.maxPopulation;

    updateConfigMetrics();
  }

  function getTotalPrisoners() {
    return Object.values(state.config.counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
  }

  function formatSigned(val) {
    const rounded = Math.round(val * 10) / 10;
    const str = Number.isInteger(rounded) ? rounded.toFixed(1) : rounded.toFixed(1);
    return (rounded > 0 ? '+' : '') + str;
  }

  function updateConfigMetrics() {
    const total = getTotalPrisoners();
    $('pop-total-badge').textContent = `共 ${total} 名囚徒`;

    const stack = $('pop-stack');
    const strategies = strategyRegistry.getAll();
    stack.innerHTML = strategies
      .map((s) => {
        const c = state.config.counts[s.id] || 0;
        const pct = total > 0 ? (c / total) * 100 : 0;
        return `<div class="pop-stack-seg" style="width:${pct}%; background:${s.color};" title="${s.name}: ${c}人"></div>`;
      })
      .join('');

    const isRR = state.config.mode === 'round_robin';
    const isEco = state.config.mode === 'eco_evolution';
    $('macro-rounds-item').classList.toggle('hidden', isRR);
    $('round-robin-info').classList.toggle('hidden', !isRR);
    $('eco-params-box').classList.toggle('hidden', !isEco);

    $('input-macro-rounds').max = isEco ? 120 : 80;
    if (!isEco && state.config.macroRounds > 80) {
      state.config.macroRounds = 80;
      $('input-macro-rounds').value = 80;
      $('val-macro-rounds').textContent = 80;
    }

    $('label-macro-rounds').textContent = isEco ? '最大演化代数（大回合数）' : '大回合数（换对手次数）';
    $('unit-macro-rounds').textContent = isEco ? '代' : '轮';
    $('hint-macro-rounds').textContent = isEco
      ? '每代结束后结算能量斩杀（≤0）与分裂繁衍（≥100）；若全员灭绝则提前终止。'
      : '每进入一个新的大回合，池内所有囚徒重新洗牌随机配对。';

    $('label-sub-rounds').textContent = isRR
      ? '每对交手小回合数'
      : isEco
      ? '每代连打小回合数'
      : '小回合数（每次配对连打局数）';

    const upkeep = state.config.eco.upkeepCost;
    if (isEco) {
      const ccNet = 3 - upkeep;
      const ddNet = 1 - upkeep;
      const dcNet = 5 - upkeep;
      const cdNet = 0 - upkeep;
      $('eco-net-preview').textContent = `净能量：共赢 ${formatSigned(ccNet)} · 互撕 ${formatSigned(ddNet)} · 收割 ${formatSigned(dcNet)} / ${formatSigned(cdNet)}`;
      $('payoff-panel-title').textContent = `净能量矩阵（基础收益 − ${upkeep.toFixed(1)} 代谢）`;
      $('payoff-cc-val').textContent = `${formatSigned(ccNet)} / ${formatSigned(ccNet)}`;
      $('payoff-dd-val').textContent = `${formatSigned(ddNet)} / ${formatSigned(ddNet)}`;
      $('payoff-dc-val').textContent = `${formatSigned(dcNet)} / ${formatSigned(cdNet)}`;
      $('payoff-cd-val').textContent = `${formatSigned(cdNet)} / ${formatSigned(dcNet)}`;
    } else {
      $('payoff-panel-title').textContent = '经典收益矩阵（5 / 0 规则）';
      $('payoff-cc-val').textContent = '+3 / +3';
      $('payoff-dd-val').textContent = '+1 / +1';
      $('payoff-dc-val').textContent = '+5 / +0';
      $('payoff-cd-val').textContent = '+0 / +5';
    }

    const pairsPerMacro = Math.floor(total / 2);
    const effectiveMacro = isRR
      ? total < 2
        ? 0
        : total % 2 === 0
        ? total - 1
        : total
      : state.config.macroRounds;

    if (isRR) {
      const totalUniquePairs = total >= 2 ? (total * (total - 1)) / 2 : 0;
      $('round-robin-info').innerHTML =
        total >= 2
          ? `循环赛自动安排 <strong>${effectiveMacro}</strong> 个大回合，让全部 <strong>${totalUniquePairs}</strong> 对囚徒两两交锋一次${
              total % 2 === 1 ? '（每大回合 1 人轮空）' : ''
            }。`
          : '请至少添加 2 名囚徒。';
    }

    const totalSteps = effectiveMacro * state.config.subRounds;
    const totalPlays = isRR
      ? ((total * (total - 1)) / 2) * state.config.subRounds
      : effectiveMacro * pairsPerMacro * state.config.subRounds;

    if (isEco) {
      const effCap = Math.max(state.config.eco.maxPopulation, total);
      $('est-macro').textContent = formatInt(effectiveMacro);
      $('est-macro-lbl').textContent = '最大演化代数';
      $('est-steps').textContent = formatInt(totalSteps);
      $('est-steps-lbl').textContent = '上限推进步数';
      $('est-plays').textContent = `${formatInt(effCap)} 人`;
      $('est-plays-lbl').textContent = '环境承载上限';
    } else {
      $('est-macro').textContent = formatInt(effectiveMacro);
      $('est-macro-lbl').textContent = '大回合数';
      $('est-steps').textContent = formatInt(totalSteps);
      $('est-steps-lbl').textContent = '总推进步数';
      $('est-plays').textContent = formatInt(totalPlays);
      $('est-plays-lbl').textContent = '累计博弈次';
    }

    const errEl = $('config-error');
    const valid = total >= 2 && total <= 120;
    if (total < 2) {
      errEl.textContent = '池子里至少需要 2 名囚徒才能开始厮杀。';
      errEl.classList.remove('hidden');
    } else if (total > 120) {
      errEl.textContent = '单次模拟人数上限为 120 名囚徒，请适当调小人数。';
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }

    $('btn-start-sim').disabled = !valid;
    $('btn-instant-results').disabled = !valid;
  }

  /* ==================== RUN SIMULATION ==================== */
  function launchSimulation(skipToResults) {
    const total = getTotalPrisoners();
    if (total < 2 || total > 120) return;

    const sim = runSimulation({
      counts: state.config.counts,
      mode: state.config.mode,
      macroRounds: state.config.macroRounds,
      subRounds: state.config.subRounds,
      eco: { ...state.config.eco },
      seed: Math.floor(Math.random() * 1e9),
    });

    state.sim = sim;
    state.resultsTab = 'strategy';
    state.indLbFilter = 'all';
    state.selectedPrisonerId = sim.individualLeaderboard[0]?.id || null;
    state.indOppFilter = 'all';
    state.indOutcomeFilter = 'all';
    state.pinnedMacroRound = null;
    state.expandedMacroRounds = new Set();
    state.selectedH2H = pickDefaultH2H(sim);
    state.selectedMatchId = null;

    renderResultsView(sim);

    if (!arena) {
      arena = new BattleArena($('arena-canvas'), {
        onFrame: handleArenaFrame,
        onStateChange: handleArenaStateChange,
        onComplete: () => {
          $('arena-pulse-dot').classList.add('paused');
        },
      });
    }

    const autoSpeed = sim.frames.length > 350 ? 10 : sim.frames.length > 140 ? 3 : 1;
    arena.setSpeed(autoSpeed);
    updateSpeedButtons(autoSpeed);

    const scrubber = $('arena-scrubber');
    scrubber.min = 0;
    scrubber.max = Math.max(0, sim.frames.length - 1);
    scrubber.value = 0;

    if (skipToResults) {
      setStage('results');
      arena.load(sim);
    } else {
      setStage('arena');
      arena.load(sim);
      arena.play();
    }
  }

  function pickDefaultH2H(sim) {
    const ids = sim.activeStrategyIds;
    if (ids.length === 0) return null;
    const topId = sim.strategyLeaderboard[0].strategyId;
    for (const s of sim.strategyLeaderboard) {
      if (s.strategyId !== topId) {
        const cell = sim.h2hStats[sim.pairKey(topId, s.strategyId)];
        if (cell && cell.matchesCount > 0) {
          return { row: topId, col: s.strategyId };
        }
      }
    }
    return { row: ids[0], col: ids[0] };
  }

  /* ==================== VIEW 2: LIVE ARENA ==================== */
  function handleArenaFrame(index, frame) {
    const sim = state.sim;
    if (!sim || !frame) return;
    const isEco = Boolean(sim.isEco);

    $('arena-round-text').textContent = isEco
      ? `第 ${frame.macroRound} / ${sim.config.macroRounds} 代 · 小回合 ${frame.subRound} / ${sim.config.subRounds}`
      : `大回合 ${frame.macroRound} / ${sim.config.macroRounds} · 小回合 ${frame.subRound} / ${sim.config.subRounds}`;
    $('arena-scrubber').value = index;
    $('arena-step-counter').textContent = `${frame.step} / ${sim.config.totalSteps}`;

    const totalDuels = frame.outcomes.CC + frame.outcomes.CD + frame.outcomes.DD;
    $('live-coop-rate').textContent = formatPct(frame.coopRate);

    if (isEco) {
      $('live-duel-count').textContent = `${frame.totalAlive} / ${sim.config.eco.maxPopulation}`;
      $('live-duel-count').style.color = frame.totalAlive === 0 ? 'var(--red)' : 'var(--accent)';
      $('live-duel-lbl').textContent = '当前存活 / 环境上限';
      $('live-eco-stats').classList.remove('hidden');
      $('live-eco-births').textContent = `+${formatInt(frame.totalBirths)}`;
      $('live-eco-deaths').textContent = `-${formatInt(frame.totalDeaths)}`;
      $('live-standings-title').textContent = '人格实时种群分布';
      $('clash-feed-title').textContent = '本步演化事件与交锋';
    } else {
      $('live-duel-count').textContent = formatInt(totalDuels);
      $('live-duel-count').style.color = '';
      $('live-duel-lbl').textContent = '已累计交锋次';
      $('live-eco-stats').classList.add('hidden');
      $('live-standings-title').textContent = '人格实时均分榜';
      $('clash-feed-title').textContent = '本步交锋速报';
    }

    const ccPct = totalDuels > 0 ? (frame.outcomes.CC / totalDuels) * 100 : 0;
    const cdPct = totalDuels > 0 ? (frame.outcomes.CD / totalDuels) * 100 : 0;
    const ddPct = totalDuels > 0 ? (frame.outcomes.DD / totalDuels) * 100 : 0;

    $('bar-cc').style.width = ccPct + '%';
    $('bar-cd').style.width = cdPct + '%';
    $('bar-dd').style.width = ddPct + '%';
    $('lbl-cc').textContent = `双赢 ${formatInt(frame.outcomes.CC)}`;
    $('lbl-cd').textContent = `背叛 ${formatInt(frame.outcomes.CD)}`;
    $('lbl-dd').textContent = `双输 ${formatInt(frame.outcomes.DD)}`;

    if (isEco) {
      const cap = Math.max(1, sim.config.eco.maxPopulation);
      $('live-standings').innerHTML = frame.strategyStandings
        .map((item) => {
          const strat = strategyRegistry.get(item.strategyId);
          const w = item.aliveCount > 0 ? Math.max(3, (item.aliveCount / cap) * 100) : 0;
          const labelRight = item.aliveCount > 0 ? `${item.aliveCount}人` : '灭绝';
          const titleTip =
            item.aliveCount > 0
              ? `${strat.name}: 存活 ${item.aliveCount} 人，平均能量 ${item.avgEnergy.toFixed(1)}`
              : `${strat.name}: 已灭绝`;
          return `
          <div class="standing-row" title="${escapeHtml(titleTip)}" style="opacity:${item.aliveCount === 0 ? 0.45 : 1};">
            <div class="standing-name">
              <span class="strat-dot" style="background:${strat.color}; box-shadow:none; width:8px; height:8px;"></span>
              <span>${escapeHtml(strat.shortName)}</span>
            </div>
            <div class="standing-track">
              <div class="standing-fill" style="width:${w}%; background:${strat.color};"></div>
            </div>
            <div class="standing-score" style="color:${item.aliveCount === 0 ? 'var(--red)' : ''};">${labelRight}</div>
          </div>`;
        })
        .join('');
    } else {
      const maxAvg = Math.max(1, frame.strategyStandings[0]?.avgScore || 1);
      $('live-standings').innerHTML = frame.strategyStandings
        .map((item) => {
          const strat = strategyRegistry.get(item.strategyId);
          const w = Math.max(2, (item.avgScore / maxAvg) * 100);
          return `
          <div class="standing-row">
            <div class="standing-name">
              <span class="strat-dot" style="background:${strat.color}; box-shadow:none; width:8px; height:8px;"></span>
              <span>${escapeHtml(strat.shortName)}</span>
            </div>
            <div class="standing-track">
              <div class="standing-fill" style="width:${w}%; background:${strat.color};"></div>
            </div>
            <div class="standing-score">${item.avgScore.toFixed(1)}</div>
          </div>`;
        })
        .join('');
    }

    const feedItems = [];
    if (isEco && frame.events) {
      for (const d of frame.events.deaths.slice(0, 4)) {
        feedItems.push(`
          <div class="clash-item eco-event-death">
            <div class="clash-pair">
              <span style="color:var(--red); font-weight:700;">☠ ${escapeHtml(d.label)}</span>
              <span style="color:var(--muted);">能量耗尽</span>
            </div>
            <span class="clash-badge badge-cd">斩杀出局</span>
          </div>`);
      }
      for (const b of frame.events.births.slice(0, 4)) {
        feedItems.push(`
          <div class="clash-item eco-event-birth">
            <div class="clash-pair">
              <span style="color:${b.color}; font-weight:700;">✦ ${escapeHtml(b.parentLabel)}</span>
              <span style="color:var(--muted);">→</span>
              <span style="color:${b.color}; font-weight:700;">${escapeHtml(b.label)}</span>
            </div>
            <span class="clash-badge badge-cc">分裂繁衍</span>
          </div>`);
      }
    }

    const duelLimit = Math.max(2, 6 - feedItems.length);
    const sampleDuels = frame.duels.slice(0, duelLimit);
    for (const d of sampleDuels) {
      const pA = sim.prisonerById.get(d.aId);
      const pB = sim.prisonerById.get(d.bId);
      const isCC = d.moveA === MOVE.COOPERATE && d.moveB === MOVE.COOPERATE;
      const isDD = d.moveA === MOVE.DEFECT && d.moveB === MOVE.DEFECT;
      const badgeCls = isCC ? 'badge-cc' : isDD ? 'badge-dd' : 'badge-cd';
      const mA = d.moveA === MOVE.COOPERATE ? '合' : '背';
      const mB = d.moveB === MOVE.COOPERATE ? '合' : '背';
      const scoreText =
        isEco && typeof d.deltaA === 'number'
          ? `${mA}/${mB} · ${formatSigned(d.deltaA)}/${formatSigned(d.deltaB)}`
          : `${mA}/${mB} · +${d.ptsA}/+${d.ptsB}`;
      feedItems.push(`
        <div class="clash-item">
          <div class="clash-pair">
            <span style="color:${pA.color}; font-weight:700;">${escapeHtml(pA.label)}</span>
            <span style="color:var(--muted);">vs</span>
            <span style="color:${pB.color}; font-weight:700;">${escapeHtml(pB.label)}</span>
          </div>
          <span class="clash-badge ${badgeCls}">${scoreText}</span>
        </div>`);
    }

    if (feedItems.length === 0 && isEco && frame.totalAlive === 0) {
      feedItems.push(`<div class="clash-item eco-event-death"><span style="color:#fda4af;">☠ 池内已无存活个体，文明彻底灭绝。</span></div>`);
    }
    $('clash-feed').innerHTML = feedItems.join('');
  }

  function handleArenaStateChange(info) {
    $('btn-play-toggle').textContent = info.isPlaying ? '⏸ 暂停' : '▶ 继续播放';
    $('arena-pulse-dot').classList.toggle('paused', !info.isPlaying);
  }

  function updateSpeedButtons(speed) {
    document.querySelectorAll('.speed-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === speed);
    });
  }

  /* ==================== VIEW 3: RESULTS SHARED HEADER ==================== */
  function renderResultsView(sim) {
    const isEco = Boolean(sim.isEco);
    const modeLabel =
      sim.config.mode === 'round_robin'
        ? '全员循环赛'
        : isEco
        ? '生态演化战'
        : '随机匹配池';

    $('results-meta').textContent = isEco
      ? `${modeLabel} · 初始 ${sim.ecoSummary.initialPopulation} → 终局 ${sim.ecoSummary.finalPopulation} 人（上限 ${sim.config.eco.maxPopulation}） · 代谢 ${sim.config.eco.upkeepCost.toFixed(1)}/局 · ${sim.config.macroRounds} 代 × ${sim.config.subRounds} 局 · 种子 #${sim.config.seed}`
      : `${modeLabel} · ${sim.summary.totalPrisoners} 名囚徒 · ${sim.config.macroRounds} 大回合 × ${sim.config.subRounds} 小回合 · 种子 #${sim.config.seed}`;

    // Eco Verdict Banner
    const verdictEl = $('eco-verdict-banner');
    if (isEco && sim.ecoSummary) {
      const es = sim.ecoSummary;
      const milestonesHtml = es.extinctList
        .map(
          (ex) => `
          <span class="eco-milestone-pill">
            <span class="strat-dot" style="background:${ex.color}; box-shadow:none; width:7px; height:7px;"></span>
            <span>${escapeHtml(ex.name)}：第 ${ex.extinctMacroRound} 代灭绝</span>
          </span>`
        )
        .join('');
      verdictEl.className = `eco-verdict-banner verdict-${es.verdictType}`;
      verdictEl.innerHTML = `
        <div class="eco-verdict-head">
          <h3 class="eco-verdict-title">${escapeHtml(es.verdictTitle)}</h3>
          <span class="mono" style="font-size:0.78rem; color:var(--muted);">初始能量 ${sim.config.eco.initialEnergy} · ≤${sim.config.eco.killThreshold} 斩杀 · ≥${sim.config.eco.reproThreshold} 繁衍</span>
        </div>
        <p class="eco-verdict-desc">${escapeHtml(es.narrative)}</p>
        ${milestonesHtml ? `<div class="eco-milestones">${milestonesHtml}</div>` : ''}
      `;
    } else {
      verdictEl.className = 'eco-verdict-banner hidden';
      verdictEl.innerHTML = '';
    }

    const topStrat = sim.summary.topStrategy;
    const topP = sim.summary.topPrisoner;
    const o = sim.summary.outcomes;
    const totalP = Math.max(1, sim.summary.totalPlays);

    if (isEco) {
      const es = sim.ecoSummary;
      const allDead = es.finalPopulation === 0;
      $('kpi-grid').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">${allDead ? '生态结局' : '终局主导人格'}</div>
          ${
            allDead
              ? `<div class="kpi-value" style="color:var(--red);">☠ 全员灭绝</div>
                 <div class="kpi-sub">第 ${es.extinctionMacroRound} 代全部能量耗尽</div>`
              : `<div class="kpi-value" style="color:${topStrat.color};">
                   <span class="strat-dot" style="background:${topStrat.color};"></span>
                   ${escapeHtml(topStrat.name)}
                 </div>
                 <div class="kpi-sub">存活 ${topStrat.finalCount} 人（占 ${(topStrat.finalShare * 100).toFixed(0)}%）· 均能 ${topStrat.avgFinalEnergy.toFixed(1)}</div>`
          }
        </div>

        <div class="kpi-card">
          <div class="kpi-label">种群规模演变</div>
          <div class="kpi-value">${es.initialPopulation} → <span style="color:${allDead ? 'var(--red)' : 'var(--accent)'};">${es.finalPopulation}</span> <span style="font-size:0.85rem; color:var(--muted); font-weight:600;">人</span></div>
          <div class="kpi-sub">峰值 ${es.peakPopulation} 人（第 ${es.peakPopulationMacroRound} 代）· 上限 ${sim.config.eco.maxPopulation}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">繁衍与斩杀总计</div>
          <div class="kpi-value">
            <span style="color:var(--green);">+${formatInt(es.totalBirths)}</span>
            <span style="color:var(--muted); font-size:0.95rem;">/</span>
            <span style="color:var(--red);">-${formatInt(es.totalDeaths)}</span>
          </div>
          <div class="kpi-sub">累计诞生 ${formatInt(sim.summary.totalEverPrisoners)} 名个体 · ${formatInt(sim.summary.totalPlays)} 次交锋</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">全场合作率</div>
          <div class="kpi-value" style="color:var(--green);">${formatPct(sim.summary.overallCoopRate)}</div>
          <div class="kpi-sub">双赢 ${((o.CC / totalP) * 100).toFixed(0)}% · 背叛 ${((o.CD / totalP) * 100).toFixed(0)}% · 双输 ${((o.DD / totalP) * 100).toFixed(0)}%</div>
        </div>
      `;
    } else {
      $('kpi-grid').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">冠军人格（最高均分）</div>
          <div class="kpi-value" style="color:${topStrat.color};">
            <span class="strat-dot" style="background:${topStrat.color};"></span>
            ${escapeHtml(topStrat.name)}
          </div>
          <div class="kpi-sub">均分 ${topStrat.avgScore.toFixed(1)} · 场均 ${topStrat.avgPerPlay.toFixed(2)} 分/局</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">个人得分王 MVP</div>
          <div class="kpi-value" style="color:${topP.color};">
            <span class="strat-dot" style="background:${topP.color};"></span>
            <span>${escapeHtml(topP.label)}</span>
          </div>
          <div class="kpi-sub">总分 ${formatInt(topP.score)} · 合作率 ${formatPct(topP.coopRate)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">全场合作率</div>
          <div class="kpi-value" style="color:var(--green);">${formatPct(sim.summary.overallCoopRate)}</div>
          <div class="kpi-sub">双赢 ${((o.CC / totalP) * 100).toFixed(0)}% · 背叛 ${((o.CD / totalP) * 100).toFixed(0)}% · 双输 ${((o.DD / totalP) * 100).toFixed(0)}%</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">博弈总规模</div>
          <div class="kpi-value">${formatInt(sim.summary.totalPlays)} <span style="font-size:0.85rem; color:var(--muted); font-weight:600;">次交锋</span></div>
          <div class="kpi-sub">共 ${formatInt(sim.summary.totalMatches)} 场配对对决</div>
        </div>
      `;
    }

    // ---- Strategy Tab: Population Evolution Chart (Eco only) ----
    $('panel-population-chart').classList.toggle('hidden', !isEco);
    if (isEco) {
      if (!popChart) {
        popChart = new PopulationChart($('population-evolution-chart'), $('population-chart-tooltip'));
      }
      popChart.setChartStyle('stacked');
      popChart.setData(sim);
      syncPopChartControls();
      renderLegend($('pop-chart-legend'), sim, popChart, true);
    }

    // ---- Strategy Tab: Energy / Score Curves ----
    $('btn-strat-metric-energy').classList.toggle('hidden', !isEco);
    $('strat-chart-title').textContent = isEco ? '各人格能量与得分走势' : '各人格得分走势曲线';
    $('strat-chart-subtitle').textContent = isEco
      ? '展示存活群体的平均能量（含 0 斩杀线与 100 繁衍线）及队内区间，人格灭绝后曲线自动中止'
      : '展示各人格的平均曲线与队内最高/最低区间带，悬停查看任意回合详情';
    $('strat-lb-title').textContent = isEco ? '人格生态演替总榜' : '人格总榜';
    $('strat-lb-subtitle').textContent = isEco
      ? '各人格的初始与终局人数、灭绝代数、峰值规模、繁衍斩杀统计与合作率'
      : '各人格在本次实验中的平均总分、场均得分、队内波动与合作率';

    if (!stratChart) {
      stratChart = new ScoreCurveChart($('strategy-score-chart'), $('strategy-chart-tooltip'), {
        viewMode: 'strategy',
      });
    }
    stratChart.setMetric(isEco ? 'energy' : 'cumulative');
    stratChart.setData(sim);
    syncStrategyChartControls();
    renderLegend($('strat-chart-legend'), sim, stratChart, isEco);
    renderStrategyLeaderboard(sim);
    renderH2HMatrix(sim);
    renderH2HDrilldown(sim);

    // ---- Individual Tab ----
    $('btn-ind-metric-energy').classList.toggle('hidden', !isEco);
    if (!indChart) {
      indChart = new ScoreCurveChart($('individual-score-chart'), $('individual-chart-tooltip'), {
        viewMode: 'individual',
        onSelectMacroRound: handleChartMacroRoundClick,
      });
    }
    indChart.setMetric(isEco ? 'energy' : 'cumulative');
    indChart.setOnlySelected(false);
    indChart.setData(sim);
    indChart.setSelectedPrisoner(state.selectedPrisonerId);
    syncIndividualChartControls();

    const lbFilter = $('ind-lb-strategy-filter');
    lbFilter.innerHTML =
      '<option value="all">全部人格</option>' +
      sim.activeStrategyIds
        .map((sid) => `<option value="${sid}">${escapeHtml(strategyRegistry.get(sid).name)}</option>`)
        .join('');
    lbFilter.value = 'all';

    const oppFilter = $('ind-opp-filter');
    oppFilter.innerHTML =
      '<option value="all">全部对手</option>' +
      sim.activeStrategyIds
        .map((sid) => `<option value="${sid}">对手：${escapeHtml(strategyRegistry.get(sid).name)}</option>`)
        .join('');
    oppFilter.value = 'all';
    $('ind-outcome-filter').value = 'all';

    renderIndividualLeaderboard(sim);
    renderIndividualTrackingBadge(sim);
    renderIndividualHistory(sim);

    setResultsTab(state.resultsTab);
  }

  function renderLegend(container, sim, chartInstance, showEcoCounts) {
    container.innerHTML = sim.activeStrategyIds
      .map((sid) => {
        const s = strategyRegistry.get(sid);
        let suffix = `(${sim.config.counts[sid] || 0})`;
        if (showEcoCounts && sim.isEco) {
          const lb = sim.strategyLeaderboard.find((x) => x.strategyId === sid);
          if (lb) {
            suffix = `(${lb.initialCount}→${lb.finalCount})`;
          }
        }
        return `
        <button type="button" class="legend-chip" data-legend-strat="${sid}">
          <span class="strat-dot" style="background:${s.color}; box-shadow:none; width:8px; height:8px;"></span>
          <span>${escapeHtml(s.name)} ${suffix}</span>
        </button>`;
      })
      .join('');

    container.querySelectorAll('.legend-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const sid = chip.dataset.legendStrat;
        const visible = chartInstance.toggleStrategy(sid);
        chip.classList.toggle('is-hidden', !visible);
      });
    });
  }

  function syncPopChartControls() {
    if (!popChart) return;
    document.querySelectorAll('[data-pop-style]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.popStyle === popChart.chartStyle);
    });
  }

  function syncStrategyChartControls() {
    document.querySelectorAll('[data-strat-metric]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.stratMetric === stratChart.metric);
    });
  }

  function syncIndividualChartControls() {
    document.querySelectorAll('[data-ind-metric]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.indMetric === indChart.metric);
    });
    document.querySelectorAll('[data-ind-scope]').forEach((btn) => {
      const targetOnly = btn.dataset.indScope === 'only';
      btn.classList.toggle('active', targetOnly === indChart.onlySelected);
    });
    $('btn-clear-pin').classList.toggle('hidden', state.pinnedMacroRound === null);
    $('ind-chart-wrap').classList.toggle('is-expanded', state.chartExpanded);
    $('btn-chart-expand').textContent = state.chartExpanded ? '↕ 紧凑' : '↕ 展开';
  }

  /* ==================== TAB 1: STRATEGY LEADERBOARD & H2H ==================== */
  function renderStrategyLeaderboard(sim) {
    const table = $('strategy-lb-table');

    if (sim.isEco) {
      const maxFinal = Math.max(1, sim.config.eco.maxPopulation);
      table.innerHTML = `
        <thead>
          <tr>
            <th>排名</th>
            <th>人格策略</th>
            <th>初始 → 终局</th>
            <th>生态状态</th>
            <th>峰值</th>
            <th>繁衍 / 斩杀</th>
            <th>终局均能</th>
            <th>合作率</th>
            <th>对局性质分布</th>
          </tr>
        </thead>
        <tbody>
          ${sim.strategyLeaderboard
            .map((row, idx) => {
              const rank = idx + 1;
              const strat = strategyRegistry.get(row.strategyId);
              const barW = row.finalCount > 0 ? Math.max(4, (row.finalCount / maxFinal) * 100) : 0;
              const dom = dominantOutcomeSummary(row.outcomeCounts);
              const statusHtml = row.survived
                ? `<span class="status-pill is-alive">存活 ${(row.finalShare * 100).toFixed(0)}%</span>`
                : `<span class="status-pill is-dead">第 ${row.extinctMacroRound} 代灭绝</span>`;
              return `
              <tr style="opacity:${row.survived ? 1 : 0.78};">
                <td><span class="rank-badge ${rank <= 3 ? 'rank-' + rank : ''}">${rank}</span></td>
                <td>
                  <span class="strat-pill" style="background:${strat.colorSoft}; color:${strat.color};">
                    <span class="strat-dot" style="background:${strat.color}; box-shadow:none; width:7px; height:7px;"></span>
                    ${escapeHtml(row.name)}
                  </span>
                </td>
                <td>
                  <div class="score-bar-inline">
                    <span class="mono" style="font-weight:700; min-width:54px;">${row.initialCount} → ${row.finalCount}</span>
                    <div class="mini-track" style="width:52px;">
                      <div class="mini-fill" style="width:${barW}%; background:${strat.color};"></div>
                    </div>
                  </div>
                </td>
                <td>${statusHtml}</td>
                <td class="mono">${row.peakCount} <span style="color:var(--muted); font-size:0.72rem;">(R${row.peakMacroRound})</span></td>
                <td class="mono"><span style="color:var(--green);">+${row.totalBirths}</span>/<span style="color:var(--red);">-${row.totalDeaths}</span></td>
                <td class="mono" style="font-weight:700; color:${row.survived ? 'var(--accent)' : 'var(--muted)'};" title="场均得分 ${row.avgPerPlay.toFixed(2)} 分/局">${row.survived ? row.avgFinalEnergy.toFixed(1) : '0.0'}</td>
                <td class="mono">${formatPct(row.coopRate)}</td>
                <td>
                  <div class="score-bar-inline">
                    ${buildOutcomeDistBarHtml(row.outcomeCounts, false)}
                    <span style="font-size:0.73rem; color:${dom.meta.color}; font-weight:600;">${dom.meta.shortLabel} ${dom.pct.toFixed(0)}%</span>
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>`;
      return;
    }

    const maxAvg = Math.max(1, sim.strategyLeaderboard[0]?.avgScore || 1);

    table.innerHTML = `
      <thead>
        <tr>
          <th>排名</th>
          <th>人格策略</th>
          <th>人数</th>
          <th>平均总分</th>
          <th>场均得分</th>
          <th>队内区间 (低 ~ 高)</th>
          <th>合作率</th>
          <th>对局性质分布</th>
        </tr>
      </thead>
      <tbody>
        ${sim.strategyLeaderboard
          .map((row, idx) => {
            const rank = idx + 1;
            const strat = strategyRegistry.get(row.strategyId);
            const barW = (row.avgScore / maxAvg) * 100;
            const dom = dominantOutcomeSummary(row.outcomeCounts);
            return `
            <tr>
              <td><span class="rank-badge ${rank <= 3 ? 'rank-' + rank : ''}">${rank}</span></td>
              <td>
                <span class="strat-pill" style="background:${strat.colorSoft}; color:${strat.color};">
                  <span class="strat-dot" style="background:${strat.color}; box-shadow:none; width:7px; height:7px;"></span>
                  ${escapeHtml(row.name)}
                </span>
              </td>
              <td class="mono">${row.count}</td>
              <td>
                <div class="score-bar-inline">
                  <span class="mono" style="font-weight:700; min-width:52px;">${row.avgScore.toFixed(1)}</span>
                  <div class="mini-track">
                    <div class="mini-fill" style="width:${barW}%; background:${strat.color};"></div>
                  </div>
                </div>
              </td>
              <td class="mono" style="font-weight:700; color:var(--accent);">${row.avgPerPlay.toFixed(2)}</td>
              <td class="mono" style="color:var(--muted);">${formatInt(row.minScore)} ~ ${formatInt(row.maxScore)}</td>
              <td class="mono">${formatPct(row.coopRate)}</td>
              <td>
                <div class="score-bar-inline">
                  ${buildOutcomeDistBarHtml(row.outcomeCounts, true)}
                  <span style="font-size:0.74rem; color:${dom.meta.color}; font-weight:600;">${dom.meta.shortLabel} ${dom.pct.toFixed(0)}%</span>
                </div>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>`;
  }

  function getMatrixCellBg(rowAvg, colAvg) {
    const diff = rowAvg - colAvg;
    if (Math.abs(diff) < 0.08) {
      return rowAvg >= 2.5 ? 'rgba(16, 185, 129, 0.22)' : 'rgba(56, 189, 248, 0.12)';
    }
    const intensity = Math.min(0.46, 0.1 + (Math.abs(diff) / 3.5) * 0.36);
    return diff > 0
      ? `rgba(16, 185, 129, ${intensity.toFixed(2)})`
      : `rgba(244, 63, 94, ${intensity.toFixed(2)})`;
  }

  function renderH2HMatrix(sim) {
    const table = $('h2h-matrix');
    const orderedIds = sim.strategyLeaderboard.map((s) => s.strategyId);

    const headerCells = orderedIds
      .map((sid) => {
        const s = strategyRegistry.get(sid);
        return `<th><span style="color:${s.color};">${escapeHtml(s.shortName)}</span></th>`;
      })
      .join('');

    const rowsHtml = orderedIds
      .map((rowId) => {
        const rowStrat = strategyRegistry.get(rowId);
        const cells = orderedIds
          .map((colId) => {
            const stat = sim.h2hStats[sim.pairKey(rowId, colId)];
            const isSelected =
              state.selectedH2H &&
              state.selectedH2H.row === rowId &&
              state.selectedH2H.col === colId;

            if (!stat || stat.totalPlays === 0) {
              return `<td><div class="matrix-cell empty">—</div></td>`;
            }

            const rowAvg = stat.rowScore / stat.totalPlays;
            const colAvg = stat.colScore / stat.totalPlays;
            const bg = getMatrixCellBg(rowAvg, colAvg);

            return `
              <td>
                <div class="matrix-cell ${isSelected ? 'selected' : ''}"
                     data-h2h-row="${rowId}" data-h2h-col="${colId}"
                     style="background:${bg};"
                     title="点击查看 ${rowStrat.name} vs ${strategyRegistry.get(colId).name} 详细对决">
                  <div class="matrix-main-val">${rowAvg.toFixed(2)}</div>
                  <div class="matrix-sub-val">vs ${colAvg.toFixed(2)}</div>
                </div>
              </td>`;
          })
          .join('');

        return `
          <tr>
            <th class="row-hdr">
              <span class="strat-dot" style="display:inline-block; vertical-align:middle; margin-right:5px; width:8px; height:8px; background:${rowStrat.color}; box-shadow:none;"></span>
              ${escapeHtml(rowStrat.shortName)}
            </th>
            ${cells}
          </tr>`;
      })
      .join('');

    table.innerHTML = `
      <thead>
        <tr>
          <th class="row-hdr" style="color:var(--muted);">我方 \\ 对手</th>
          ${headerCells}
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>`;

    table.querySelectorAll('[data-h2h-row]').forEach((cell) => {
      cell.addEventListener('click', () => {
        state.selectedH2H = {
          row: cell.dataset.h2hRow,
          col: cell.dataset.h2hCol,
        };
        state.selectedMatchId = null;
        renderH2HMatrix(sim);
        renderH2HDrilldown(sim);
      });
    });
  }

  function renderH2HDrilldown(sim) {
    const box = $('h2h-drilldown');
    if (!state.selectedH2H) {
      box.innerHTML = '<p style="color:var(--muted); margin:0;">点击左侧对决矩阵中的任意格子查看详情。</p>';
      return;
    }

    const { row: rowId, col: colId } = state.selectedH2H;
    const rowStrat = strategyRegistry.get(rowId);
    const colStrat = strategyRegistry.get(colId);
    const stat = sim.h2hStats[sim.pairKey(rowId, colId)];

    if (!stat || stat.totalPlays === 0) {
      box.innerHTML = `
        <div class="dd-header">
          <div class="dd-versus">
            <span style="color:${rowStrat.color};">${escapeHtml(rowStrat.name)}</span>
            <span class="vs-chip">VS</span>
            <span style="color:${colStrat.color};">${escapeHtml(colStrat.name)}</span>
          </div>
        </div>
        <p style="color:var(--muted); margin:0;">本场模拟中这两类人格没有直接交锋记录。</p>`;
      return;
    }

    const rowAvg = stat.rowScore / stat.totalPlays;
    const colAvg = stat.colScore / stat.totalPlays;
    const rowCoopRate = stat.rowCoops / stat.totalPlays;
    const colCoopRate = stat.colCoops / stat.totalPlays;
    const dom = dominantOutcomeSummary(stat.matchOutcomes);

    const ccPct = (stat.outcomes.CC / stat.totalPlays) * 100;
    const dcPct = (stat.outcomes.DC / stat.totalPlays) * 100;
    const cdPct = (stat.outcomes.CD / stat.totalPlays) * 100;
    const ddPct = (stat.outcomes.DD / stat.totalPlays) * 100;

    const matchIds = stat.matchIds;
    if (!state.selectedMatchId || !matchIds.includes(state.selectedMatchId)) {
      state.selectedMatchId = matchIds[0];
    }

    const matchOptions = matchIds
      .slice(0, 60)
      .map((mid) => {
        const m = sim.matchById.get(mid);
        const flip = m.aStrategy !== rowId && m.bStrategy === rowId;
        const pRow = sim.prisonerById.get(flip ? m.bId : m.aId);
        const pCol = sim.prisonerById.get(flip ? m.aId : m.bId);
        const sRow = flip ? m.scoreB : m.scoreA;
        const sCol = flip ? m.scoreA : m.scoreB;
        return `<option value="${mid}" ${mid === state.selectedMatchId ? 'selected' : ''}>大回合 ${m.macroRound} · ${escapeHtml(pRow.label)} (${sRow}分) vs ${escapeHtml(pCol.label)} (${sCol}分)</option>`;
      })
      .join('');

    box.innerHTML = `
      <div class="dd-header">
        <div class="dd-versus">
          <span class="strat-pill" style="background:${rowStrat.colorSoft}; color:${rowStrat.color};">${escapeHtml(rowStrat.name)}</span>
          <span class="vs-chip">VS</span>
          <span class="strat-pill" style="background:${colStrat.colorSoft}; color:${colStrat.color};">${escapeHtml(colStrat.name)}</span>
        </div>
        <span class="mono" style="font-size:0.78rem; color:var(--muted);">共 ${stat.matchesCount} 场 · ${stat.totalPlays} 小回合</span>
      </div>

      <div class="dd-stats-row">
        <div class="dd-stat">
          <div class="dd-stat-lbl">场均得分对比</div>
          <div class="dd-stat-val">
            <span style="color:${rowStrat.color};">${rowAvg.toFixed(2)}</span>
            <span style="color:var(--muted); font-size:0.78rem;"> vs </span>
            <span style="color:${colStrat.color};">${colAvg.toFixed(2)}</span>
          </div>
        </div>
        <div class="dd-stat">
          <div class="dd-stat-lbl">双方合作率</div>
          <div class="dd-stat-val">
            <span style="color:${rowStrat.color};">${formatPct(rowCoopRate)}</span>
            <span style="color:var(--muted); font-size:0.78rem;"> / </span>
            <span style="color:${colStrat.color};">${formatPct(colCoopRate)}</span>
          </div>
        </div>
        <div class="dd-stat">
          <div class="dd-stat-lbl">主要对局性质</div>
          <div class="dd-stat-val" style="color:${dom.meta.color};">${dom.meta.label} <span style="font-size:0.76rem; color:var(--muted);">${dom.pct.toFixed(0)}%</span></div>
        </div>
      </div>

      <div class="dd-outcome-pills">
        <div class="dd-pill">
          <div class="dd-pill-k">双赢 (C/C)</div>
          <div class="dd-pill-v" style="color:var(--green);">${ccPct.toFixed(0)}%</div>
        </div>
        <div class="dd-pill">
          <div class="dd-pill-k">我方收割 (D/C)</div>
          <div class="dd-pill-v" style="color:#e879f9;">${dcPct.toFixed(0)}%</div>
        </div>
        <div class="dd-pill">
          <div class="dd-pill-k">我方被骗 (C/D)</div>
          <div class="dd-pill-v" style="color:var(--red);">${cdPct.toFixed(0)}%</div>
        </div>
        <div class="dd-pill">
          <div class="dd-pill-k">双输 (D/D)</div>
          <div class="dd-pill-v" style="color:var(--amber);">${ddPct.toFixed(0)}%</div>
        </div>
      </div>

      <div class="dd-match-picker">
        <label for="dd-match-select">抽样逐回合复盘：</label>
        <select id="dd-match-select" class="select-input">${matchOptions}</select>
      </div>

      <div id="move-strip-wrap" class="move-strip-wrap"></div>
    `;

    $('dd-match-select').addEventListener('change', (e) => {
      state.selectedMatchId = Number(e.target.value);
      renderMatchMoveStrip(sim, rowId);
    });

    renderMatchMoveStrip(sim, rowId);
  }

  /* ==================== TAB 2: INDIVIDUAL LINKED COCKPIT ==================== */
  function selectIndividualPrisoner(prisonerId) {
    if (!state.sim) return;
    state.selectedPrisonerId = prisonerId;
    state.pinnedMacroRound = null;
    state.expandedMacroRounds = new Set();

    if (indChart) {
      indChart.setSelectedPrisoner(prisonerId);
    }
    syncIndividualChartControls();
    renderIndividualTrackingBadge(state.sim);
    renderIndividualLeaderboard(state.sim);
    renderIndividualHistory(state.sim);
  }

  function stepSelectedPrisoner(delta) {
    if (!state.sim) return;
    const list = state.sim.individualLeaderboard;
    if (list.length === 0) return;
    const curIdx = list.findIndex((p) => p.id === state.selectedPrisonerId);
    const nextIdx = (curIdx + delta + list.length) % list.length;
    selectIndividualPrisoner(list[nextIdx].id);
  }

  function handleChartMacroRoundClick(macroRound) {
    if (!state.sim) return;
    if (state.indOppFilter !== 'all' || state.indOutcomeFilter !== 'all') {
      state.indOppFilter = 'all';
      state.indOutcomeFilter = 'all';
      $('ind-opp-filter').value = 'all';
      $('ind-outcome-filter').value = 'all';
    }

    state.pinnedMacroRound = macroRound;
    state.expandedMacroRounds.add(macroRound);
    if (indChart) {
      indChart.setHighlightMacroRound(macroRound, true);
    }
    syncIndividualChartControls();
    renderIndividualHistory(state.sim);

    const targetRow = document.querySelector(
      `#ind-history-list [data-macro-round="${macroRound}"]`
    );
    if (targetRow) {
      targetRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function updatePinnedRowStyles() {
    document.querySelectorAll('#ind-history-list [data-macro-round]').forEach((el) => {
      const m = Number(el.dataset.macroRound);
      el.classList.toggle('is-pinned-card', state.pinnedMacroRound === m);
    });
    document.querySelectorAll('.ribbon-seg').forEach((seg) => {
      const m = Number(seg.dataset.ribbonRound);
      seg.classList.toggle('is-pinned', state.pinnedMacroRound === m);
    });
  }

  function renderIndividualTrackingBadge(sim) {
    const p = sim.prisonerById.get(state.selectedPrisonerId) || sim.individualLeaderboard[0];
    const badge = $('ind-tracking-badge');
    if (!p) {
      badge.innerHTML = '';
      return;
    }
    const rank = sim.individualLeaderboard.findIndex((x) => x.id === p.id) + 1;
    const extra = sim.isEco
      ? p.alive
        ? `存活 · 能量 ${p.energy.toFixed(1)}`
        : `第${p.diedMacroRound}代斩杀`
      : `${formatInt(p.score)}分`;
    badge.innerHTML = `
      <span class="strat-dot" style="background:${p.color}; box-shadow:none; width:7px; height:7px;"></span>
      <span style="color:${p.color};">${escapeHtml(p.label)}</span>
      <span style="color:var(--muted); font-weight:500;">#${rank} · ${extra}</span>
    `;
  }

  function renderIndividualLeaderboard(sim) {
    const table = $('individual-lb-table');
    const filtered =
      state.indLbFilter === 'all'
        ? sim.individualLeaderboard
        : sim.individualLeaderboard.filter((p) => p.strategyId === state.indLbFilter);

    if (sim.isEco) {
      table.innerHTML = `
        <thead>
          <tr>
            <th>#</th>
            <th>囚徒</th>
            <th>状态</th>
            <th>能量</th>
            <th>繁衍</th>
            <th>战局</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((p) => {
              const globalRank = sim.individualLeaderboard.findIndex((x) => x.id === p.id) + 1;
              const strat = strategyRegistry.get(p.strategyId);
              const isSel = state.selectedPrisonerId === p.id;
              const statusBadge = p.alive
                ? `<span class="status-pill is-alive">存活</span>`
                : `<span class="status-pill is-dead">R${p.diedMacroRound}灭</span>`;
              return `
              <tr class="clickable-row ${isSel ? 'is-selected-row' : ''}" data-select-prisoner="${p.id}" style="opacity:${p.alive ? 1 : 0.72};" title="点击查看 ${escapeHtml(p.label)} 的能量走势与战绩历史（累计 ${formatInt(p.score)} 分）">
                <td><span class="rank-badge ${globalRank <= 3 ? 'rank-' + globalRank : ''}">${globalRank}</span></td>
                <td style="font-weight:700; color:${strat.color}; white-space:nowrap;">${escapeHtml(p.label)}</td>
                <td>${statusBadge}</td>
                <td class="mono" style="font-weight:700; color:${p.alive ? 'var(--accent)' : 'var(--red)'};">${p.alive ? p.energy.toFixed(0) : '0'}</td>
                <td class="mono" style="color:${p.offspringCount > 0 ? 'var(--green)' : 'var(--muted)'};">${p.offspringCount}</td>
                <td>${buildOutcomeDistBarHtml(p.outcomeCounts, false)}</td>
              </tr>`;
            })
            .join('')}
        </tbody>`;
    } else {
      table.innerHTML = `
        <thead>
          <tr>
            <th>#</th>
            <th>囚徒</th>
            <th>总分</th>
            <th>场均</th>
            <th>合作率</th>
            <th>战局性质分布</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((p) => {
              const globalRank = sim.individualLeaderboard.findIndex((x) => x.id === p.id) + 1;
              const strat = strategyRegistry.get(p.strategyId);
              const isSel = state.selectedPrisonerId === p.id;
              return `
              <tr class="clickable-row ${isSel ? 'is-selected-row' : ''}" data-select-prisoner="${p.id}" title="点击查看 ${escapeHtml(p.label)} 的走势曲线与战绩历史">
                <td><span class="rank-badge ${globalRank <= 3 ? 'rank-' + globalRank : ''}">${globalRank}</span></td>
                <td style="font-weight:700; color:${strat.color};">${escapeHtml(p.label)}</td>
                <td class="mono" style="font-weight:700;">${formatInt(p.score)}</td>
                <td class="mono" style="color:var(--accent); font-weight:700;">${p.avgPerPlay.toFixed(2)}</td>
                <td class="mono">${formatPct(p.coopRate)}</td>
                <td>${buildOutcomeDistBarHtml(p.outcomeCounts, false)}</td>
              </tr>`;
            })
            .join('')}
        </tbody>`;
    }

    table.querySelectorAll('[data-select-prisoner]').forEach((rowEl) => {
      rowEl.addEventListener('click', () => {
        selectIndividualPrisoner(Number(rowEl.dataset.selectPrisoner));
      });
    });
  }

  function buildMiniDotsHtml(rounds, flip) {
    const cap = Math.min(rounds.length, 16);
    let topDots = '';
    let botDots = '';
    for (let i = 0; i < cap; i++) {
      const r = rounds[i];
      const mTop = flip ? r.moveB : r.moveA;
      const mBot = flip ? r.moveA : r.moveB;
      const cTop =
        mTop === MOVE.COOPERATE
          ? mBot === MOVE.COOPERATE
            ? 'mdot-cc'
            : 'mdot-cs'
          : mBot === MOVE.COOPERATE
          ? 'mdot-dt'
          : 'mdot-dd';
      const cBot =
        mBot === MOVE.COOPERATE
          ? mTop === MOVE.COOPERATE
            ? 'mdot-cc'
            : 'mdot-cs'
          : mTop === MOVE.COOPERATE
          ? 'mdot-dt'
          : 'mdot-dd';
      topDots += `<span class="mdot ${cTop}"></span>`;
      botDots += `<span class="mdot ${cBot}"></span>`;
    }
    return `
      <div class="mini-dots-wrap" title="上排为我方出招，下排为对手出招（绿=共赢 红=背叛收割 橙=互相背叛 灰=被骗）">
        <div class="mini-dots-row">${topDots}</div>
        <div class="mini-dots-row">${botDots}</div>
      </div>`;
  }

  function renderIndividualHistory(sim) {
    const profileEl = $('ind-profile-bar');
    const listEl = $('ind-history-list');
    const p = sim.prisonerById.get(state.selectedPrisonerId) || sim.individualLeaderboard[0];
    if (!p) {
      profileEl.innerHTML = '';
      listEl.innerHTML = '';
      return;
    }

    const strat = strategyRegistry.get(p.strategyId);
    const rank = sim.individualLeaderboard.findIndex((x) => x.id === p.id) + 1;
    const avgPerPlay = p.plays > 0 ? p.score / p.plays : 0;
    const coopRate = p.plays > 0 ? p.cooperations / p.plays : 0;

    // Outcome summary chips
    const outcomeChipsHtml = MATCH_OUTCOME_ORDER.filter((k) => (p.outcomeCounts[k] || 0) > 0)
      .map((k) => {
        const meta = MATCH_OUTCOMES[k];
        return `<span class="ind-outcome-count" style="background:${meta.bgSoft}; color:${meta.color};">${meta.shortLabel} ${p.outcomeCounts[k]}</span>`;
      })
      .join('');

    // Career Outcome Ribbon (one clickable color segment per macro-round)
    const ribbonSegsHtml = p.matchHistory
      .map((entry) => {
        const isPinned = state.pinnedMacroRound === entry.macroRound;
        const color = entry.isBye ? '#475569' : MATCH_OUTCOMES[entry.outcomeType].color;
        const opp = entry.isBye ? null : sim.prisonerById.get(entry.opponentId);
        const title = entry.isBye
          ? `大回合 ${entry.macroRound} · 轮空`
          : `大回合 ${entry.macroRound} vs ${opp.label} · ${entry.outcomeLabel} (${entry.myScore}:${entry.oppScore})`;
        return `<button type="button" class="ribbon-seg ${isPinned ? 'is-pinned' : ''}" data-ribbon-round="${entry.macroRound}" style="background:${color};" title="${escapeHtml(title)}"></button>`;
      })
      .join('');

    const ecoProfileExtra = sim.isEco
      ? (() => {
          const parent = p.parentId ? sim.prisonerById.get(p.parentId) : null;
          const originTag = parent ? `第${p.generation}代 · 源自 ${parent.label}` : '创始代';
          const lifeTag = p.alive
            ? `<span class="status-pill is-alive">存活至终局</span>`
            : `<span class="status-pill is-dead">第 ${p.diedMacroRound} 代斩杀</span>`;
          return `
            ${lifeTag}
            <span class="status-pill is-repro">${escapeHtml(originTag)}</span>
          `;
        })()
      : '';

    const ecoStatsHtml = sim.isEco
      ? `
          <div class="ind-stat-chip"><span>能量</span><span style="color:${p.alive ? 'var(--accent)' : 'var(--red)'};">${p.alive ? p.energy.toFixed(1) : '0.0'}</span></div>
          <div class="ind-stat-chip"><span>繁衍</span><span style="color:var(--green);">${p.offspringCount}次</span></div>
          <div class="ind-stat-chip"><span>总分</span><span>${formatInt(p.score)}</span></div>
          <div class="ind-stat-chip"><span>合作率</span><span style="color:var(--green);">${formatPct(coopRate)}</span></div>
        `
      : `
          <div class="ind-stat-chip"><span>总分</span><span>${formatInt(p.score)}</span></div>
          <div class="ind-stat-chip"><span>场均</span><span style="color:var(--accent);">${avgPerPlay.toFixed(2)}</span></div>
          <div class="ind-stat-chip"><span>合作率</span><span style="color:var(--green);">${formatPct(coopRate)}</span></div>
        `;

    profileEl.innerHTML = `
      <div class="ind-profile-top">
        <div class="ind-profile-main">
          <span class="rank-badge ${rank <= 3 ? 'rank-' + rank : ''}">#${rank}</span>
          <span class="ind-profile-name" style="color:${strat.color};">${escapeHtml(p.label)}</span>
          <span class="strat-pill" style="background:${strat.colorSoft}; color:${strat.color};">${escapeHtml(strat.name)}</span>
          ${ecoProfileExtra}
          <div class="ind-outcome-summary">${outcomeChipsHtml}</div>
        </div>

        <div class="ind-profile-stats">
          ${ecoStatsHtml}
        </div>
      </div>

      <div class="career-ribbon-wrap">
        <span class="career-ribbon-label">生涯色带 (${p.matchHistory.length}${sim.isEco ? '代' : '轮'})</span>
        <div class="career-ribbon">${ribbonSegsHtml}</div>
      </div>
    `;

    // Wire Career Ribbon hover & click
    profileEl.querySelectorAll('.ribbon-seg').forEach((seg) => {
      const mRound = Number(seg.dataset.ribbonRound);
      seg.addEventListener('mouseenter', () => {
        if (indChart) indChart.setHighlightMacroRound(mRound, false);
      });
      seg.addEventListener('mouseleave', () => {
        if (indChart) indChart.clearHoverMacroRound();
      });
      seg.addEventListener('click', () => {
        handleChartMacroRoundClick(mRound);
      });
    });

    // Filter match entries
    const entries = p.matchHistory.filter((entry) => {
      if (entry.isBye) {
        return state.indOppFilter === 'all' && state.indOutcomeFilter === 'all';
      }
      const opp = sim.prisonerById.get(entry.opponentId);
      if (state.indOppFilter !== 'all' && opp.strategyId !== state.indOppFilter) {
        return false;
      }
      if (state.indOutcomeFilter !== 'all' && entry.outcomeType !== state.indOutcomeFilter) {
        return false;
      }
      return true;
    });

    // Update Expand/Collapse All button text
    const nonByeEntries = entries.filter((e) => !e.isBye);
    const allExpanded =
      nonByeEntries.length > 0 &&
      nonByeEntries.every((e) => state.expandedMacroRounds.has(e.macroRound));
    $('btn-toggle-expand-all').textContent = allExpanded ? '收起全部' : '展开全部';

    if (entries.length === 0) {
      listEl.innerHTML = '<div class="ind-empty-state">当前筛选条件下没有对应的对局记录。</div>';
      return;
    }

    listEl.innerHTML = entries
      .map((entry) => {
        const isPinned = state.pinnedMacroRound === entry.macroRound;
        if (entry.isBye) {
          const byeText = entry.isIsolated
            ? '孤立无援（无对手可匹配，持续扣除代谢能量）'
            : '本轮轮空（未配对）';
          const byeRight = sim.isEco
            ? `能量 ${entry.energyAfter.toFixed(1)}${entry.diedAfter ? ' · ☠斩杀' : ''}`
            : `累计 ${formatInt(entry.cumulativeScoreAfter)}`;
          return `
            <div class="ind-bye-card ${isPinned ? 'is-pinned-card' : ''}" data-macro-round="${entry.macroRound}">
              <span><span class="macro-badge">R${String(entry.macroRound).padStart(2, '0')}</span> ${byeText}</span>
              <span class="mono">${byeRight}</span>
            </div>`;
        }

        const match = sim.matchById.get(entry.matchId);
        const opp = sim.prisonerById.get(entry.opponentId);
        const oppStrat = strategyRegistry.get(opp.strategyId);
        const meta = MATCH_OUTCOMES[entry.outcomeType];
        const flip = match.aId !== p.id;
        const isExpanded = state.expandedMacroRounds.has(entry.macroRound);

        const miniDotsHtml = buildMiniDotsHtml(match.rounds, flip);
        const detailHtml = isExpanded
          ? `<div class="ind-row-detail"><div class="move-strip-wrap">${buildMoveStripHtml(
              p,
              opp,
              entry.myScore,
              entry.oppScore,
              match.rounds,
              flip
            )}</div></div>`
          : '';

        const ecoRowBadges = sim.isEco
          ? `${entry.reproducedCount > 0 ? `<span class="status-pill is-repro">✦ 繁衍+${entry.reproducedCount}</span>` : ''}${entry.diedAfter ? `<span class="status-pill is-dead">☠ 斩杀</span>` : ''}`
          : '';

        const rightEndHtml = sim.isEco
          ? `<span style="color:${entry.energyDelta >= 0 ? 'var(--green)' : 'var(--red)'}; font-weight:700;">${formatSigned(entry.energyDelta)}能</span>
             <span style="color:var(--muted); min-width:56px; text-align:right;">余 ${entry.energyAfter.toFixed(0)}</span>`
          : `<span class="row-avg-tag">均${entry.myAvg.toFixed(1)}</span>
             <span style="color:var(--muted); min-width:56px; text-align:right;">累计 ${formatInt(entry.cumulativeScoreAfter)}</span>`;

        return `
          <div class="ind-match-row ${isPinned ? 'is-pinned-card' : ''} ${isExpanded ? 'is-expanded' : ''}"
               data-macro-round="${entry.macroRound}"
               style="--row-accent:${meta.color};">
            <div class="ind-row-summary" data-toggle-round="${entry.macroRound}">
              <div class="ind-row-left">
                <span class="macro-badge">第${entry.macroRound}${sim.isEco ? '代' : '轮'}</span>
                <button type="button" class="opp-jump-btn" data-jump-prisoner="${opp.id}"
                        style="background:${oppStrat.colorSoft}; color:${oppStrat.color};"
                        title="点击切换到 ${escapeHtml(opp.label)} 的个人数据">
                  <span class="strat-dot" style="background:${oppStrat.color}; box-shadow:none; width:6px; height:6px;"></span>
                  ${escapeHtml(opp.label)}
                </button>
                <span class="outcome-pill" style="background:${meta.bgSoft}; color:${meta.color};">${escapeHtml(entry.outcomeLabel)}</span>
                ${miniDotsHtml}
                ${ecoRowBadges}
              </div>

              <div class="ind-row-right">
                <span><strong style="color:${strat.color};">${entry.myScore}</strong>:<strong style="color:${oppStrat.color};">${entry.oppScore}</strong></span>
                ${rightEndHtml}
                <span class="row-chevron">▾</span>
              </div>
            </div>
            ${detailHtml}
          </div>`;
      })
      .join('');

    // Wire hover linkage
    listEl.querySelectorAll('[data-macro-round]').forEach((row) => {
      const mRound = Number(row.dataset.macroRound);
      row.addEventListener('mouseenter', () => {
        if (indChart) indChart.setHighlightMacroRound(mRound, false);
      });
      row.addEventListener('mouseleave', () => {
        if (indChart) indChart.clearHoverMacroRound();
      });
    });

    // Click compact row to expand/collapse AND pin on chart
    listEl.querySelectorAll('[data-toggle-round]').forEach((summaryEl) => {
      summaryEl.addEventListener('click', (e) => {
        if (e.target.closest('[data-jump-prisoner]')) return;
        const mRound = Number(summaryEl.dataset.toggleRound);
        if (state.expandedMacroRounds.has(mRound)) {
          state.expandedMacroRounds.delete(mRound);
          if (state.pinnedMacroRound === mRound) {
            state.pinnedMacroRound = null;
            if (indChart) indChart.setHighlightMacroRound(null, true);
          }
        } else {
          state.expandedMacroRounds.add(mRound);
          state.pinnedMacroRound = mRound;
          if (indChart) indChart.setHighlightMacroRound(mRound, true);
        }
        syncIndividualChartControls();
        renderIndividualHistory(state.sim);
      });
    });

    // Opponent jump pill
    listEl.querySelectorAll('[data-jump-prisoner]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const oppId = Number(btn.dataset.jumpPrisoner);
        state.indOppFilter = 'all';
        state.indOutcomeFilter = 'all';
        $('ind-opp-filter').value = 'all';
        $('ind-outcome-filter').value = 'all';
        selectIndividualPrisoner(oppId);
      });
    });
  }

  /* ==================== SHARED MOVE STRIP HELPER ==================== */
  function tileClass(myMove, oppMove) {
    if (myMove === MOVE.COOPERATE && oppMove === MOVE.COOPERATE) return 'move-c-win';
    if (myMove === MOVE.COOPERATE && oppMove === MOVE.DEFECT) return 'move-c-sucker';
    if (myMove === MOVE.DEFECT && oppMove === MOVE.COOPERATE) return 'move-d-tempt';
    return 'move-d-mutual';
  }

  function buildMoveStripHtml(pTop, pBot, sTop, sBot, rounds, flip) {
    const cols = rounds.length;
    const hdrs = rounds.map((r) => `<div class="strip-round-hdr">R${r.subRound}</div>`).join('');

    const topTiles = rounds
      .map((r) => {
        const mTop = flip ? r.moveB : r.moveA;
        const mBot = flip ? r.moveA : r.moveB;
        const pts = flip ? r.ptsB : r.ptsA;
        return `
        <div class="move-tile ${tileClass(mTop, mBot)}" title="第${r.subRound}小回合: ${escapeHtml(
          pTop.label
        )} 选择${mTop === 'C' ? '合作' : '背叛'}，得 ${pts} 分">
          <span>${mTop === MOVE.COOPERATE ? '合' : '背'}</span>
          <span class="tile-pts">+${pts}</span>
        </div>`;
      })
      .join('');

    const botTiles = rounds
      .map((r) => {
        const mTop = flip ? r.moveB : r.moveA;
        const mBot = flip ? r.moveA : r.moveB;
        const pts = flip ? r.ptsA : r.ptsB;
        return `
        <div class="move-tile ${tileClass(mBot, mTop)}" title="第${r.subRound}小回合: ${escapeHtml(
          pBot.label
        )} 选择${mBot === 'C' ? '合作' : '背叛'}，得 ${pts} 分">
          <span>${mBot === MOVE.COOPERATE ? '合' : '背'}</span>
          <span class="tile-pts">+${pts}</span>
        </div>`;
      })
      .join('');

    return `
      <div class="move-strip-grid" style="grid-template-columns: auto repeat(${cols}, 36px);">
        <div class="strip-row-label" style="color:var(--muted); font-size:0.7rem;">小回合</div>
        ${hdrs}

        <div class="strip-row-label">
          <span class="strat-dot" style="background:${pTop.color}; box-shadow:none; width:7px; height:7px;"></span>
          <span>${escapeHtml(pTop.label)}</span>
          <span class="mono" style="color:${pTop.color};">(${sTop})</span>
        </div>
        ${topTiles}

        <div class="strip-row-label">
          <span class="strat-dot" style="background:${pBot.color}; box-shadow:none; width:7px; height:7px;"></span>
          <span>${escapeHtml(pBot.label)}</span>
          <span class="mono" style="color:${pBot.color};">(${sBot})</span>
        </div>
        ${botTiles}
      </div>`;
  }

  function renderMatchMoveStrip(sim, rowStrategyId) {
    const wrap = $('move-strip-wrap');
    const match = sim.matchById.get(state.selectedMatchId);
    if (!match) {
      wrap.innerHTML = '';
      return;
    }

    const flip = match.aStrategy !== rowStrategyId && match.bStrategy === rowStrategyId;
    const pTop = sim.prisonerById.get(flip ? match.bId : match.aId);
    const pBot = sim.prisonerById.get(flip ? match.aId : match.bId);
    const sTop = flip ? match.scoreB : match.scoreA;
    const sBot = flip ? match.scoreA : match.scoreB;

    wrap.innerHTML = buildMoveStripHtml(pTop, pBot, sTop, sBot, match.rounds, flip);
  }

  /* ==================== EVENT WIRING ==================== */
  function init() {
    syncConfigUI();

    document.querySelectorAll('.stage-pill').forEach((btn) => {
      btn.addEventListener('click', () => setStage(btn.dataset.stage));
    });

    document.querySelectorAll('[data-results-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setResultsTab(btn.dataset.resultsTab));
    });

    document.querySelectorAll('.mode-card').forEach((card) => {
      card.addEventListener('click', () => {
        const nextMode = card.dataset.mode;
        state.config.mode = nextMode;
        if (nextMode === 'eco_evolution' && state.config.macroRounds < 35) {
          state.config.macroRounds = 50;
          $('input-macro-rounds').max = 120;
          $('input-macro-rounds').value = 50;
          $('val-macro-rounds').textContent = 50;
        }
        state.activePresetId = null;
        document.querySelectorAll('.preset-chip').forEach((el) => el.classList.remove('active'));
        document.querySelectorAll('.mode-card').forEach((c) => {
          c.classList.toggle('active', c.dataset.mode === state.config.mode);
        });
        updateConfigMetrics();
      });
    });

    $('input-macro-rounds').addEventListener('input', (e) => {
      state.config.macroRounds = parseInt(e.target.value, 10) || 1;
      $('val-macro-rounds').textContent = state.config.macroRounds;
      state.activePresetId = null;
      document.querySelectorAll('.preset-chip').forEach((el) => el.classList.remove('active'));
      updateConfigMetrics();
    });

    $('input-sub-rounds').addEventListener('input', (e) => {
      state.config.subRounds = parseInt(e.target.value, 10) || 1;
      $('val-sub-rounds').textContent = state.config.subRounds;
      state.activePresetId = null;
      document.querySelectorAll('.preset-chip').forEach((el) => el.classList.remove('active'));
      updateConfigMetrics();
    });

    $('input-eco-upkeep').addEventListener('input', (e) => {
      state.config.eco.upkeepCost = Math.round((parseFloat(e.target.value) || 2.0) * 10) / 10;
      $('val-eco-upkeep').textContent = state.config.eco.upkeepCost.toFixed(1);
      state.activePresetId = null;
      document.querySelectorAll('.preset-chip').forEach((el) => el.classList.remove('active'));
      updateConfigMetrics();
    });

    $('input-eco-maxpop').addEventListener('input', (e) => {
      state.config.eco.maxPopulation = parseInt(e.target.value, 10) || 80;
      $('val-eco-maxpop').textContent = state.config.eco.maxPopulation;
      state.activePresetId = null;
      document.querySelectorAll('.preset-chip').forEach((el) => el.classList.remove('active'));
      updateConfigMetrics();
    });

    $('btn-start-sim').addEventListener('click', () => launchSimulation(false));
    $('btn-instant-results').addEventListener('click', () => launchSimulation(true));

    // Arena controls
    $('btn-play-toggle').addEventListener('click', () => arena && arena.togglePlay());
    $('btn-step-prev').addEventListener('click', () => arena && arena.stepBy(-1));
    $('btn-step-next').addEventListener('click', () => arena && arena.stepBy(1));
    $('arena-scrubber').addEventListener('input', (e) => {
      if (!arena) return;
      arena.pause();
      arena.seek(parseInt(e.target.value, 10) || 0);
    });
    document.querySelectorAll('.speed-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sp = Number(btn.dataset.speed);
        if (arena) arena.setSpeed(sp);
        updateSpeedButtons(sp);
      });
    });
    $('btn-arena-to-config').addEventListener('click', () => setStage('config'));
    $('btn-skip-to-results').addEventListener('click', () => setStage('results'));

    document.addEventListener('keydown', (e) => {
      if (state.stage === 'arena' && e.code === 'Space' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'INPUT') {
        e.preventDefault();
        if (arena) arena.togglePlay();
      }
    });

    // Results actions
    $('btn-replay-arena').addEventListener('click', () => {
      setStage('arena');
      if (arena) {
        arena.seek(0);
        arena.play();
      }
    });
    $('btn-rerun-seed').addEventListener('click', () => launchSimulation(true));
    $('btn-results-to-config').addEventListener('click', () => setStage('config'));

    // Population evolution chart style toggle
    document.querySelectorAll('[data-pop-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!popChart) return;
        popChart.setChartStyle(btn.dataset.popStyle);
        syncPopChartControls();
      });
    });

    // Strategy tab chart metric
    document.querySelectorAll('[data-strat-metric]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!stratChart) return;
        stratChart.setMetric(btn.dataset.stratMetric);
        syncStrategyChartControls();
      });
    });

    // Individual tab chart controls
    document.querySelectorAll('[data-ind-metric]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!indChart) return;
        indChart.setMetric(btn.dataset.indMetric);
        syncIndividualChartControls();
      });
    });

    document.querySelectorAll('[data-ind-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!indChart) return;
        indChart.setOnlySelected(btn.dataset.indScope === 'only');
        syncIndividualChartControls();
      });
    });

    $('btn-chart-expand').addEventListener('click', () => {
      state.chartExpanded = !state.chartExpanded;
      syncIndividualChartControls();
      // Wait for CSS height transition then resize canvas cleanly
      setTimeout(() => {
        if (indChart) indChart.resize();
      }, 220);
    });

    $('btn-clear-pin').addEventListener('click', () => {
      state.pinnedMacroRound = null;
      if (indChart) indChart.setHighlightMacroRound(null, true);
      syncIndividualChartControls();
      updatePinnedRowStyles();
    });

    // Individual leaderboard & history controls
    $('ind-lb-strategy-filter').addEventListener('change', (e) => {
      state.indLbFilter = e.target.value;
      if (state.sim) renderIndividualLeaderboard(state.sim);
    });

    $('btn-prev-prisoner').addEventListener('click', () => stepSelectedPrisoner(-1));
    $('btn-next-prisoner').addEventListener('click', () => stepSelectedPrisoner(1));

    $('ind-opp-filter').addEventListener('change', (e) => {
      state.indOppFilter = e.target.value;
      if (state.sim) renderIndividualHistory(state.sim);
    });

    $('ind-outcome-filter').addEventListener('change', (e) => {
      state.indOutcomeFilter = e.target.value;
      if (state.sim) renderIndividualHistory(state.sim);
    });

    $('btn-toggle-expand-all').addEventListener('click', () => {
      if (!state.sim) return;
      const p = state.sim.prisonerById.get(state.selectedPrisonerId);
      if (!p) return;
      const nonBye = p.matchHistory.filter((e) => !e.isBye);
      const allExpanded =
        nonBye.length > 0 && nonBye.every((e) => state.expandedMacroRounds.has(e.macroRound));
      if (allExpanded) {
        state.expandedMacroRounds.clear();
      } else {
        for (const e of nonBye) state.expandedMacroRounds.add(e.macroRound);
      }
      renderIndividualHistory(state.sim);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
