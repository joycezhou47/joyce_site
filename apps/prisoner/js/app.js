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
    MATCH_PALETTE,
    strategyRegistry,
    PRESETS,
    runSimulation,
    BattleArena,
    ScoreCurveChart,
    PopulationChart,
    formatActionLabel,
    createCustomStrategyEntry,
    Avatars,
    MatchStore,
    Commentary,
    I18n,
  } = global.PDSim;

  const t = (key, params) => (I18n ? I18n.t(key, params) : key);
  const stratName = (strat) => (I18n ? I18n.getStrategyName(strat) : strat ? strat.name : '');
  const stratShort = (strat) => (I18n ? I18n.getStrategyShortName(strat) : strat ? strat.shortName : '');
  const stratTag = (strat) => (I18n ? I18n.getStrategyTag(strat) : strat ? strat.tag : '');
  const stratDesc = (strat) => (I18n ? I18n.getStrategyDesc(strat) : strat ? strat.description : '');
  const pLabel = (p) => (I18n ? I18n.getPrisonerLabel(p) : p ? p.label : '');

  function avatarHtml(strategy, opts) {
    if (!Avatars || typeof Avatars.renderAvatarHtml !== 'function') return '';
    return Avatars.renderAvatarHtml(strategy, opts);
  }

  const API_BASE = (global.PRISONER_API_BASE || './api').replace(/\/+$/, '');

  const PROMPT_EXAMPLES = {
    zh: {
      grudge: {
        name: '跨轮记仇老六',
        prompt:
          '首回合善意合作。但我非常记仇：只要某个具体对手在之前任何一轮或本局背叛过我哪怕一次，以后无论隔多少代再遇到他，我都会直接背叛；对从未背叛过我的人则一直合作。',
      },
      low_hp: {
        name: '残血狂暴保命',
        prompt:
          '平时像以牙还牙一样首回合合作、随后模仿对手上一手；但在生态演化战中，一旦我的自身能量低于 28，为了活命就会立刻翻脸背叛抢能量；只要能量恢复到 35 以上就继续恢复正常合作策略。',
      },
      periodic: {
        name: '宽容周期偷袭',
        prompt:
          '平时对对手很宽容，只有对手在本局连续背叛我 2 次才会反击背叛；但是每到第 4、8、12 等 4 的倍数小回合时，我会偷偷背叛 1 次试探对方反应。',
      },
    },
    en: {
      grudge: {
        name: 'Grudge Holder',
        prompt:
          'Start by cooperating. I hold grudges across rounds: if a specific opponent has EVER defected against me in this match or any past round, defect against them forever whenever we meet again; otherwise always cooperate.',
      },
      low_hp: {
        name: 'Low-HP Berserker',
        prompt:
          'Normally play Tit-for-Tat (cooperate first, then copy opponent\'s last move). In Eco-Evolution mode, if my energy drops below 28, panic and defect to survive; once energy recovers to 35 or above, return to normal Tit-for-Tat.',
      },
      periodic: {
        name: 'Periodic Backstabber',
        prompt:
          'Generally forgiving: only retaliate with Defect if the opponent defected twice in a row in this match. However, on every 4th play (play 4, 8, 12, etc.), sneak in a single Defect to test them.',
      },
    },
  };

  const state = {
    stage: 'config', // 'config' | 'arena' | 'results'
    resultsTab: 'strategy', // 'strategy' | 'individual'
    activePresetId: 'eco_ecosystem',
    rulesOpen: false,
    advancedOpen: false,
    libraryFilter: 'all', // 'all' | 'builtin' | 'custom'
    librarySearch: '',
    poolOrder: ['always_cooperate', 'always_defect', 'tit_for_tat', 'grim_trigger', 'random'],
    poolColorSlot: new Map(),
    apiStatus: {
      checked: false,
      online: false,
      geminiConfigured: false,
      inviteRequired: false,
      model: '',
    },
    compiledDraft: null, // { author, name, prompt, inviteCode, blueprint, audition, warnings }
    config: {
      mode: 'eco_evolution',
      lastTournamentMode: 'round_robin',
      ecoMacroRounds: 65,
      tourneyMacroRounds: 15,
      macroRounds: 65,
      subRounds: 10,
      eco: {
        upkeepCost: DEFAULT_ECO_CONFIG.upkeepCost,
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
    // P2 Match Persistence & P1 AI Commentary hooks
    currentSavedMatchId: null,
    currentAiCommentary: null,
    commentaryStatus: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
    commentaryMeta: { model: '', cached: false, persisted: false },
    commentaryError: '',
    commentaryErrorInfo: null,
    autoCommentaryEnabled: Commentary ? Commentary.getAutoCommentaryEnabled() : true,
    commentaryAutoAttempted: false,
    commentaryRunToken: 0,
    activeReplaySnapshot: null,
    lastRunPoolOrder: [],
    lastRunPoolColorSlot: new Map(),
    isSavingMatch: false,
    inspectedStrategyId: null,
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
    const titleParts = MATCH_OUTCOME_ORDER.filter((k) => (counts[k] || 0) > 0).map((k) =>
      t('outcomeUnit', {
        label: I18n ? I18n.getOutcomeLabel(k, false) : MATCH_OUTCOMES[k].label,
        count: Number.isInteger(counts[k]) ? counts[k] : counts[k].toFixed(1),
      })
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
    const baseMeta = total <= 0 ? MATCH_OUTCOMES.mixed : MATCH_OUTCOMES[bestKey];
    const key = total <= 0 ? 'mixed' : bestKey;
    const meta = {
      ...baseMeta,
      label: I18n ? I18n.getOutcomeLabel(key, false) : baseMeta.label,
      shortLabel: I18n ? I18n.getOutcomeShortLabel(key) : baseMeta.shortLabel,
    };
    return { meta, pct: total <= 0 ? 0 : (bestVal / total) * 100 };
  }

  /* ==================== STAGE & RESULTS TAB NAVIGATION ==================== */
  function setStage(stage) {
    if ((stage === 'arena' || stage === 'results') && !state.sim) return;

    if (state.stage === 'arena' && stage !== 'arena' && arena) {
      arena.pause();
    }

    clearCommentarySpotlights();
    if (stage !== 'results') {
      cancelAutoCommentaryTimer();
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
      scheduleAutoCommentaryIfNeeded();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setResultsTab(tab) {
    state.resultsTab = tab;
    clearCommentarySpotlights();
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
    clearCommentarySpotlights();
    if (state.resultsTab === 'strategy') {
      if (popChart && state.sim && state.sim.isEco) popChart.resize();
      if (stratChart) stratChart.resize();
    } else if (state.resultsTab === 'individual' && indChart) {
      indChart.resize();
    }
  }

  /* ==================== VIEW 1: CONFIGURATION ==================== */
  function isEcoMode() {
    return state.config.mode === 'eco_evolution';
  }

  /**
   * Dynamically assign high-contrast, non-colliding match colors to personas
   * currently in the Active Match Pool so built-in and custom personas are equal
   * in the Persona Library and always legible in Arena/Charts.
   */
  function assignPoolColors() {
    const activeIds = state.poolOrder.filter((sid) => (state.config.counts[sid] || 0) > 0);
    state.poolOrder = activeIds;

    // Release slots of removed personas
    for (const sid of Array.from(state.poolColorSlot.keys())) {
      if (!activeIds.includes(sid)) {
        state.poolColorSlot.delete(sid);
      }
    }

    const usedSlots = new Set(state.poolColorSlot.values());
    let overflowIdx = 0;

    for (const sid of activeIds) {
      let slot = state.poolColorSlot.get(sid);
      if (slot === undefined) {
        let found = -1;
        for (let i = 0; i < MATCH_PALETTE.length; i++) {
          if (!usedSlots.has(i)) {
            found = i;
            break;
          }
        }
        slot = found >= 0 ? found : overflowIdx++ % MATCH_PALETTE.length;
        state.poolColorSlot.set(sid, slot);
        usedSlots.add(slot);
      }
      const pal = MATCH_PALETTE[slot % MATCH_PALETTE.length];
      strategyRegistry.setMatchColor(sid, pal.color, pal.soft);
    }
  }

  function addToPool(strategyId, defaultCount = 6) {
    if (!state.poolOrder.includes(strategyId)) {
      state.poolOrder.push(strategyId);
    }
    state.config.counts[strategyId] = Math.max(1, defaultCount);
    clearActivePresetHighlight();
    syncConfigUI();
  }

  function removeFromPool(strategyId) {
    state.config.counts[strategyId] = 0;
    state.poolOrder = state.poolOrder.filter((id) => id !== strategyId);
    state.poolColorSlot.delete(strategyId);
    clearActivePresetHighlight();
    syncConfigUI();
  }

  function renderPresets() {
    const bar = $('presets-bar');
    const ecoMode = isEcoMode();
    const visiblePresets = PRESETS.filter((p) => Boolean(p.isEco) === ecoMode);

    bar.innerHTML = visiblePresets
      .map(
        (p) => `
      <button type="button" class="preset-chip ${p.isEco ? 'preset-eco' : ''} ${state.activePresetId === p.id ? 'active' : ''}" data-preset="${p.id}" title="${escapeHtml(I18n ? I18n.getPresetDesc(p) : p.desc)}">
        ${escapeHtml(I18n ? I18n.getPresetName(p) : p.name)}
      </button>`
      )
      .join('');

    const activePreset = visiblePresets.find((p) => p.id === state.activePresetId);
    const descEl = $('active-preset-desc');
    if (activePreset) {
      descEl.textContent = t('presetDescPrefix', {
        desc: I18n ? I18n.getPresetDesc(activePreset) : activePreset.desc,
      });
      descEl.classList.remove('hidden');
    } else {
      descEl.classList.add('hidden');
      descEl.textContent = '';
    }

    bar.querySelectorAll('.preset-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = PRESETS.find((p) => p.id === btn.dataset.preset);
        if (!preset) return;
        state.activePresetId = preset.id;
        state.config.mode = preset.mode;
        if (preset.mode === 'eco_evolution') {
          state.config.ecoMacroRounds = preset.macroRounds;
        } else {
          state.config.lastTournamentMode = preset.mode;
          state.config.tourneyMacroRounds = preset.macroRounds;
        }
        state.config.macroRounds = preset.macroRounds;
        state.config.subRounds = preset.subRounds;
        state.config.counts = {};
        for (const s of strategyRegistry.getAll()) {
          state.config.counts[s.id] = preset.counts[s.id] || 0;
        }
        state.poolOrder = Object.keys(preset.counts).filter((id) => (preset.counts[id] || 0) > 0);
        state.poolColorSlot.clear();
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

  function renderLibrary() {
    const container = $('persona-library-list');
    const allStrategies = strategyRegistry.getAll();
    const builtinCount = allStrategies.filter((s) => s.source !== 'custom').length;
    const customCount = allStrategies.filter((s) => s.source === 'custom').length;

    // Update filter tab labels with live counts
    const btnAll = document.querySelector('[data-lib-filter="all"]');
    const btnBuiltin = document.querySelector('[data-lib-filter="builtin"]');
    const btnCustom = document.querySelector('[data-lib-filter="custom"]');
    if (btnAll) btnAll.textContent = t('filterAllCount', { n: allStrategies.length });
    if (btnBuiltin) btnBuiltin.textContent = t('filterBuiltinCount', { n: builtinCount });
    if (btnCustom) btnCustom.textContent = t('filterCustomCount', { n: customCount });

    const q = (state.librarySearch || '').trim().toLowerCase();
    const filtered = allStrategies.filter((s) => {
      const isCustom = s.source === 'custom';
      if (state.libraryFilter === 'builtin' && isCustom) return false;
      if (state.libraryFilter === 'custom' && !isCustom) return false;
      if (q) {
        const hay = `${s.name} ${s.englishName || ''} ${s.tag || ''} ${s.englishTag || ''} ${s.description || ''} ${s.englishDescription || ''} ${s.author || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    $('library-total-badge').textContent =
      filtered.length === allStrategies.length
        ? t('libTotalCount', { n: allStrategies.length })
        : t('libFilteredCount', { shown: filtered.length, total: allStrategies.length });

    if (filtered.length === 0) {
      if (state.libraryFilter === 'custom' && customCount === 0) {
        container.innerHTML = `
          <div class="library-empty">
            <div class="library-empty-title">${escapeHtml(t('libEmptyCustomTitle'))}</div>
            <p class="library-empty-desc">${escapeHtml(t('libEmptyCustomDesc'))}</p>
          </div>`;
      } else {
        container.innerHTML = `
          <div class="library-empty">
            <div class="library-empty-title">${escapeHtml(t('libEmptySearchTitle'))}</div>
            <p class="library-empty-desc">${escapeHtml(t('libEmptySearchDesc'))}</p>
          </div>`;
      }
      return;
    }

    container.innerHTML = filtered
      .map((s) => {
        const count = state.config.counts[s.id] || 0;
        const inPool = count > 0;
        const sourceBadge =
          s.source === 'custom'
            ? `<span class="lib-source-badge is-custom">${escapeHtml(t('badgeCustomBy', { author: s.author || t('anonymous') }))}</span>`
            : `<span class="lib-source-badge">${escapeHtml(t('badgeBuiltin'))}</span>`;

        const inspectBtn =
          s.source === 'custom'
            ? `<button type="button" class="lib-inspect-btn" data-lib-inspect="${s.id}" title="${escapeHtml(t('btnInspectRulesTitle'))}">${escapeHtml(t('btnInspectRules'))}</button>`
            : '';

        const actionBtn = inPool
          ? `<button type="button" class="lib-action-btn is-in-pool" data-lib-remove="${s.id}" title="${escapeHtml(t('btnInPoolTitle'))}">
               <span class="lib-match-dot" style="background:${s.color};"></span>
               <span>${escapeHtml(t('btnInPool'))}</span>
             </button>`
          : `<button type="button" class="lib-action-btn" data-lib-add="${s.id}">
               ${escapeHtml(t('btnAddToPool'))}
             </button>`;

        return `
        <div class="lib-row ${inPool ? 'is-selected' : ''}" data-lib-row="${s.id}">
          ${avatarHtml(s, { size: 36, neutral: !inPool })}
          <div class="lib-row-main">
            <div class="lib-row-head">
              <span class="lib-row-name">${escapeHtml(stratName(s))}</span>
              ${sourceBadge}
              <span class="lib-row-tag">${escapeHtml(stratTag(s))}</span>
            </div>
            <p class="lib-row-desc">${escapeHtml(stratDesc(s))}</p>
          </div>
          <div class="lib-row-action">
            ${inspectBtn}
            ${actionBtn}
          </div>
        </div>`;
      })
      .join('');

    container.querySelectorAll('[data-lib-add]').forEach((btn) => {
      btn.addEventListener('click', () => addToPool(btn.dataset.libAdd, 6));
    });

    container.querySelectorAll('[data-lib-remove]').forEach((btn) => {
      btn.addEventListener('click', () => removeFromPool(btn.dataset.libRemove));
    });

    container.querySelectorAll('[data-lib-inspect]').forEach((btn) => {
      btn.addEventListener('click', () => openInspectPersonaModal(btn.dataset.libInspect));
    });
  }

  function renderActivePool() {
    const container = $('active-pool-list');
    const total = getTotalPrisoners();
    const activeIds = state.poolOrder.filter((sid) => (state.config.counts[sid] || 0) > 0);

    if (activeIds.length === 0) {
      container.innerHTML = `
        <div class="pool-empty">
          <div class="pool-empty-title">${escapeHtml(t('poolEmptyTitle'))}</div>
          <p class="pool-empty-desc">${t('poolEmptyDesc')}</p>
        </div>`;
      return;
    }

    container.innerHTML = activeIds
      .map((sid) => {
        const s = strategyRegistry.get(sid);
        if (!s) return '';
        const count = state.config.counts[sid] || 0;
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        const sourceText =
          s.source === 'custom'
            ? t('badgeCustomBy', { author: s.author || t('anonymous') })
            : t('badgeBuiltin');
        return `
        <div class="pool-row" data-pool-row="${s.id}" style="border-left:3px solid ${s.color};">
          <div class="pool-row-left">
            ${avatarHtml(s, { size: 32 })}
            <div class="pool-row-meta">
              <div class="pool-row-name-line">
                <span class="pool-row-name">${escapeHtml(stratName(s))}</span>
                <span class="pool-row-source">${escapeHtml(sourceText)}</span>
              </div>
              <span class="pool-row-share" data-share-strat="${s.id}">${escapeHtml(t('poolSharePct', { pct }))}</span>
            </div>
          </div>
          <div class="pool-row-controls">
            <div class="stepper">
              <button type="button" class="stepper-btn" data-delta="-1" data-strat="${s.id}" aria-label="${escapeHtml(t('poolDecreaseAria'))}">−</button>
              <input type="number" class="stepper-input" min="1" max="40" value="${count}" data-num-strat="${s.id}" />
              <button type="button" class="stepper-btn" data-delta="1" data-strat="${s.id}" aria-label="${escapeHtml(t('poolIncreaseAria'))}">+</button>
            </div>
            <button type="button" class="pool-remove-btn" data-pool-remove="${s.id}" title="${escapeHtml(t('poolRemoveTitle'))}" aria-label="${escapeHtml(t('poolRemoveTitle'))}">✕</button>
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
      inp.addEventListener('focus', () => {
        inp.select();
      });
      inp.addEventListener('input', () => {
        const sid = inp.dataset.numStrat;
        const raw = inp.value.trim();
        if (raw === '') return;
        const val = parseInt(raw, 10);
        if (Number.isNaN(val) || val <= 0) return;
        updateStrategyCount(sid, val, { syncInputValue: val > 40 });
      });
      inp.addEventListener('blur', () => {
        const sid = inp.dataset.numStrat;
        const raw = inp.value.trim();
        const val = parseInt(raw, 10);
        if (raw === '' || Number.isNaN(val) || val < 1) {
          const fallback = Math.max(1, state.config.counts[sid] || 1);
          inp.value = fallback;
          updateStrategyCount(sid, fallback, { syncInputValue: true });
          return;
        }
        const clamped = Math.max(1, Math.min(40, Math.floor(val)));
        inp.value = clamped;
        updateStrategyCount(sid, clamped, { syncInputValue: true });
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          inp.blur();
        }
      });
    });

    container.querySelectorAll('[data-pool-remove]').forEach((btn) => {
      btn.addEventListener('click', () => removeFromPool(btn.dataset.poolRemove));
    });
  }

  function clearActivePresetHighlight() {
    state.activePresetId = null;
    document.querySelectorAll('.preset-chip').forEach((el) => el.classList.remove('active'));
    const descEl = $('active-preset-desc');
    if (descEl) {
      descEl.classList.add('hidden');
      descEl.textContent = '';
    }
  }

  function updateStrategyCount(strategyId, rawValue, { syncInputValue = true } = {}) {
    const val = Math.max(0, Math.min(40, Math.floor(rawValue)));
    if (val === 0) {
      removeFromPool(strategyId);
      return;
    }
    state.config.counts[strategyId] = val;
    if (!state.poolOrder.includes(strategyId)) {
      state.poolOrder.push(strategyId);
    }
    clearActivePresetHighlight();

    if (syncInputValue) {
      const row = document.querySelector(`[data-pool-row="${strategyId}"]`);
      if (row) {
        const numEl = row.querySelector(`[data-num-strat="${strategyId}"]`);
        if (numEl && Number(numEl.value) !== val) numEl.value = val;
      }
    }

    updateConfigMetrics();
  }

  function syncConfigUI() {
    const ecoMode = isEcoMode();
    assignPoolColors();

    document.querySelectorAll('.gameplay-card').forEach((card) => {
      const targetIsEco = card.dataset.gameplay === 'eco';
      card.classList.toggle('active', targetIsEco === ecoMode);
    });

    document.querySelectorAll('[data-tourney-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tourneyMode === state.config.mode);
    });

    document.querySelectorAll('[data-lib-filter]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.libFilter === state.libraryFilter);
    });

    renderPresets();
    renderLibrary();
    renderActivePool();

    $('input-macro-rounds').max = ecoMode ? 120 : 80;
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
    return (rounded > 0 ? '+' : '') + rounded.toFixed(1);
  }

  function updateConfigMetrics() {
    const activeIds = state.poolOrder.filter((sid) => (state.config.counts[sid] || 0) > 0);
    const total = getTotalPrisoners();
    const activeTypes = activeIds.length;

    $('pop-total-badge').textContent = t('poolTotalBadge', { n: total });
    $('pop-active-types').textContent = t('poolTypesBadge', { n: activeTypes });
    $('advanced-chevron').textContent = state.advancedOpen ? t('chevronCollapse') : t('chevronExpand');

    // Update each active pool row's live percentage badge
    for (const sid of activeIds) {
      const c = state.config.counts[sid] || 0;
      const shareEl = document.querySelector(`[data-share-strat="${sid}"]`);
      if (shareEl) {
        shareEl.textContent = c > 0 && total > 0 ? t('poolSharePct', { pct: Math.round((c / total) * 100) }) : '0%';
      }
    }

    const stack = $('pop-stack');
    stack.innerHTML = activeIds
      .map((sid) => {
        const s = strategyRegistry.get(sid);
        if (!s) return '';
        const c = state.config.counts[sid] || 0;
        const pct = total > 0 ? (c / total) * 100 : 0;
        return `<div class="pop-stack-seg" style="width:${pct}%; background:${s.color};" title="${escapeHtml(t('popStackTooltip', { name: stratName(s), count: c }))}"></div>`;
      })
      .join('');

    const isRR = state.config.mode === 'round_robin';
    const isEco = state.config.mode === 'eco_evolution';

    // Toggle advanced drawer sections by mode
    $('tournament-matchmaking-box').classList.toggle('hidden', isEco);
    $('round-robin-info').classList.toggle('hidden', !isRR);
    $('macro-rounds-item').classList.toggle('hidden', isRR);
    $('eco-upkeep-item').classList.toggle('hidden', !isEco);
    $('eco-maxpop-item').classList.toggle('hidden', !isEco);
    $('rules-eco-chips').classList.toggle('hidden', !isEco);

    $('input-macro-rounds').max = isEco ? 120 : 80;
    if (!isEco && state.config.macroRounds > 80) {
      state.config.macroRounds = 80;
      $('input-macro-rounds').value = 80;
      $('val-macro-rounds').textContent = 80;
    }

    $('label-macro-rounds').textContent = isEco ? t('labelMacroEco') : t('labelMacroTourney');
    $('unit-macro-rounds').textContent = isEco ? t('unitGen') : t('unitRound');
    $('hint-macro-rounds').textContent = isEco ? t('hintMacroEco') : t('hintMacroTourney');

    $('label-sub-rounds').textContent = isEco ? t('labelSubEco') : t('labelSubTourney');

    const upkeep = state.config.eco.upkeepCost;
    if (isEco) {
      const ccNet = 3 - upkeep;
      const ddNet = 1 - upkeep;
      const dcNet = 5 - upkeep;
      const cdNet = 0 - upkeep;
      $('eco-net-preview').textContent = t('ecoNetPreview', {
        cc: formatSigned(ccNet),
        dd: formatSigned(ddNet),
        dc: formatSigned(dcNet),
        cd: formatSigned(cdNet),
      });
      $('payoff-panel-title').textContent = t('payoffTitleEco', { upkeep: upkeep.toFixed(1) });
      $('payoff-cc-val').textContent = `${formatSigned(ccNet)} / ${formatSigned(ccNet)}`;
      $('payoff-dd-val').textContent = `${formatSigned(ddNet)} / ${formatSigned(ddNet)}`;
      $('payoff-dc-val').textContent = `${formatSigned(dcNet)} / ${formatSigned(cdNet)}`;
      $('payoff-cd-val').textContent = `${formatSigned(cdNet)} / ${formatSigned(dcNet)}`;
    } else {
      $('payoff-panel-title').textContent = t('payoffTitleClassic');
      $('payoff-cc-val').textContent = '+3 / +3';
      $('payoff-dd-val').textContent = '+1 / +1';
      $('payoff-dc-val').textContent = '+5 / +0';
      $('payoff-cd-val').textContent = '+0 / +5';
    }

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
          ? t('rrInfoHtml', {
              rounds: effectiveMacro,
              pairs: totalUniquePairs,
              bye: total % 2 === 1 ? t('rrByeSuffix') : '',
            })
          : t('rrNeedTwo');
    }

    const effCap = Math.max(state.config.eco.maxPopulation, total);

    // Update 1-line collapsed summary in Advanced Rules drawer
    if (isEco) {
      $('advanced-summary-text').textContent = t('advSummaryEco', {
        rounds: effectiveMacro,
        sub: state.config.subRounds,
        upkeep: upkeep.toFixed(1),
        cap: effCap,
      });
    } else if (isRR) {
      $('advanced-summary-text').textContent = t('advSummaryRR', { sub: state.config.subRounds });
    } else {
      $('advanced-summary-text').textContent = t('advSummaryRandom', {
        rounds: effectiveMacro,
        sub: state.config.subRounds,
      });
    }

    // Update Sticky Launch Dock 1-line summary
    if (isEco) {
      $('launch-summary-text').textContent = t('launchSummaryEco', {
        total,
        types: activeTypes,
        cap: effCap,
      });
    } else if (isRR) {
      $('launch-summary-text').textContent = t('launchSummaryRR', {
        total,
        types: activeTypes,
        rounds: effectiveMacro,
        sub: state.config.subRounds,
      });
    } else {
      $('launch-summary-text').textContent = t('launchSummaryRandom', {
        total,
        types: activeTypes,
        rounds: effectiveMacro,
        sub: state.config.subRounds,
      });
    }

    const errEl = $('config-error');
    const valid = total >= 2 && total <= 120;
    if (total < 2) {
      errEl.textContent = t('errMinPrisoners');
      errEl.classList.remove('hidden');
    } else if (total > 120) {
      errEl.textContent = t('errMaxPrisoners');
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }

    $('btn-start-sim').disabled = !valid;
    $('btn-instant-results').disabled = !valid;
  }

  /* ==================== RUN SIMULATION ==================== */
  function applySimulationToViews(sim, skipToResults) {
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

    const renderAll = () => {
      renderResultsView(sim);
      renderSavedMatchBar();
      renderCommentaryCard();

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
    };

    if (state.activeReplaySnapshot && MatchStore) {
      MatchStore.withReplayOverlay(renderAll);
    } else {
      renderAll();
    }
  }

  function launchSimulation(skipToResults) {
    const total = getTotalPrisoners();
    if (total < 2 || total > 120) return;

    assignPoolColors();
    state.lastRunPoolOrder = state.poolOrder.slice();
    state.lastRunPoolColorSlot = new Map(state.poolColorSlot);

    // Starting a fresh live run clears any previously saved match / replay snapshot state
    state.currentSavedMatchId = null;
    resetCommentaryState(null);
    state.activeReplaySnapshot = null;
    if (MatchStore) {
      MatchStore.clearReplayOverlay();
      MatchStore.updateUrlMatchParam(null);
    }

    const sim = runSimulation({
      counts: state.config.counts,
      mode: state.config.mode,
      macroRounds: state.config.macroRounds,
      subRounds: state.config.subRounds,
      eco: { ...state.config.eco },
      seed: Math.floor(Math.random() * 1e9),
    });

    applySimulationToViews(sim, skipToResults);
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
      ? t('arenaRoundEco', {
          macro: frame.macroRound,
          maxMacro: sim.config.macroRounds,
          sub: frame.subRound,
          maxSub: sim.config.subRounds,
        })
      : t('arenaRoundTourney', {
          macro: frame.macroRound,
          maxMacro: sim.config.macroRounds,
          sub: frame.subRound,
          maxSub: sim.config.subRounds,
        });
    $('arena-scrubber').value = index;
    $('arena-step-counter').textContent = `${frame.step} / ${sim.config.totalSteps}`;

    const totalDuels = frame.outcomes.CC + frame.outcomes.CD + frame.outcomes.DD;
    $('live-coop-rate').textContent = formatPct(frame.coopRate);

    if (isEco) {
      $('live-duel-count').textContent = `${frame.totalAlive} / ${sim.config.eco.maxPopulation}`;
      $('live-duel-count').style.color = frame.totalAlive === 0 ? 'var(--red)' : 'var(--accent)';
      $('live-duel-lbl').textContent = t('liveAliveCapLbl');
      $('live-eco-stats').classList.remove('hidden');
      $('live-eco-births').textContent = `+${formatInt(frame.totalBirths)}`;
      $('live-eco-deaths').textContent = `-${formatInt(frame.totalDeaths)}`;
      $('live-standings-title').textContent = t('liveStandingsEcoTitle');
      $('clash-feed-title').textContent = t('clashFeedEcoTitle');
    } else {
      $('live-duel-count').textContent = formatInt(totalDuels);
      $('live-duel-count').style.color = '';
      $('live-duel-lbl').textContent = t('liveDuelCountLbl');
      $('live-eco-stats').classList.add('hidden');
      $('live-standings-title').textContent = t('liveStandingsTourneyTitle');
      $('clash-feed-title').textContent = t('clashFeedTourneyTitle');
    }

    const ccPct = totalDuels > 0 ? (frame.outcomes.CC / totalDuels) * 100 : 0;
    const cdPct = totalDuels > 0 ? (frame.outcomes.CD / totalDuels) * 100 : 0;
    const ddPct = totalDuels > 0 ? (frame.outcomes.DD / totalDuels) * 100 : 0;

    $('bar-cc').style.width = ccPct + '%';
    $('bar-cd').style.width = cdPct + '%';
    $('bar-dd').style.width = ddPct + '%';
    $('lbl-cc').textContent = t('lblCC', { n: formatInt(frame.outcomes.CC) });
    $('lbl-cd').textContent = t('lblCD', { n: formatInt(frame.outcomes.CD) });
    $('lbl-dd').textContent = t('lblDD', { n: formatInt(frame.outcomes.DD) });

    if (isEco) {
      const cap = Math.max(1, sim.config.eco.maxPopulation);
      $('live-standings').innerHTML = frame.strategyStandings
        .map((item) => {
          const strat = strategyRegistry.get(item.strategyId);
          const w = item.aliveCount > 0 ? Math.max(3, (item.aliveCount / cap) * 100) : 0;
          const labelRight =
            item.aliveCount > 0 ? t('standingAlive', { n: item.aliveCount }) : t('standingExtinct');
          const titleTip =
            item.aliveCount > 0
              ? t('standingTipAlive', {
                  name: stratName(strat),
                  count: item.aliveCount,
                  energy: item.avgEnergy.toFixed(1),
                })
              : t('standingTipExtinct', { name: stratName(strat) });
          return `
          <div class="standing-row" title="${escapeHtml(titleTip)}" style="opacity:${item.aliveCount === 0 ? 0.45 : 1};">
            <div class="standing-name">
              <span class="strat-dot" style="background:${strat.color}; box-shadow:none; width:8px; height:8px;"></span>
              <span>${escapeHtml(stratShort(strat))}</span>
            </div>
            <div class="standing-track">
              <div class="standing-fill" style="width:${w}%; background:${strat.color};"></div>
            </div>
            <div class="standing-score" style="color:${item.aliveCount === 0 ? 'var(--red)' : ''};">${escapeHtml(labelRight)}</div>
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
              <span>${escapeHtml(stratShort(strat))}</span>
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
        const dp = sim.prisonerById.get(d.id);
        feedItems.push(`
          <div class="clash-item eco-event-death">
            <div class="clash-pair">
              <span style="color:var(--red); font-weight:700;">☠ ${escapeHtml(dp ? pLabel(dp) : d.label)}</span>
              <span style="color:var(--muted);">${escapeHtml(t('feedEnergyDepleted'))}</span>
            </div>
            <span class="clash-badge badge-cd">${escapeHtml(t('feedEliminated'))}</span>
          </div>`);
      }
      for (const b of frame.events.births.slice(0, 4)) {
        const bp = sim.prisonerById.get(b.id);
        const pp = sim.prisonerById.get(b.parentId);
        feedItems.push(`
          <div class="clash-item eco-event-birth">
            <div class="clash-pair">
              <span style="color:${b.color}; font-weight:700;">✦ ${escapeHtml(pp ? pLabel(pp) : b.parentLabel)}</span>
              <span style="color:var(--muted);">→</span>
              <span style="color:${b.color}; font-weight:700;">${escapeHtml(bp ? pLabel(bp) : b.label)}</span>
            </div>
            <span class="clash-badge badge-cc">${escapeHtml(t('feedReproduced'))}</span>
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
      const mA = d.moveA === MOVE.COOPERATE ? t('moveShortC') : t('moveShortD');
      const mB = d.moveB === MOVE.COOPERATE ? t('moveShortC') : t('moveShortD');
      const scoreText =
        isEco && typeof d.deltaA === 'number'
          ? `${mA}/${mB} · ${formatSigned(d.deltaA)}/${formatSigned(d.deltaB)}`
          : `${mA}/${mB} · +${d.ptsA}/+${d.ptsB}`;
      feedItems.push(`
        <div class="clash-item">
          <div class="clash-pair">
            <span style="color:${pA.color}; font-weight:700;">${escapeHtml(pLabel(pA))}</span>
            <span style="color:var(--muted);">vs</span>
            <span style="color:${pB.color}; font-weight:700;">${escapeHtml(pLabel(pB))}</span>
          </div>
          <span class="clash-badge ${badgeCls}">${scoreText}</span>
        </div>`);
    }

    if (feedItems.length === 0 && isEco && frame.totalAlive === 0) {
      feedItems.push(`<div class="clash-item eco-event-death"><span style="color:#fda4af;">${escapeHtml(t('feedAllExtinct'))}</span></div>`);
    }
    $('clash-feed').innerHTML = feedItems.join('');
  }

  function handleArenaStateChange(info) {
    $('btn-play-toggle').textContent = info.isPlaying ? t('btnPause') : t('btnPlay');
    $('arena-pulse-dot').classList.toggle('paused', !info.isPlaying);
  }

  function updateSpeedButtons(speed) {
    document.querySelectorAll('.speed-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === speed);
    });
  }

  /* ==================== VIEW 3: RESULTS SHARED HEADER ==================== */
  function renderResultsView(sim, { preserveCharts = false } = {}) {
    const isEco = Boolean(sim.isEco);
    const modeLabel =
      sim.config.mode === 'round_robin'
        ? t('modeRoundRobin')
        : isEco
        ? t('modeEcoEvolution')
        : t('modeRandomMatching');

    $('results-meta').textContent = isEco
      ? t('resultsMetaEco', {
          mode: modeLabel,
          init: sim.ecoSummary.initialPopulation,
          final: sim.ecoSummary.finalPopulation,
          cap: sim.config.eco.maxPopulation,
          upkeep: sim.config.eco.upkeepCost.toFixed(1),
          rounds: sim.config.macroRounds,
          sub: sim.config.subRounds,
          seed: sim.config.seed,
        })
      : t('resultsMetaTourney', {
          mode: modeLabel,
          total: sim.summary.totalPrisoners,
          rounds: sim.config.macroRounds,
          sub: sim.config.subRounds,
          seed: sim.config.seed,
        });

    // Eco Verdict Banner
    const verdictEl = $('eco-verdict-banner');
    if (isEco && sim.ecoSummary) {
      const es = sim.ecoSummary;
      const verdictText = I18n ? I18n.formatEcoVerdict(sim) : { title: es.verdictTitle, narrative: es.narrative };
      const milestonesHtml = es.extinctList
        .map(
          (ex) => `
          <span class="eco-milestone-pill">
            <span class="strat-dot" style="background:${ex.color}; box-shadow:none; width:7px; height:7px;"></span>
            <span>${escapeHtml(
              t('ecoMilestoneExtinct', {
                name: I18n ? I18n.getStrategyNameById(ex.strategyId, ex.name) : ex.name,
                round: ex.extinctMacroRound,
              })
            )}</span>
          </span>`
        )
        .join('');
      verdictEl.className = `eco-verdict-banner verdict-${es.verdictType}`;
      verdictEl.innerHTML = `
        <div class="eco-verdict-head">
          <h3 class="eco-verdict-title">${escapeHtml(verdictText.title)}</h3>
          <span class="mono" style="font-size:0.78rem; color:var(--muted);">${escapeHtml(
            t('ecoRulesChip', {
              init: sim.config.eco.initialEnergy,
              kill: sim.config.eco.killThreshold,
              repro: sim.config.eco.reproThreshold,
            })
          )}</span>
        </div>
        <p class="eco-verdict-desc">${escapeHtml(verdictText.narrative)}</p>
        ${milestonesHtml ? `<div class="eco-milestones">${milestonesHtml}</div>` : ''}
      `;
    } else {
      verdictEl.className = 'eco-verdict-banner hidden';
      verdictEl.innerHTML = '';
    }

    const topStrat = sim.summary.topStrategy;
    const topStratName = topStrat
      ? I18n
        ? I18n.getStrategyNameById(topStrat.strategyId, topStrat.name)
        : topStrat.name
      : '';
    const topP = sim.summary.topPrisoner;
    const o = sim.summary.outcomes;
    const totalP = Math.max(1, sim.summary.totalPlays);

    if (isEco) {
      const es = sim.ecoSummary;
      const allDead = es.finalPopulation === 0;
      $('kpi-grid').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(allDead ? t('kpiEcoOutcome') : t('kpiEcoDominant'))}</div>
          ${
            allDead
              ? `<div class="kpi-value" style="color:var(--red);">${escapeHtml(t('kpiAllDead'))}</div>
                 <div class="kpi-sub">${escapeHtml(t('kpiAllDeadSub', { round: es.extinctionMacroRound }))}</div>`
              : `<div class="kpi-value" style="color:${topStrat.color};">
                   <span class="strat-dot" style="background:${topStrat.color};"></span>
                   ${escapeHtml(topStratName)}
                 </div>
                 <div class="kpi-sub">${escapeHtml(
                   t('kpiDominantSub', {
                     count: topStrat.finalCount,
                     share: (topStrat.finalShare * 100).toFixed(0),
                     energy: topStrat.avgFinalEnergy.toFixed(1),
                   })
                 )}</div>`
          }
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(t('kpiPopEvolution'))}</div>
          <div class="kpi-value">${es.initialPopulation} → <span style="color:${allDead ? 'var(--red)' : 'var(--accent)'};">${es.finalPopulation}</span>${I18n && I18n.isEn() ? '' : ` <span style="font-size:0.85rem; color:var(--muted); font-weight:600;">${escapeHtml(t('unitPerson'))}</span>`}</div>
          <div class="kpi-sub">${escapeHtml(
            t('kpiPopPeakSub', {
              peak: es.peakPopulation,
              round: es.peakPopulationMacroRound,
              cap: sim.config.eco.maxPopulation,
            })
          )}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(t('kpiBirthsDeaths'))}</div>
          <div class="kpi-value">
            <span style="color:var(--green);">+${formatInt(es.totalBirths)}</span>
            <span style="color:var(--muted); font-size:0.95rem;">/</span>
            <span style="color:var(--red);">-${formatInt(es.totalDeaths)}</span>
          </div>
          <div class="kpi-sub">${escapeHtml(
            t('kpiBirthsDeathsSub', {
              ever: formatInt(sim.summary.totalEverPrisoners),
              plays: formatInt(sim.summary.totalPlays),
            })
          )}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(t('kpiOverallCoop'))}</div>
          <div class="kpi-value" style="color:var(--green);">${formatPct(sim.summary.overallCoopRate)}</div>
          <div class="kpi-sub">${escapeHtml(
            t('kpiCoopBreakdown', {
              cc: ((o.CC / totalP) * 100).toFixed(0),
              cd: ((o.CD / totalP) * 100).toFixed(0),
              dd: ((o.DD / totalP) * 100).toFixed(0),
            })
          )}</div>
        </div>
      `;
    } else {
      $('kpi-grid').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(t('kpiChampStrat'))}</div>
          <div class="kpi-value" style="color:${topStrat.color};">
            <span class="strat-dot" style="background:${topStrat.color};"></span>
            ${escapeHtml(topStratName)}
          </div>
          <div class="kpi-sub">${escapeHtml(
            t('kpiChampSub', {
              avg: topStrat.avgScore.toFixed(1),
              perPlay: topStrat.avgPerPlay.toFixed(2),
            })
          )}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(t('kpiMvp'))}</div>
          <div class="kpi-value" style="color:${topP.color};">
            <span class="strat-dot" style="background:${topP.color};"></span>
            <span>${escapeHtml(pLabel(topP))}</span>
          </div>
          <div class="kpi-sub">${escapeHtml(
            t('kpiMvpSub', {
              score: formatInt(topP.score),
              coop: formatPct(topP.coopRate),
            })
          )}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(t('kpiOverallCoop'))}</div>
          <div class="kpi-value" style="color:var(--green);">${formatPct(sim.summary.overallCoopRate)}</div>
          <div class="kpi-sub">${escapeHtml(
            t('kpiCoopBreakdown', {
              cc: ((o.CC / totalP) * 100).toFixed(0),
              cd: ((o.CD / totalP) * 100).toFixed(0),
              dd: ((o.DD / totalP) * 100).toFixed(0),
            })
          )}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(t('kpiTotalScale'))}</div>
          <div class="kpi-value">${formatInt(sim.summary.totalPlays)} <span style="font-size:0.85rem; color:var(--muted); font-weight:600;">${escapeHtml(t('kpiTotalPlaysUnit'))}</span></div>
          <div class="kpi-sub">${escapeHtml(t('kpiTotalMatchesSub', { matches: formatInt(sim.summary.totalMatches) }))}</div>
        </div>
      `;
    }

    // ---- Strategy Tab: Population Evolution Chart (Eco only) ----
    $('panel-population-chart').classList.toggle('hidden', !isEco);
    if (isEco) {
      if (!popChart) {
        popChart = new PopulationChart($('population-evolution-chart'), $('population-chart-tooltip'));
      }
      if (!preserveCharts) {
        popChart.setChartStyle('stacked');
        popChart.setData(sim);
      } else {
        popChart.render();
      }
      syncPopChartControls();
      renderLegend($('pop-chart-legend'), sim, popChart, true);
    }

    // ---- Strategy Tab: Energy / Score Curves ----
    $('btn-strat-metric-energy').classList.toggle('hidden', !isEco);
    $('strat-chart-title').textContent = isEco ? t('stratChartEcoTitle') : t('stratChartTourneyTitle');
    $('strat-chart-subtitle').textContent = isEco ? t('stratChartEcoSub') : t('stratChartTourneySub');
    $('strat-lb-title').textContent = isEco ? t('stratLbEcoTitle') : t('stratLbTourneyTitle');
    $('strat-lb-subtitle').textContent = isEco ? t('stratLbEcoSub') : t('stratLbTourneySub');

    if (!stratChart) {
      stratChart = new ScoreCurveChart($('strategy-score-chart'), $('strategy-chart-tooltip'), {
        viewMode: 'strategy',
      });
    }
    if (!preserveCharts) {
      stratChart.setMetric(isEco ? 'energy' : 'cumulative');
      stratChart.setData(sim);
    } else {
      stratChart.render();
    }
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
    if (!preserveCharts) {
      indChart.setMetric(isEco ? 'energy' : 'cumulative');
      indChart.setOnlySelected(false);
      indChart.setData(sim);
      indChart.setSelectedPrisoner(state.selectedPrisonerId);
    } else {
      indChart.render();
    }
    syncIndividualChartControls();

    const lbFilter = $('ind-lb-strategy-filter');
    lbFilter.innerHTML =
      `<option value="all">${escapeHtml(t('optAllPersonas'))}</option>` +
      sim.activeStrategyIds
        .map((sid) => `<option value="${sid}">${escapeHtml(stratName(strategyRegistry.get(sid)))}</option>`)
        .join('');
    lbFilter.value = state.indLbFilter || 'all';

    const oppFilter = $('ind-opp-filter');
    oppFilter.innerHTML =
      `<option value="all">${escapeHtml(t('optAllOpponents'))}</option>` +
      sim.activeStrategyIds
        .map(
          (sid) =>
            `<option value="${sid}">${escapeHtml(t('optOpponentPrefix', { name: stratName(strategyRegistry.get(sid)) }))}</option>`
        )
        .join('');
    oppFilter.value = state.indOppFilter || 'all';
    $('ind-outcome-filter').value = state.indOutcomeFilter || 'all';

    renderIndividualLeaderboard(sim);
    renderIndividualTrackingBadge(sim);
    renderIndividualHistory(sim);

    if (!preserveCharts) {
      setResultsTab(state.resultsTab);
    }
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
        const isHidden = chartInstance && chartInstance.hiddenStrategies && chartInstance.hiddenStrategies.has(sid);
        return `
        <button type="button" class="legend-chip ${isHidden ? 'is-hidden' : ''}" data-legend-strat="${sid}">
          <span class="strat-dot" style="background:${s.color}; box-shadow:none; width:8px; height:8px;"></span>
          <span>${escapeHtml(stratName(s))} ${suffix}</span>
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
    $('btn-chart-expand').textContent = state.chartExpanded ? t('btnChartCompact') : t('btnChartExpand');
  }

  /* ==================== TAB 1: STRATEGY LEADERBOARD & H2H ==================== */
  function renderStrategyLeaderboard(sim) {
    const table = $('strategy-lb-table');

    if (sim.isEco) {
      const maxFinal = Math.max(1, sim.config.eco.maxPopulation);
      table.innerHTML = `
        <thead>
          <tr>
            <th>${escapeHtml(t('thRank'))}</th>
            <th>${escapeHtml(t('thStrategy'))}</th>
            <th>${escapeHtml(t('thInitFinal'))}</th>
            <th>${escapeHtml(t('thEcoStatus'))}</th>
            <th>${escapeHtml(t('thPeak'))}</th>
            <th>${escapeHtml(t('thBirthDeath'))}</th>
            <th>${escapeHtml(t('thFinalEnergy'))}</th>
            <th>${escapeHtml(t('thCoopRate'))}</th>
            <th>${escapeHtml(t('thOutcomeDist'))}</th>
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
                ? `<span class="status-pill is-alive">${escapeHtml(t('statusAlivePct', { pct: (row.finalShare * 100).toFixed(0) }))}</span>`
                : `<span class="status-pill is-dead">${escapeHtml(t('statusExtinctAt', { round: row.extinctMacroRound }))}</span>`;
              return `
              <tr style="opacity:${row.survived ? 1 : 0.78};">
                <td><span class="rank-badge ${rank <= 3 ? 'rank-' + rank : ''}">${rank}</span></td>
                <td>
                  <span class="strat-pill strat-pill-avatar" style="background:${strat.colorSoft}; color:${strat.color};">
                    ${avatarHtml(strat, { size: 22 })}
                    <span>${escapeHtml(stratName(strat))}</span>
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
                <td class="mono">${row.peakCount} <span style="color:var(--muted); font-size:0.72rem;">(${I18n && I18n.isEn() ? 'G' : 'R'}${row.peakMacroRound})</span></td>
                <td class="mono"><span style="color:var(--green);">+${row.totalBirths}</span>/<span style="color:var(--red);">-${row.totalDeaths}</span></td>
                <td class="mono" style="font-weight:700; color:${row.survived ? 'var(--accent)' : 'var(--muted)'};" title="${escapeHtml(t('avgPerPlayTooltip', { val: row.avgPerPlay.toFixed(2) }))}">${row.survived ? row.avgFinalEnergy.toFixed(1) : '0.0'}</td>
                <td class="mono">${formatPct(row.coopRate)}</td>
                <td>
                  <div class="score-bar-inline">
                    ${buildOutcomeDistBarHtml(row.outcomeCounts, false)}
                    <span style="font-size:0.73rem; color:${dom.meta.color}; font-weight:600;">${escapeHtml(dom.meta.shortLabel)} ${dom.pct.toFixed(0)}%</span>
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
          <th>${escapeHtml(t('thRank'))}</th>
          <th>${escapeHtml(t('thStrategy'))}</th>
          <th>${escapeHtml(t('thCount'))}</th>
          <th>${escapeHtml(t('thAvgTotal'))}</th>
          <th>${escapeHtml(t('thAvgPlay'))}</th>
          <th>${escapeHtml(t('thRange'))}</th>
          <th>${escapeHtml(t('thCoopRate'))}</th>
          <th>${escapeHtml(t('thOutcomeDist'))}</th>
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
                <span class="strat-pill strat-pill-avatar" style="background:${strat.colorSoft}; color:${strat.color};">
                  ${avatarHtml(strat, { size: 22 })}
                  <span>${escapeHtml(stratName(strat))}</span>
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
                  <span style="font-size:0.74rem; color:${dom.meta.color}; font-weight:600;">${escapeHtml(dom.meta.shortLabel)} ${dom.pct.toFixed(0)}%</span>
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
        return `<th><span style="color:${s.color};">${escapeHtml(stratShort(s))}</span></th>`;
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
                     title="${escapeHtml(t('h2hCellTitle', { row: stratName(rowStrat), col: stratName(strategyRegistry.get(colId)) }))}">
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
              ${escapeHtml(stratShort(rowStrat))}
            </th>
            ${cells}
          </tr>`;
      })
      .join('');

    table.innerHTML = `
      <thead>
        <tr>
          <th class="row-hdr" style="color:var(--muted);">${escapeHtml(t('h2hCorner'))}</th>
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
      box.innerHTML = `<p style="color:var(--muted); margin:0;">${escapeHtml(t('h2hEmptyHint'))}</p>`;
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
            <span style="color:${rowStrat.color};">${escapeHtml(stratName(rowStrat))}</span>
            <span class="vs-chip">VS</span>
            <span style="color:${colStrat.color};">${escapeHtml(stratName(colStrat))}</span>
          </div>
        </div>
        <p style="color:var(--muted); margin:0;">${escapeHtml(t('h2hNoMatches'))}</p>`;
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
        const optText = t(sim.isEco ? 'h2hOptionTextEco' : 'h2hOptionText', {
          round: m.macroRound,
          pRow: pLabel(pRow),
          sRow,
          pCol: pLabel(pCol),
          sCol,
        });
        return `<option value="${mid}" ${mid === state.selectedMatchId ? 'selected' : ''}>${escapeHtml(optText)}</option>`;
      })
      .join('');

    box.innerHTML = `
      <div class="dd-header">
        <div class="dd-versus">
          <span class="strat-pill" style="background:${rowStrat.colorSoft}; color:${rowStrat.color};">${escapeHtml(stratName(rowStrat))}</span>
          <span class="vs-chip">VS</span>
          <span class="strat-pill" style="background:${colStrat.colorSoft}; color:${colStrat.color};">${escapeHtml(stratName(colStrat))}</span>
        </div>
        <span class="mono" style="font-size:0.78rem; color:var(--muted);">${escapeHtml(t('h2hMatchCount', { matches: stat.matchesCount, plays: stat.totalPlays }))}</span>
      </div>

      <div class="dd-stats-row">
        <div class="dd-stat">
          <div class="dd-stat-lbl">${escapeHtml(t('h2hAvgCompare'))}</div>
          <div class="dd-stat-val">
            <span style="color:${rowStrat.color};">${rowAvg.toFixed(2)}</span>
            <span style="color:var(--muted); font-size:0.78rem;"> vs </span>
            <span style="color:${colStrat.color};">${colAvg.toFixed(2)}</span>
          </div>
        </div>
        <div class="dd-stat">
          <div class="dd-stat-lbl">${escapeHtml(t('h2hCoopCompare'))}</div>
          <div class="dd-stat-val">
            <span style="color:${rowStrat.color};">${formatPct(rowCoopRate)}</span>
            <span style="color:var(--muted); font-size:0.78rem;"> / </span>
            <span style="color:${colStrat.color};">${formatPct(colCoopRate)}</span>
          </div>
        </div>
        <div class="dd-stat">
          <div class="dd-stat-lbl">${escapeHtml(t('h2hDominant'))}</div>
          <div class="dd-stat-val" style="color:${dom.meta.color};">${escapeHtml(dom.meta.label)} <span style="font-size:0.76rem; color:var(--muted);">${dom.pct.toFixed(0)}%</span></div>
        </div>
      </div>

      <div class="dd-outcome-pills">
        <div class="dd-pill">
          <div class="dd-pill-k">${escapeHtml(t('h2hPillCC'))}</div>
          <div class="dd-pill-v" style="color:var(--green);">${ccPct.toFixed(0)}%</div>
        </div>
        <div class="dd-pill">
          <div class="dd-pill-k">${escapeHtml(t('h2hPillDC'))}</div>
          <div class="dd-pill-v" style="color:#e879f9;">${dcPct.toFixed(0)}%</div>
        </div>
        <div class="dd-pill">
          <div class="dd-pill-k">${escapeHtml(t('h2hPillCD'))}</div>
          <div class="dd-pill-v" style="color:var(--red);">${cdPct.toFixed(0)}%</div>
        </div>
        <div class="dd-pill">
          <div class="dd-pill-k">${escapeHtml(t('h2hPillDD'))}</div>
          <div class="dd-pill-v" style="color:var(--amber);">${ddPct.toFixed(0)}%</div>
        </div>
      </div>

      <div class="dd-match-picker">
        <label for="dd-match-select">${escapeHtml(t('h2hPickerLabel'))}</label>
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
        ? t('indTrackAlive', { energy: p.energy.toFixed(1) })
        : t('indTrackDied', { round: p.diedMacroRound })
      : t('indTrackScore', { score: formatInt(p.score) });
    badge.innerHTML = `
      <span class="strat-dot" style="background:${p.color}; box-shadow:none; width:7px; height:7px;"></span>
      <span style="color:${p.color};">${escapeHtml(pLabel(p))}</span>
      <span style="color:var(--muted); font-weight:500;">#${rank} · ${escapeHtml(extra)}</span>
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
            <th>${escapeHtml(t('thPrisoner'))}</th>
            <th>${escapeHtml(t('thStatus'))}</th>
            <th>${escapeHtml(t('thEnergy'))}</th>
            <th>${escapeHtml(t('thRepro'))}</th>
            <th>${escapeHtml(t('thMatches'))}</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((p) => {
              const globalRank = sim.individualLeaderboard.findIndex((x) => x.id === p.id) + 1;
              const strat = strategyRegistry.get(p.strategyId);
              const isSel = state.selectedPrisonerId === p.id;
              const statusBadge = p.alive
                ? `<span class="status-pill is-alive">${escapeHtml(t('statusAliveShort'))}</span>`
                : `<span class="status-pill is-dead">${escapeHtml(t('statusDiedShort', { round: p.diedMacroRound }))}</span>`;
              return `
              <tr class="clickable-row ${isSel ? 'is-selected-row' : ''}" data-select-prisoner="${p.id}" style="opacity:${p.alive ? 1 : 0.72};" title="${escapeHtml(t('indRowTitleEco', { label: pLabel(p), score: formatInt(p.score) }))}">
                <td><span class="rank-badge ${globalRank <= 3 ? 'rank-' + globalRank : ''}">${globalRank}</span></td>
                <td style="font-weight:700; color:${strat.color}; white-space:nowrap;">${escapeHtml(pLabel(p))}</td>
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
            <th>${escapeHtml(t('thPrisoner'))}</th>
            <th>${escapeHtml(t('thTotalScore'))}</th>
            <th>${escapeHtml(t('thAvgShort'))}</th>
            <th>${escapeHtml(t('thCoopRate'))}</th>
            <th>${escapeHtml(t('thMatchDist'))}</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((p) => {
              const globalRank = sim.individualLeaderboard.findIndex((x) => x.id === p.id) + 1;
              const strat = strategyRegistry.get(p.strategyId);
              const isSel = state.selectedPrisonerId === p.id;
              return `
              <tr class="clickable-row ${isSel ? 'is-selected-row' : ''}" data-select-prisoner="${p.id}" title="${escapeHtml(t('indRowTitleTourney', { label: pLabel(p) }))}">
                <td><span class="rank-badge ${globalRank <= 3 ? 'rank-' + globalRank : ''}">${globalRank}</span></td>
                <td style="font-weight:700; color:${strat.color};">${escapeHtml(pLabel(p))}</td>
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
      <div class="mini-dots-wrap" title="${escapeHtml(t('miniDotsTitle'))}">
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
        const sLbl = I18n ? I18n.getOutcomeShortLabel(k) : meta.shortLabel;
        return `<span class="ind-outcome-count" style="background:${meta.bgSoft}; color:${meta.color};">${escapeHtml(sLbl)} ${p.outcomeCounts[k]}</span>`;
      })
      .join('');

    // Career Outcome Ribbon (one clickable color segment per macro-round)
    const ribbonSegsHtml = p.matchHistory
      .map((entry) => {
        const isPinned = state.pinnedMacroRound === entry.macroRound;
        const color = entry.isBye ? '#475569' : MATCH_OUTCOMES[entry.outcomeType].color;
        const opp = entry.isBye ? null : sim.prisonerById.get(entry.opponentId);
        const prefix = sim.isEco
          ? t('roundPrefixEco', { round: entry.macroRound })
          : t('roundPrefixTourney', { round: entry.macroRound });
        const title = entry.isBye
          ? t('ribbonByeTitle', { prefix })
          : t('ribbonMatchTitle', {
              prefix,
              opp: pLabel(opp),
              outcome: I18n ? I18n.getOutcomeLabel(entry.outcomeType, entry.isExtremeOutcome) : entry.outcomeLabel,
              s1: entry.myScore,
              s2: entry.oppScore,
            });
        return `<button type="button" class="ribbon-seg ${isPinned ? 'is-pinned' : ''}" data-ribbon-round="${entry.macroRound}" style="background:${color};" title="${escapeHtml(title)}"></button>`;
      })
      .join('');

    const ecoProfileExtra = sim.isEco
      ? (() => {
          const parent = p.parentId ? sim.prisonerById.get(p.parentId) : null;
          const originTag = parent
            ? t('originChild', { gen: p.generation, parent: pLabel(parent) })
            : t('originFounder');
          const lifeTag = p.alive
            ? `<span class="status-pill is-alive">${escapeHtml(t('lifeSurvived'))}</span>`
            : `<span class="status-pill is-dead">${escapeHtml(t('lifeDied', { round: p.diedMacroRound }))}</span>`;
          return `
            ${lifeTag}
            <span class="status-pill is-repro">${escapeHtml(originTag)}</span>
          `;
        })()
      : '';

    const ecoStatsHtml = sim.isEco
      ? `
          <div class="ind-stat-chip"><span>${escapeHtml(t('statEnergy'))}</span><span style="color:${p.alive ? 'var(--accent)' : 'var(--red)'};">${p.alive ? p.energy.toFixed(1) : '0.0'}</span></div>
          <div class="ind-stat-chip"><span>${escapeHtml(t('statRepro'))}</span><span style="color:var(--green);">${escapeHtml(t('statReproTimes', { n: p.offspringCount }))}</span></div>
          <div class="ind-stat-chip"><span>${escapeHtml(t('statTotalScore'))}</span><span>${formatInt(p.score)}</span></div>
          <div class="ind-stat-chip"><span>${escapeHtml(t('statCoop'))}</span><span style="color:var(--green);">${formatPct(coopRate)}</span></div>
        `
      : `
          <div class="ind-stat-chip"><span>${escapeHtml(t('statTotalScore'))}</span><span>${formatInt(p.score)}</span></div>
          <div class="ind-stat-chip"><span>${escapeHtml(t('statAvg'))}</span><span style="color:var(--accent);">${avgPerPlay.toFixed(2)}</span></div>
          <div class="ind-stat-chip"><span>${escapeHtml(t('statCoop'))}</span><span style="color:var(--green);">${formatPct(coopRate)}</span></div>
        `;

    profileEl.innerHTML = `
      <div class="ind-profile-top">
        <div class="ind-profile-main">
          <span class="rank-badge ${rank <= 3 ? 'rank-' + rank : ''}">#${rank}</span>
          <span class="ind-profile-name" style="color:${strat.color};">${escapeHtml(pLabel(p))}</span>
          <span class="strat-pill" style="background:${strat.colorSoft}; color:${strat.color};">${escapeHtml(stratName(strat))}</span>
          ${ecoProfileExtra}
          <div class="ind-outcome-summary">${outcomeChipsHtml}</div>
        </div>

        <div class="ind-profile-stats">
          ${ecoStatsHtml}
        </div>
      </div>

      <div class="career-ribbon-wrap">
        <span class="career-ribbon-label">${escapeHtml(t('careerRibbonLabel', { count: p.matchHistory.length, unit: sim.isEco ? t('unitGen') : t('unitRound') }))}</span>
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
    $('btn-toggle-expand-all').textContent = allExpanded ? t('btnCollapseAll') : t('btnExpandAll');

    if (entries.length === 0) {
      listEl.innerHTML = `<div class="ind-empty-state">${escapeHtml(t('indEmptyState'))}</div>`;
      return;
    }

    listEl.innerHTML = entries
      .map((entry) => {
        const isPinned = state.pinnedMacroRound === entry.macroRound;
        if (entry.isBye) {
          const byeText = entry.isIsolated ? t('byeIsolated') : t('byeNormal');
          const byeRight = sim.isEco
            ? t('byeRightEco', {
                energy: entry.energyAfter.toFixed(1),
                died: entry.diedAfter ? t('byeDiedSuffix') : '',
              })
            : t('byeRightTourney', { score: formatInt(entry.cumulativeScoreAfter) });
          return `
            <div class="ind-bye-card ${isPinned ? 'is-pinned-card' : ''}" data-macro-round="${entry.macroRound}">
              <span><span class="macro-badge">${sim.isEco && I18n && I18n.isEn() ? 'G' : 'R'}${String(entry.macroRound).padStart(2, '0')}</span> ${escapeHtml(byeText)}</span>
              <span class="mono">${escapeHtml(byeRight)}</span>
            </div>`;
        }

        const match = sim.matchById.get(entry.matchId);
        const opp = sim.prisonerById.get(entry.opponentId);
        const oppStrat = strategyRegistry.get(opp.strategyId);
        const meta = MATCH_OUTCOMES[entry.outcomeType];
        const outLabel = I18n ? I18n.getOutcomeLabel(entry.outcomeType, entry.isExtremeOutcome) : entry.outcomeLabel;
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
          ? `${entry.reproducedCount > 0 ? `<span class="status-pill is-repro">${escapeHtml(t('ecoBadgeRepro', { n: entry.reproducedCount }))}</span>` : ''}${entry.diedAfter ? `<span class="status-pill is-dead">${escapeHtml(t('ecoBadgeDied'))}</span>` : ''}`
          : '';

        const rightEndHtml = sim.isEco
          ? `<span style="color:${entry.energyDelta >= 0 ? 'var(--green)' : 'var(--red)'}; font-weight:700;">${escapeHtml(t('rowDeltaEnergy', { delta: formatSigned(entry.energyDelta) }))}</span>
             <span style="color:var(--muted); min-width:56px; text-align:right;">${escapeHtml(t('rowRemainEnergy', { energy: entry.energyAfter.toFixed(0) }))}</span>`
          : `<span class="row-avg-tag">${escapeHtml(t('rowAvgShort', { avg: entry.myAvg.toFixed(1) }))}</span>
             <span style="color:var(--muted); min-width:56px; text-align:right;">${escapeHtml(t('rowCumScore', { score: formatInt(entry.cumulativeScoreAfter) }))}</span>`;

        return `
          <div class="ind-match-row ${isPinned ? 'is-pinned-card' : ''} ${isExpanded ? 'is-expanded' : ''}"
               data-macro-round="${entry.macroRound}"
               style="--row-accent:${meta.color};">
            <div class="ind-row-summary" data-toggle-round="${entry.macroRound}">
              <div class="ind-row-left">
                <span class="macro-badge">${escapeHtml(sim.isEco ? t('roundBadgeEco', { round: entry.macroRound }) : t('roundBadgeTourney', { round: entry.macroRound }))}</span>
                <button type="button" class="opp-jump-btn" data-jump-prisoner="${opp.id}"
                        style="background:${oppStrat.colorSoft}; color:${oppStrat.color};"
                        title="${escapeHtml(t('oppJumpTitle', { label: pLabel(opp) }))}">
                  <span class="strat-dot" style="background:${oppStrat.color}; box-shadow:none; width:6px; height:6px;"></span>
                  ${escapeHtml(pLabel(opp))}
                </button>
                <span class="outcome-pill" style="background:${meta.bgSoft}; color:${meta.color};">${escapeHtml(outLabel)}</span>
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
        <div class="move-tile ${tileClass(mTop, mBot)}" title="${escapeHtml(
          t('moveTileTitle', {
            sub: r.subRound,
            label: pLabel(pTop),
            move: mTop === 'C' ? t('moveFullC') : t('moveFullD'),
            pts,
          })
        )}">
          <span>${mTop === MOVE.COOPERATE ? t('moveShortC') : t('moveShortD')}</span>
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
        <div class="move-tile ${tileClass(mBot, mTop)}" title="${escapeHtml(
          t('moveTileTitle', {
            sub: r.subRound,
            label: pLabel(pBot),
            move: mBot === 'C' ? t('moveFullC') : t('moveFullD'),
            pts,
          })
        )}">
          <span>${mBot === MOVE.COOPERATE ? t('moveShortC') : t('moveShortD')}</span>
          <span class="tile-pts">+${pts}</span>
        </div>`;
      })
      .join('');

    return `
      <div class="move-strip-grid" style="grid-template-columns: auto repeat(${cols}, 36px);">
        <div class="strip-row-label" style="color:var(--muted); font-size:0.7rem;">${escapeHtml(t('moveStripHeader'))}</div>
        ${hdrs}

        <div class="strip-row-label">
          <span class="strat-dot" style="background:${pTop.color}; box-shadow:none; width:7px; height:7px;"></span>
          <span>${escapeHtml(pLabel(pTop))}</span>
          <span class="mono" style="color:${pTop.color};">(${sTop})</span>
        </div>
        ${topTiles}

        <div class="strip-row-label">
          <span class="strat-dot" style="background:${pBot.color}; box-shadow:none; width:7px; height:7px;"></span>
          <span>${escapeHtml(pLabel(pBot))}</span>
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
  function handleLanguageChanged() {
    syncConfigUI();

    if (state.sim) {
      const rerenderSimViews = () => {
        renderResultsView(state.sim, { preserveCharts: true });
        renderSavedMatchBar();
        renderCommentaryCard();
        if (arena) {
          arena.render();
          const curFrame = state.sim.frames[arena.frameIndex];
          if (curFrame) handleArenaFrame(arena.frameIndex, curFrame);
          handleArenaStateChange({
            isPlaying: arena.isPlaying,
            speed: arena.speed,
            frameIndex: arena.frameIndex,
          });
        }
      };
      if (state.activeReplaySnapshot && MatchStore) {
        MatchStore.withReplayOverlay(rerenderSimViews);
      } else {
        rerenderSimViews();
      }
    }

    // Refresh any open modals
    const createModal = $('create-persona-modal');
    if (createModal && !createModal.classList.contains('hidden')) {
      renderCreateModalOfflineBanner(state.apiStatus);
      if (state.compiledDraft && !$('create-step-preview').classList.contains('hidden')) {
        renderCompiledPreview(state.compiledDraft);
      }
    }
    const inspectModal = $('inspect-persona-modal');
    if (inspectModal && !inspectModal.classList.contains('hidden') && state.inspectedStrategyId) {
      openInspectPersonaModal(state.inspectedStrategyId);
    }
    const histModal = $('match-history-modal');
    if (histModal && !histModal.classList.contains('hidden')) {
      refreshMatchHistory();
    }
  }

  function init() {
    if (I18n) {
      I18n.applyDomTranslations();
      I18n.onChange(handleLanguageChanged);
      document.querySelectorAll('[data-lang-btn]').forEach((btn) => {
        btn.addEventListener('click', () => I18n.setLang(btn.dataset.langBtn));
      });
    }
    if (MatchStore) {
      MatchStore.configureReplayScope(() => state.stage !== 'config');
    }
    window.addEventListener('resize', clearCommentarySpotlights);
    syncConfigUI();

    document.querySelectorAll('.stage-pill').forEach((btn) => {
      btn.addEventListener('click', () => setStage(btn.dataset.stage));
    });

    document.querySelectorAll('[data-results-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setResultsTab(btn.dataset.resultsTab));
    });

    // Lightweight Rules Reference Toggle
    $('btn-toggle-rules').addEventListener('click', () => {
      state.rulesOpen = !state.rulesOpen;
      $('rules-popover').classList.toggle('hidden', !state.rulesOpen);
      $('btn-toggle-rules').classList.toggle('active', state.rulesOpen);
      $('btn-toggle-rules').setAttribute('aria-expanded', state.rulesOpen ? 'true' : 'false');
    });

    // Collapsible Advanced Rules Drawer Toggle
    $('btn-toggle-advanced').addEventListener('click', () => {
      state.advancedOpen = !state.advancedOpen;
      $('advanced-rules-body').classList.toggle('hidden', !state.advancedOpen);
      $('advanced-drawer').classList.toggle('is-open', state.advancedOpen);
      $('btn-toggle-advanced').setAttribute('aria-expanded', state.advancedOpen ? 'true' : 'false');
      $('advanced-chevron').textContent = state.advancedOpen ? t('chevronCollapse') : t('chevronExpand');
    });

    // Two Core Gameplays Switcher (Eco-Evolution vs Tournament)
    document.querySelectorAll('.gameplay-card').forEach((card) => {
      card.addEventListener('click', () => {
        const target = card.dataset.gameplay;
        const nextIsEco = target === 'eco';
        if (nextIsEco === isEcoMode()) return;

        if (nextIsEco) {
          state.config.mode = 'eco_evolution';
          state.config.macroRounds = state.config.ecoMacroRounds;
        } else {
          state.config.mode = state.config.lastTournamentMode || 'round_robin';
          state.config.macroRounds = state.config.tourneyMacroRounds;
        }
        clearActivePresetHighlight();
        syncConfigUI();
      });
    });

    // Tournament Matchmaking Sub-Option (Round-Robin vs Random Matching)
    document.querySelectorAll('[data-tourney-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.tourneyMode;
        if (nextMode === state.config.mode) return;
        state.config.mode = nextMode;
        state.config.lastTournamentMode = nextMode;
        state.config.macroRounds = state.config.tourneyMacroRounds;
        clearActivePresetHighlight();
        syncConfigUI();
      });
    });

    // Library Source Filter & Search
    document.querySelectorAll('[data-lib-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.libraryFilter = btn.dataset.libFilter;
        document.querySelectorAll('[data-lib-filter]').forEach((b) => {
          b.classList.toggle('active', b.dataset.libFilter === state.libraryFilter);
        });
        renderLibrary();
      });
    });

    $('library-search-input').addEventListener('input', (e) => {
      state.librarySearch = e.target.value || '';
      renderLibrary();
    });

    $('btn-open-create-persona').addEventListener('click', () => {
      openCreatePersonaModal();
    });

    // Create Persona Modal bindings
    $('btn-close-create-modal').addEventListener('click', closeCreatePersonaModal);
    $('btn-cancel-create').addEventListener('click', closeCreatePersonaModal);
    $('create-persona-modal').addEventListener('click', (e) => {
      if (e.target === $('create-persona-modal')) closeCreatePersonaModal();
    });
    $('btn-compile-persona').addEventListener('click', handleCompilePersona);
    $('btn-back-to-edit').addEventListener('click', () => setCreateModalStep('edit'));
    $('btn-publish-persona').addEventListener('click', handlePublishPersona);

    const allExampleNames = new Set([
      ...Object.values(PROMPT_EXAMPLES.zh).map((item) => item.name),
      ...Object.values(PROMPT_EXAMPLES.en).map((item) => item.name),
    ]);
    document.querySelectorAll('.example-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const lang = I18n ? I18n.getLang() : 'zh';
        const ex = (PROMPT_EXAMPLES[lang] || PROMPT_EXAMPLES.zh)[chip.dataset.example];
        if (!ex) return;
        const nameInput = $('input-persona-name');
        const currentName = nameInput.value.trim();
        if (!currentName || allExampleNames.has(currentName)) {
          nameInput.value = ex.name;
        }
        $('input-persona-prompt').value = ex.prompt;
        $('input-persona-prompt').focus();
      });
    });

    // Inspect Custom Persona Modal bindings
    $('btn-close-inspect-modal').addEventListener('click', closeInspectPersonaModal);
    $('inspect-persona-modal').addEventListener('click', (e) => {
      if (e.target === $('inspect-persona-modal')) closeInspectPersonaModal();
    });

    // Load community personas & API health asynchronously
    loadCommunityPersonas();

    // Pool Quick Utilities
    $('btn-clear-pool').addEventListener('click', () => {
      for (const s of strategyRegistry.getAll()) {
        state.config.counts[s.id] = 0;
      }
      state.poolOrder = [];
      state.poolColorSlot.clear();
      clearActivePresetHighlight();
      syncConfigUI();
    });

    $('btn-equalize-pool').addEventListener('click', () => {
      const strategies = strategyRegistry.getAll();
      const activeIds = state.poolOrder.filter((id) => (state.config.counts[id] || 0) > 0);
      const targets = activeIds.length > 0 ? activeIds : strategies.slice(0, 5).map((s) => s.id);
      state.poolOrder = targets.slice();
      for (const sid of targets) {
        state.config.counts[sid] = 6;
      }
      clearActivePresetHighlight();
      syncConfigUI();
    });

    $('input-macro-rounds').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10) || 1;
      state.config.macroRounds = val;
      if (isEcoMode()) {
        state.config.ecoMacroRounds = val;
      } else {
        state.config.tourneyMacroRounds = val;
      }
      $('val-macro-rounds').textContent = val;
      clearActivePresetHighlight();
      updateConfigMetrics();
    });

    $('input-sub-rounds').addEventListener('input', (e) => {
      state.config.subRounds = parseInt(e.target.value, 10) || 1;
      $('val-sub-rounds').textContent = state.config.subRounds;
      clearActivePresetHighlight();
      updateConfigMetrics();
    });

    $('input-eco-upkeep').addEventListener('input', (e) => {
      state.config.eco.upkeepCost = Math.round((parseFloat(e.target.value) || 2.0) * 10) / 10;
      $('val-eco-upkeep').textContent = state.config.eco.upkeepCost.toFixed(1);
      clearActivePresetHighlight();
      updateConfigMetrics();
    });

    $('input-eco-maxpop').addEventListener('input', (e) => {
      state.config.eco.maxPopulation = parseInt(e.target.value, 10) || 80;
      $('val-eco-maxpop').textContent = state.config.eco.maxPopulation;
      clearActivePresetHighlight();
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
      if (e.key === 'Escape') {
        const histModal = $('match-history-modal');
        if (histModal && !histModal.classList.contains('hidden')) {
          closeMatchHistoryModal();
          return;
        }
      }
      if (state.stage === 'arena' && e.code === 'Space' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'INPUT') {
        e.preventDefault();
        if (arena) arena.togglePlay();
      }
    });

    // Results actions
    $('btn-save-share-match').addEventListener('click', handleSaveAndShareMatch);
    $('btn-open-history-topbar').addEventListener('click', openMatchHistoryModal);
    $('btn-open-history-results').addEventListener('click', openMatchHistoryModal);
    $('btn-close-history-modal').addEventListener('click', closeMatchHistoryModal);
    $('match-history-modal').addEventListener('click', (e) => {
      if (e.target === $('match-history-modal')) closeMatchHistoryModal();
    });
    $('btn-load-match-id').addEventListener('click', handleLoadMatchByInput);
    $('input-load-match-id').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleLoadMatchByInput();
      }
    });

    $('btn-replay-arena').addEventListener('click', () => {
      setStage('arena');
      if (arena) {
        arena.seek(0);
        arena.play();
      }
    });
    $('btn-rerun-seed').addEventListener('click', () => {
      if (state.activeReplaySnapshot) {
        rerunActiveReplayWithNewSeed();
      } else {
        launchSimulation(true);
      }
    });
    $('btn-results-to-config').addEventListener('click', () => setStage('config'));

    // Auto-load saved match if ?match=<id> is present in URL
    const initialMatchId = MatchStore ? MatchStore.getMatchIdFromUrl() : null;
    if (initialMatchId) {
      loadSavedMatchById(initialMatchId);
    }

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

  /* ==================== CUSTOM PERSONA API & CREATOR MODAL ==================== */
  async function checkApiHealth() {
    try {
      const resp = await fetch(`${API_BASE}/health`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      state.apiStatus = {
        checked: true,
        online: true,
        geminiConfigured: Boolean(data.geminiConfigured),
        inviteRequired: Boolean(data.inviteRequired),
        model: data.model || '',
      };
    } catch (_) {
      state.apiStatus = {
        checked: true,
        online: false,
        geminiConfigured: false,
        inviteRequired: false,
        model: '',
      };
    }
    return state.apiStatus;
  }

  async function loadCommunityPersonas() {
    await checkApiHealth();
    if (!state.apiStatus.online) return;

    try {
      const resp = await fetch(`${API_BASE}/personas`, { cache: 'no-store' });
      if (!resp.ok) return;
      const data = await resp.json();
      const list = Array.isArray(data.personas) ? data.personas : [];
      let added = 0;
      for (const rec of list) {
        const alreadyLive = MatchStore ? MatchStore.hasLiveStrategy(rec.id) : Boolean(strategyRegistry.get(rec.id));
        if (!rec || !rec.id || alreadyLive) continue;
        strategyRegistry.register(createCustomStrategyEntry(rec));
        added++;
      }
      if (added > 0) {
        renderLibrary();
      }
    } catch (_) {
      // Static-only mode: gracefully ignore API failure
    }
  }

  function renderCompiledRulesHtml(blueprint) {
    const rules = Array.isArray(blueprint && blueprint.rules) ? blueprint.rules : [];
    const items = rules.map((r, i) => {
      const actLabel = formatActionLabel(r.action);
      const isD = r.action && r.action.type === 'D';
      const isC = r.action && r.action.type === 'C';
      const actCls = isC ? 'act-c' : isD ? 'act-d' : 'act-mix';
      return `
        <li class="compiled-rule-item">
          <span class="rule-idx">${i + 1}</span>
          <span class="rule-text">${escapeHtml(r.label || t('ruleFallbackLabel', { n: i + 1 }))}</span>
          <span class="rule-act-badge ${actCls}">${escapeHtml(actLabel)}</span>
        </li>`;
    });

    const defAct = (blueprint && blueprint.defaultAction) || { type: 'C' };
    const defCls = defAct.type === 'C' ? 'act-c' : defAct.type === 'D' ? 'act-d' : 'act-mix';
    items.push(`
      <li class="compiled-rule-item is-default">
        <span class="rule-idx">${escapeHtml(t('ruleDefaultIdx'))}</span>
        <span class="rule-text">${escapeHtml(t('ruleDefaultDesc'))}</span>
        <span class="rule-act-badge ${defCls}">${escapeHtml(formatActionLabel(defAct))}</span>
      </li>`);
    return items.join('');
  }

  function formatMoveSeqHtml(seq) {
    return String(seq || '')
      .split('')
      .map((ch) => `<span class="move-pip ${ch === 'C' ? 'pip-c' : 'pip-d'}" title="${escapeHtml(ch === 'C' ? t('moveFullC') : t('moveFullD'))}">${escapeHtml(ch === 'C' ? t('moveShortC') : t('moveShortD'))}</span>`)
      .join('');
  }

  function setCreateModalError(msg) {
    const el = $('create-modal-error');
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function setCreateModalStep(step) {
    const isPreview = step === 'preview';
    $('create-step-edit').classList.toggle('hidden', isPreview);
    $('create-step-preview').classList.toggle('hidden', !isPreview);
    setCreateModalError('');
  }

  function renderCreateModalOfflineBanner(status) {
    const banner = $('create-modal-offline-banner');
    if (!banner) return;
    $('create-invite-row').classList.toggle('hidden', !status.inviteRequired);

    if (!status.online) {
      banner.innerHTML = t('offlineBannerNoApi');
      banner.classList.remove('hidden');
      $('btn-compile-persona').disabled = true;
    } else if (!status.geminiConfigured) {
      banner.innerHTML = t('offlineBannerNoKey');
      banner.classList.remove('hidden');
      $('btn-compile-persona').disabled = true;
    } else {
      banner.classList.add('hidden');
      $('btn-compile-persona').disabled = false;
    }
  }

  async function openCreatePersonaModal() {
    $('create-persona-modal').classList.remove('hidden');
    setCreateModalStep('edit');

    const status = await checkApiHealth();
    renderCreateModalOfflineBanner(status);

    // Restore last used author nickname for convenience
    try {
      const savedAuthor = localStorage.getItem('pd_custom_author');
      if (savedAuthor && !$('input-persona-author').value.trim()) {
        $('input-persona-author').value = savedAuthor;
      }
    } catch (_) {}
  }

  function closeCreatePersonaModal() {
    $('create-persona-modal').classList.add('hidden');
    setCreateModalError('');
  }

  async function handleCompilePersona() {
    const author = $('input-persona-author').value.trim();
    const name = $('input-persona-name').value.trim();
    const prompt = $('input-persona-prompt').value.trim();
    const inviteCode = $('input-persona-invite').value.trim();

    if (!author) {
      setCreateModalError(t('errAuthorRequired'));
      $('input-persona-author').focus();
      return;
    }
    if (!name) {
      setCreateModalError(t('errNameRequired'));
      $('input-persona-name').focus();
      return;
    }
    if (prompt.length < 4) {
      setCreateModalError(t('errPromptShort'));
      $('input-persona-prompt').focus();
      return;
    }

    try {
      localStorage.setItem('pd_custom_author', author);
    } catch (_) {}

    setCreateModalError('');
    const btn = $('btn-compile-persona');
    btn.disabled = true;
    btn.textContent = t('btnCompiling');

    try {
      const resp = await fetch(`${API_BASE}/personas/compile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author,
          name,
          prompt,
          inviteCode: inviteCode || null,
          lang: I18n ? I18n.getLang() : 'zh',
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.detail || t('errCompileFailed', { status: resp.status }));
      }

      state.compiledDraft = {
        author,
        name,
        prompt,
        inviteCode,
        blueprint: data.blueprint,
        audition: data.audition,
        warnings: data.warnings || [],
      };
      renderCompiledPreview(state.compiledDraft);
      setCreateModalStep('preview');
    } catch (err) {
      setCreateModalError(err.message || t('errCompileGeneric'));
    } finally {
      btn.disabled = false;
      btn.textContent = t('btnCompile');
    }
  }

  function renderCompiledPreview(draft) {
    const bp = draft.blueprint;
    const aud = draft.audition;

    const previewAvatarEl = $('preview-persona-avatar');
    if (previewAvatarEl) {
      previewAvatarEl.innerHTML = avatarHtml(
        { id: 'custom_preview', name: draft.name, tag: bp.tag, blueprint: bp, color: '#38e2b5' },
        { size: 42 }
      );
    }
    $('preview-persona-title').textContent = t('previewTitleFormat', { name: draft.name, author: draft.author });
    $('preview-persona-tag').textContent = bp.tag || t('filterCustom');
    $('preview-persona-summary').textContent = bp.summary || draft.prompt;

    const warnEl = $('preview-warnings');
    if (draft.warnings && draft.warnings.length > 0) {
      warnEl.innerHTML = draft.warnings.map((w) => `<div>⚠ ${escapeHtml(w)}</div>`).join('');
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
      warnEl.innerHTML = '';
    }

    $('preview-rules-list').innerHTML = renderCompiledRulesHtml(bp);

    const probeBadge = (label, move) => {
      const isC = move === 'C';
      return `
        <div class="probe-chip">
          <span class="probe-label">${escapeHtml(label)}</span>
          <span class="probe-val ${isC ? 'is-c' : 'is-d'}">${escapeHtml(isC ? t('actC') : t('actD'))}</span>
        </div>`;
    };

    $('preview-probes-strip').innerHTML = [
      probeBadge(t('probeFirstMove'), aud.firstMove),
      probeBadge(t('probeRematch'), aud.rematchAfterBetrayal),
      probeBadge(t('probeLowEnergy'), aud.lowEnergyMove),
    ].join('');

    $('preview-audition-table').innerHTML = (aud.matches || [])
      .map((m) => {
        const oppName = I18n
          ? I18n.getStrategyNameById(m.opponentId, m.opponentName)
          : m.opponentName;
        return `
      <div class="audition-row">
        <div class="audition-opp">vs ${escapeHtml(oppName)}</div>
        <div class="audition-moves">${formatMoveSeqHtml(m.myMoves)}</div>
        <div class="audition-score mono">${m.myAvg.toFixed(1)} <span style="color:var(--muted);">/ ${m.oppAvg.toFixed(1)}</span></div>
      </div>`;
      })
      .join('');
  }

  async function handlePublishPersona() {
    const draft = state.compiledDraft;
    if (!draft) return;

    const btn = $('btn-publish-persona');
    btn.disabled = true;
    btn.textContent = t('btnPublishing');
    setCreateModalError('');

    try {
      const resp = await fetch(`${API_BASE}/personas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author: draft.author,
          name: draft.name,
          prompt: draft.prompt,
          blueprint: draft.blueprint,
          inviteCode: draft.inviteCode || null,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.detail || t('errPublishFailed', { status: resp.status }));
      }

      const personaRecord = data.persona;
      strategyRegistry.register(createCustomStrategyEntry(personaRecord));

      const autoAdd = $('chk-auto-add-pool').checked;
      closeCreatePersonaModal();

      // Clear form for next creation
      $('input-persona-name').value = '';
      $('input-persona-prompt').value = '';
      state.compiledDraft = null;

      if (autoAdd) {
        addToPool(personaRecord.id, 6);
      } else {
        renderLibrary();
      }
    } catch (err) {
      setCreateModalError(err.message || t('errPublishGeneric'));
    } finally {
      btn.disabled = false;
      btn.textContent = t('btnPublish');
    }
  }

  function openInspectPersonaModal(strategyId) {
    const s = strategyRegistry.get(strategyId);
    if (!s) return;
    state.inspectedStrategyId = strategyId;
    $('inspect-modal-title').textContent = stratName(s);
    $('inspect-modal-meta').textContent = `${t('badgeCustomBy', { author: s.author || t('anonymous') })} · ${stratTag(s) || t('filterCustom')}`;
    $('inspect-persona-prompt').textContent = s.prompt || s.description || '';
    $('inspect-rules-list').innerHTML = renderCompiledRulesHtml(s.blueprint || {});
    $('inspect-persona-modal').classList.remove('hidden');
  }

  function closeInspectPersonaModal() {
    state.inspectedStrategyId = null;
    $('inspect-persona-modal').classList.add('hidden');
  }

  /* ==================== MATCH PERSISTENCE, SHARE & HISTORY (P2) ==================== */
  let _noticeTimer = null;

  function hideMatchNotice() {
    const el = $('match-notice-banner');
    if (!el) return;
    el.classList.add('hidden');
    el.innerHTML = '';
    if (_noticeTimer) {
      clearTimeout(_noticeTimer);
      _noticeTimer = null;
    }
  }

  function showMatchNotice(message, type = 'info', autoHideMs = 6000) {
    const el = $('match-notice-banner');
    if (!el) return;
    if (_noticeTimer) {
      clearTimeout(_noticeTimer);
      _noticeTimer = null;
    }
    el.className = `match-notice is-${type}`;
    el.innerHTML = `
      <span class="match-notice-text">${escapeHtml(message)}</span>
      <button type="button" class="match-notice-close" aria-label="${escapeHtml(t('closeNoticeAria'))}">✕</button>
    `;
    const closeBtn = el.querySelector('.match-notice-close');
    if (closeBtn) closeBtn.addEventListener('click', hideMatchNotice);
    if (autoHideMs > 0) {
      _noticeTimer = setTimeout(hideMatchNotice, autoHideMs);
    }
  }

  function renderSavedMatchBar() {
    const bar = $('match-saved-bar');
    const saveBtn = $('btn-save-share-match');
    if (!bar || !saveBtn || !MatchStore) return;

    if (!state.currentSavedMatchId) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      saveBtn.textContent = t('btnSaveShare');
      saveBtn.classList.remove('btn-share-saved');
      saveBtn.disabled = !state.sim || state.isSavingMatch;
      return;
    }

    const matchId = state.currentSavedMatchId;
    const shareUrl = MatchStore.buildShareUrl(matchId);
    const snapTag = state.activeReplaySnapshot
      ? `<span class="match-snapshot-badge" title="${escapeHtml(t('snapshotBadgeTitle'))}">${escapeHtml(t('snapshotBadge'))}</span>`
      : '';

    bar.innerHTML = `
      <span class="match-id-badge">${escapeHtml(t('savedMatchIdBadge', { id: matchId }))}</span>
      ${snapTag}
      <button type="button" id="btn-copy-share-url" class="match-share-url-btn" title="${escapeHtml(t('copyUrlTitle'))}">
        <span>${escapeHtml(shareUrl)}</span>
        <span class="match-share-copy-hint">${escapeHtml(t('copyHint'))}</span>
      </button>
    `;
    bar.classList.remove('hidden');

    const copyBtn = $('btn-copy-share-url');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const copied = await MatchStore.copyToClipboard(shareUrl);
        showMatchNotice(
          copied ? t('noticeCopiedId', { id: matchId }) : t('noticeShareUrl', { url: shareUrl }),
          'success',
          3500
        );
      });
    }

    saveBtn.textContent = t('btnSavedCopy');
    saveBtn.classList.add('btn-share-saved');
    saveBtn.disabled = false;
  }

  async function handleSaveAndShareMatch() {
    if (!state.sim || !MatchStore || state.isSavingMatch) return;

    // Already saved: re-copy link without creating duplicate DB rows
    if (state.currentSavedMatchId) {
      const shareUrl = MatchStore.buildShareUrl(state.currentSavedMatchId);
      const copied = await MatchStore.copyToClipboard(shareUrl);
      showMatchNotice(
        copied
          ? t('noticeCopiedShare', { id: state.currentSavedMatchId })
          : t('noticeSavedUrl', { url: shareUrl }),
        'success',
        3500
      );
      return;
    }

    const saveBtn = $('btn-save-share-match');
    state.isSavingMatch = true;
    saveBtn.disabled = true;
    saveBtn.textContent = t('btnSaving');

    try {
      const payload = MatchStore.buildSavePayload({
        sim: state.sim,
        poolOrder:
          state.lastRunPoolOrder && state.lastRunPoolOrder.length > 0
            ? state.lastRunPoolOrder
            : state.poolOrder,
        poolColorSlot:
          state.lastRunPoolColorSlot && state.lastRunPoolColorSlot.size > 0
            ? state.lastRunPoolColorSlot
            : state.poolColorSlot,
        activeReplaySnapshot: state.activeReplaySnapshot,
        aiCommentary: state.currentAiCommentary,
      });
      const saveToken = state.commentaryRunToken;
      const commentaryIncludedInSave = Boolean(payload.aiCommentary);
      const res = await MatchStore.saveMatch(payload);
      state.currentSavedMatchId = res.matchId;
      if (commentaryIncludedInSave && state.commentaryRunToken === saveToken) {
        state.commentaryMeta = { ...state.commentaryMeta, persisted: true };
        renderCommentaryCard();
      } else if (
        !commentaryIncludedInSave &&
        state.commentaryRunToken === saveToken &&
        state.currentAiCommentary &&
        !state.commentaryMeta.persisted
      ) {
        // Commentary finished generating while POST /matches was in-flight: sync via PATCH
        try {
          await MatchStore.saveCommentary(res.matchId, state.currentAiCommentary);
          if (state.commentaryRunToken === saveToken) {
            state.commentaryMeta = { ...state.commentaryMeta, persisted: true };
            renderCommentaryCard();
          }
        } catch (_) {
          // Best-effort sync
        }
      }
      MatchStore.updateUrlMatchParam(res.matchId);
      renderSavedMatchBar();

      const shareUrl = MatchStore.buildShareUrl(res.matchId);
      const copied = await MatchStore.copyToClipboard(shareUrl);
      showMatchNotice(
        copied
          ? t('noticeSavedCopied', { id: res.matchId })
          : t('noticeSavedManual', { id: res.matchId }),
        'success',
        5000
      );
    } catch (err) {
      showMatchNotice(err.message || t('errSaveMatch'), 'error', 7000);
      renderSavedMatchBar();
    } finally {
      state.isSavingMatch = false;
      renderSavedMatchBar();
    }
  }

  function rerunActiveReplayWithNewSeed() {
    if (!state.activeReplaySnapshot || !MatchStore) {
      launchSimulation(true);
      return;
    }
    const snap = state.activeReplaySnapshot;
    const nextConfig = {
      ...snap.config,
      seed: Math.floor(Math.random() * 1e9),
    };
    state.currentSavedMatchId = null;
    resetCommentaryState(null);
    MatchStore.updateUrlMatchParam(null);

    try {
      const { sim, replaySnapshot } = MatchStore.runWithSnapshot({
        config: nextConfig,
        personasSnapshot: snap.personasSnapshot,
      });
      state.activeReplaySnapshot = replaySnapshot;
      applySimulationToViews(sim, true);
    } catch (err) {
      showMatchNotice(err.message || t('errRerunSeed'), 'error', 6000);
    }
  }

  async function loadSavedMatchById(rawInput, { silentNotice = false } = {}) {
    if (!MatchStore) return { ok: false, error: t('errStoreNotLoaded') };
    let matchId = String(rawInput || '').trim();
    // Allow pasting full share URLs like https://.../prisoner/?match=abc123456
    if (matchId.includes('match=')) {
      try {
        const parsed = new URL(matchId, window.location.origin);
        matchId = (parsed.searchParams.get('match') || '').trim();
      } catch (_) {
        const m = matchId.match(/[?&]match=([^&#]+)/);
        if (m) matchId = decodeURIComponent(m[1]).trim();
      }
    }
    if (!matchId) {
      const msg = t('errEnterMatchId');
      if (!silentNotice) showMatchNotice(msg, 'warn', 4500);
      return { ok: false, error: msg };
    }

    try {
      const data = await MatchStore.fetchMatch(matchId);
      const record = data && data.match;
      if (!record || !record.config) {
        throw new Error(t('errIncompleteMatch'));
      }

      const { sim, replaySnapshot } = MatchStore.runWithSnapshot({
        config: record.config,
        personasSnapshot: record.personasSnapshot || [],
      });

      state.currentSavedMatchId = record.id;
      resetCommentaryState(record.aiCommentary || null);
      state.activeReplaySnapshot = replaySnapshot;
      MatchStore.updateUrlMatchParam(record.id);

      closeMatchHistoryModal();
      hideMatchNotice();
      applySimulationToViews(sim, true);
      return { ok: true, matchId: record.id };
    } catch (err) {
      const msg =
        err.status === 404
          ? t('errMatchNotFound', { id: matchId })
          : err.message || t('errLoadMatchFailed', { id: matchId });
      if (!silentNotice) {
        showMatchNotice(msg, err.status === 404 ? 'warn' : 'error', 8000);
      }
      if (state.stage !== 'results' && state.stage !== 'arena') {
        MatchStore.updateUrlMatchParam(null);
      }
      return { ok: false, error: msg };
    }
  }

  function setHistoryModalError(msg) {
    const el = $('history-modal-error');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function closeMatchHistoryModal() {
    const modal = $('match-history-modal');
    if (modal) modal.classList.add('hidden');
    setHistoryModalError('');
  }

  async function openMatchHistoryModal() {
    const modal = $('match-history-modal');
    if (!modal || !MatchStore) return;
    modal.classList.remove('hidden');
    setHistoryModalError('');
    await refreshMatchHistory();
  }

  async function refreshMatchHistory() {
    const listEl = $('match-history-list');
    const storageBox = $('match-storage-box');
    if (!listEl || !MatchStore) return;

    listEl.innerHTML = `<div class="match-history-empty">${escapeHtml(t('historyLoading'))}</div>`;

    try {
      const data = await MatchStore.listMatches(30);
      const items = Array.isArray(data.matches) ? data.matches : [];
      const storage = data.storage || null;

      if (storage && storageBox) {
        const count = Number(storage.count) || 0;
        const maxCount = Math.max(1, Number(storage.maxCount) || 500);
        const pct = Math.min(100, Math.round((count / maxCount) * 100));
        $('match-storage-counts').textContent = t('storageCounts', { count, max: maxCount });
        const fillEl = $('match-storage-fill');
        fillEl.style.width = `${pct}%`;
        fillEl.classList.toggle('is-high', pct >= 85);
        $('match-storage-bytes').textContent = t('storageBytes', {
          used: MatchStore.formatBytes(storage.totalBytes),
          max: MatchStore.formatBytes(storage.maxTotalBytes),
        });
        storageBox.classList.remove('hidden');
      }

      if (items.length === 0) {
        listEl.innerHTML = `<div class="match-history-empty">${escapeHtml(t('historyEmpty'))}</div>`;
        return;
      }

      listEl.innerHTML = items
        .map((item) => {
          const s = item.summary || {};
          const isEco = s.mode === 'eco_evolution';
          const isCurrent = state.currentSavedMatchId === item.id;
          const modeLabel = MatchStore.formatModeLabel(s.mode);
          const participantsArr = Array.isArray(s.participants) ? s.participants : [];
          let title = s.verdictTitle || s.winnerName || modeLabel;
          if (I18n && I18n.isEn()) {
            const topPart = participantsArr[0];
            if (isEco && s.finalPopulation === 0) {
              title = t('kpiAllDead');
            } else if (topPart) {
              const pName = I18n.getStrategyNameById(topPart.id, topPart.name);
              title = isEco
                ? `${pName} (${topPart.finalCount ?? 0} alive)`
                : `${pName} — Champion`;
            }
          }
          const coopText =
            typeof s.coopRate === 'number'
              ? t('historyCoopRate', { pct: (s.coopRate * 100).toFixed(1) })
              : '';
          const roundsText = isEco
            ? t('historyEcoStats', {
                rounds: s.macroRounds || 0,
                init: s.totalPrisoners || 0,
                final: s.finalPopulation ?? '?',
              })
            : t('historyTourneyStats', {
                total: s.totalPrisoners || 0,
                rounds: s.macroRounds || 0,
                sub: s.subRounds || 0,
              });
          const participantsHtml = participantsArr
            .slice(0, 6)
            .map((p) => {
              const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(p.color || '') ? p.color : '';
              const dotStyle = safeColor ? `background:${safeColor};` : '';
              const pName = I18n ? I18n.getStrategyNameById(p.id, p.name || p.id) : p.name || p.id;
              const countStr = isEco
                ? `${p.initialCount ?? 0}→${p.finalCount ?? 0}`
                : t('historyParticipantCount', { n: p.initialCount ?? 0 });
              return `
                <span class="match-participant-chip">
                  <span class="match-participant-dot" style="${dotStyle}"></span>
                  <span>${escapeHtml(pName)} ${escapeHtml(countStr)}</span>
                </span>`;
            })
            .join('');

          return `
            <button type="button" class="match-history-card ${isCurrent ? 'is-current' : ''}" data-load-match="${escapeHtml(item.id)}">
              <div class="match-card-head">
                <div class="match-card-head-left">
                  <span class="match-mode-pill ${isEco ? 'is-eco' : 'is-tourney'}">${escapeHtml(modeLabel)}</span>
                  <span class="match-card-id">#${escapeHtml(item.id)}</span>
                  ${item.hasCommentary ? `<span class="match-ai-pill">${escapeHtml(t('historyAiPill'))}</span>` : ''}
                  ${isCurrent ? `<span class="match-current-pill">${escapeHtml(t('historyCurrentPill'))}</span>` : ''}
                </div>
                <span class="match-card-time">${escapeHtml(MatchStore.formatMatchTime(item.createdAt))}</span>
              </div>
              <div class="match-card-verdict">
                <span class="match-card-title">${escapeHtml(title)}</span>
                <span class="match-card-stats">${escapeHtml(roundsText)}${coopText ? ` · ${escapeHtml(coopText)}` : ''}</span>
              </div>
              ${participantsHtml ? `<div class="match-card-participants">${participantsHtml}</div>` : ''}
            </button>`;
        })
        .join('');

      listEl.querySelectorAll('[data-load-match]').forEach((card) => {
        card.addEventListener('click', async () => {
          setHistoryModalError('');
          const res = await loadSavedMatchById(card.dataset.loadMatch, { silentNotice: true });
          if (!res.ok) {
            setHistoryModalError(res.error || t('errLoadThisMatch'));
          }
        });
      });
    } catch (err) {
      setHistoryModalError(err.message || t('errLoadHistory'));
      listEl.innerHTML = `<div class="match-history-empty">${t('historyOffline')}</div>`;
    }
  }

  async function handleLoadMatchByInput() {
    const input = $('input-load-match-id');
    if (!input) return;
    const val = input.value.trim();
    if (!val) {
      setHistoryModalError(t('errEnterMatchIdOrUrl'));
      input.focus();
      return;
    }
    setHistoryModalError('');
    const btn = $('btn-load-match-id');
    btn.disabled = true;
    btn.textContent = t('btnLoadingMatch');
    try {
      const res = await loadSavedMatchById(val, { silentNotice: true });
      if (res.ok) {
        input.value = '';
      } else {
        setHistoryModalError(res.error || t('errLoadRetry'));
      }
    } finally {
      btn.disabled = false;
      btn.textContent = t('btnLoadMatch');
    }
  }

  /* ==================== AI COMMENTARY & CHART SPOTLIGHT (P1) ==================== */
  let _autoCommentaryTimer = null;

  function cancelAutoCommentaryTimer() {
    if (_autoCommentaryTimer !== null) {
      clearTimeout(_autoCommentaryTimer);
      _autoCommentaryTimer = null;
    }
  }

  function clearCommentarySpotlights() {
    if (Commentary && typeof Commentary.clearChartSpotlights === 'function') {
      Commentary.clearChartSpotlights([popChart, stratChart, indChart]);
    }
  }

  function handleHighlightCommentaryRange(range) {
    if (!Commentary || !state.sim || state.stage !== 'results') return;
    Commentary.spotlightCharts([popChart, stratChart, indChart], state.sim, range);
  }

  function resetCommentaryState(cachedRaw) {
    cancelAutoCommentaryTimer();
    clearCommentarySpotlights();
    state.commentaryRunToken++;
    const parsed = Commentary ? Commentary.parseBilingualCommentary(cachedRaw) : null;
    if (parsed) {
      state.currentAiCommentary = parsed;
      state.commentaryStatus = 'ready';
      state.commentaryMeta = { model: 'cached', cached: true, persisted: true };
      state.commentaryError = '';
      state.commentaryErrorInfo = null;
      state.commentaryAutoAttempted = true;
    } else {
      state.currentAiCommentary = null;
      state.commentaryStatus = 'idle';
      state.commentaryMeta = { model: '', cached: false, persisted: false };
      state.commentaryError = '';
      state.commentaryErrorInfo = null;
      state.commentaryAutoAttempted = false;
    }
  }

  function scheduleAutoCommentaryIfNeeded() {
    cancelAutoCommentaryTimer();
    if (
      state.stage !== 'results' ||
      !state.sim ||
      !Commentary ||
      !state.autoCommentaryEnabled ||
      state.commentaryAutoAttempted ||
      state.commentaryStatus !== 'idle' ||
      state.currentAiCommentary
    ) {
      return;
    }
    const scheduledToken = state.commentaryRunToken;
    _autoCommentaryTimer = setTimeout(() => {
      _autoCommentaryTimer = null;
      if (
        state.stage !== 'results' ||
        !state.sim ||
        state.commentaryRunToken !== scheduledToken ||
        !state.autoCommentaryEnabled ||
        state.commentaryAutoAttempted ||
        state.commentaryStatus !== 'idle' ||
        state.currentAiCommentary
      ) {
        return;
      }
      state.commentaryAutoAttempted = true;
      handleGenerateCommentary();
    }, 450);
  }

  function handleToggleAutoCommentary(enabled) {
    state.autoCommentaryEnabled = Boolean(enabled);
    if (Commentary) {
      Commentary.setAutoCommentaryEnabled(state.autoCommentaryEnabled);
    }
    if (!state.autoCommentaryEnabled) {
      cancelAutoCommentaryTimer();
      renderCommentaryCard();
      return;
    }
    renderCommentaryCard();
    if (
      state.stage === 'results' &&
      state.sim &&
      state.commentaryStatus === 'idle' &&
      !state.currentAiCommentary
    ) {
      state.commentaryAutoAttempted = true;
      handleGenerateCommentary();
    }
  }

  function renderCommentaryCard() {
    const container = $('ai-commentary-card');
    if (!container || !Commentary) return;
    clearCommentarySpotlights();
    const errorText =
      state.commentaryErrorInfo && state.commentaryErrorInfo.code === 'ip_rate_limit'
        ? t('aiRateLimitIp', { limit: state.commentaryErrorInfo.limit || 10 })
        : state.commentaryError || '';
    Commentary.renderCard(container, {
      status: state.commentaryStatus,
      commentary: state.currentAiCommentary,
      model: state.commentaryMeta.model || '',
      cached: Boolean(state.commentaryMeta.cached),
      persisted: Boolean(state.commentaryMeta.persisted),
      error: errorText,
      autoEnabled: state.autoCommentaryEnabled,
      sim: state.sim,
      onGenerate: () => handleGenerateCommentary(),
      onToggleAuto: handleToggleAutoCommentary,
      onHighlightRange: handleHighlightCommentaryRange,
      onClearHighlight: clearCommentarySpotlights,
    });
  }

  async function handleGenerateCommentary() {
    if (
      !state.sim ||
      !Commentary ||
      state.commentaryStatus === 'loading' ||
      state.currentAiCommentary
    ) {
      return;
    }

    cancelAutoCommentaryTimer();
    state.commentaryAutoAttempted = true;

    const myToken = state.commentaryRunToken;
    const targetMatchId = state.currentSavedMatchId || null;

    state.commentaryStatus = 'loading';
    state.commentaryError = '';
    state.commentaryErrorInfo = null;
    renderCommentaryCard();

    try {
      const digest =
        state.activeReplaySnapshot && MatchStore
          ? MatchStore.withReplayOverlay(() => Commentary.buildDigest(state.sim))
          : Commentary.buildDigest(state.sim);

      const res = await Commentary.requestCommentary({
        digest,
        matchId: targetMatchId,
      });

      // Discard stale response if user switched to a different match while awaiting Gemini
      if (state.commentaryRunToken !== myToken) return;

      const bilingual = Commentary.parseBilingualCommentary(
        (res && res.commentaryByLang) || (res && res.commentary) || null
      );
      const persisted = Boolean(res && res.persisted);

      state.currentAiCommentary = bilingual;
      state.commentaryStatus = 'ready';
      state.commentaryMeta = {
        model: (res && res.model) || '',
        cached: Boolean(res && res.cached),
        persisted,
      };
      state.commentaryError = '';
      state.commentaryErrorInfo = null;
      renderCommentaryCard();

      // Edge case: user saved the match while commentary generation was still in-flight
      if (!persisted && !targetMatchId && state.currentSavedMatchId && MatchStore && bilingual) {
        try {
          await MatchStore.saveCommentary(state.currentSavedMatchId, bilingual);
          if (state.commentaryRunToken === myToken) {
            state.commentaryMeta = { ...state.commentaryMeta, persisted: true };
            renderCommentaryCard();
          }
        } catch (_) {
          // Best-effort sync; commentary remains visible locally
        }
      }
    } catch (err) {
      if (state.commentaryRunToken !== myToken) return;
      state.commentaryStatus = 'error';
      state.commentaryError = err.message || t('aiErrorFallback');
      state.commentaryErrorInfo = err.errorCode
        ? { code: err.errorCode, limit: err.rateLimit }
        : null;
      renderCommentaryCard();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
