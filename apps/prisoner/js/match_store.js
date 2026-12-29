/**
 * P2 Match Persistence, Share-by-ID & Snapshot-Isolated Deterministic Replay Store
 * Exposes window.PDSim.MatchStore without modifying engine.js, strategies.js, arena.js, or charts.js.
 */
(function (global) {
  'use strict';

  const PDSim = global.PDSim || {};
  const {
    MATCH_PALETTE,
    DEFAULT_ECO_CONFIG,
    strategyRegistry,
    runSimulation,
    createCustomStrategyEntry,
  } = PDSim;

  const API_BASE = (global.PRISONER_API_BASE || './api').replace(/\/+$/, '');
  const BUILTIN_IDS = Object.freeze(
    new Set([
      'always_cooperate',
      'always_defect',
      'tit_for_tat',
      'grim_trigger',
      'random',
    ])
  );

  // ==================== Snapshot-Isolated Strategy Lookup Overlay ====================
  // Keeps strategyRegistry._strategies 100% pure (live library only), while allowing
  // replayed historical matches to render with their exact snapshotted blueprints, names,
  // and palette colors whenever the user is viewing Results/Arena for that match.
  const _origGet = strategyRegistry.get.bind(strategyRegistry);
  let _replayOverlayMap = null;
  let _overlayEnabledPredicate = () => false;
  let _forceOverlayDepth = 0;

  strategyRegistry.get = function patchedGet(id) {
    if (
      _replayOverlayMap &&
      (_forceOverlayDepth > 0 || _overlayEnabledPredicate()) &&
      _replayOverlayMap.has(id)
    ) {
      return _replayOverlayMap.get(id);
    }
    return _origGet(id);
  };

  function configureReplayScope(predicateFn) {
    _overlayEnabledPredicate = typeof predicateFn === 'function' ? predicateFn : () => false;
  }

  function hasLiveStrategy(id) {
    return Boolean(_origGet(id));
  }

  function getLiveStrategy(id) {
    return _origGet(id);
  }

  function clearReplayOverlay() {
    _replayOverlayMap = null;
  }

  function withReplayOverlay(fn) {
    _forceOverlayDepth++;
    try {
      return fn();
    } finally {
      _forceOverlayDepth--;
    }
  }

  // ==================== Deterministic Replay Hydration ====================
  function _resolvePaletteSlot(sid, colorSlots, poolOrder, fallbackIndex) {
    if (colorSlots && Number.isInteger(colorSlots[sid]) && colorSlots[sid] >= 0) {
      return colorSlots[sid] % MATCH_PALETTE.length;
    }
    if (Array.isArray(poolOrder)) {
      const idx = poolOrder.indexOf(sid);
      if (idx >= 0) return idx % MATCH_PALETTE.length;
    }
    return fallbackIndex % MATCH_PALETTE.length;
  }

  /**
   * Deterministically re-run a saved match using its exact config & custom persona snapshots
   * WITHOUT permanently mutating the live strategyRegistry library.
   */
  function _t(key, params) {
    const I18n = global.PDSim && global.PDSim.I18n;
    return I18n ? I18n.t(key, params) : key;
  }

  function runWithSnapshot({ config, personasSnapshot }) {
    if (!config || typeof config !== 'object' || !config.counts) {
      throw new Error(_t('errBadReplayConfig'));
    }

    const counts = {};
    for (const [sid, cnt] of Object.entries(config.counts)) {
      const n = Math.floor(Number(cnt) || 0);
      if (n > 0) counts[sid] = n;
    }
    const activeCountIds = Object.keys(counts);
    if (activeCountIds.length === 0) {
      throw new Error(_t('errNoParticipantsReplay'));
    }

    // Build lookup for snapshotted custom personas
    const snapshotList = Array.isArray(personasSnapshot) ? personasSnapshot : [];
    const snapshotById = new Map();
    for (const snap of snapshotList) {
      if (snap && snap.id) {
        snapshotById.set(snap.id, snap);
      }
    }

    // Preserve exact instantiation order so prisoner IDs (1..N) and PRNG pairings match 100%
    const rawOrder = Array.isArray(config.strategyOrder) && config.strategyOrder.length > 0
      ? config.strategyOrder
      : Array.isArray(config.poolOrder) && config.poolOrder.length > 0
      ? config.poolOrder
      : activeCountIds;

    const strategyOrder = [];
    const seen = new Set();
    for (const sid of rawOrder) {
      if (counts[sid] > 0 && !seen.has(sid)) {
        strategyOrder.push(sid);
        seen.add(sid);
      }
    }
    for (const sid of activeCountIds) {
      if (!seen.has(sid)) {
        strategyOrder.push(sid);
        seen.add(sid);
      }
    }

    const poolOrder =
      Array.isArray(config.poolOrder) && config.poolOrder.length > 0
        ? config.poolOrder.filter((sid) => counts[sid] > 0)
        : strategyOrder.slice();
    const colorSlots = {};
    const orderedMap = new Map();

    for (let i = 0; i < strategyOrder.length; i++) {
      const sid = strategyOrder[i];
      let entry = null;

      if (snapshotById.has(sid)) {
        entry = createCustomStrategyEntry(snapshotById.get(sid));
      } else {
        const live = _origGet(sid);
        if (!live) {
          throw new Error(_t('errMissingStrategySnap', { sid }));
        }
        // Shallow clone so match color overrides never leak back to live library entries
        entry = { ...live };
      }

      const slot = _resolvePaletteSlot(sid, config.colorSlots, poolOrder, i);
      const pal = MATCH_PALETTE[slot % MATCH_PALETTE.length];
      entry.color = pal.color;
      entry.colorSoft = pal.soft;
      colorSlots[sid] = slot;
      orderedMap.set(sid, entry);
    }

    const simConfig = {
      counts,
      mode: config.mode || 'eco_evolution',
      macroRounds: config.macroRounds,
      subRounds: config.subRounds,
      seed: config.seed,
    };
    if (simConfig.mode === 'eco_evolution') {
      const ecoIn = config.eco || {};
      simConfig.eco = {
        initialEnergy: ecoIn.initialEnergy ?? DEFAULT_ECO_CONFIG.initialEnergy,
        upkeepCost: ecoIn.upkeepCost ?? DEFAULT_ECO_CONFIG.upkeepCost,
        killThreshold: ecoIn.killThreshold ?? DEFAULT_ECO_CONFIG.killThreshold,
        reproThreshold: ecoIn.reproThreshold ?? DEFAULT_ECO_CONFIG.reproThreshold,
        maxPopulation: ecoIn.maxPopulation ?? DEFAULT_ECO_CONFIG.maxPopulation,
      };
    }

    // Temporarily swap internal map ONLY for synchronous runSimulation execution,
    // and suspend any stale replay overlay from a previous match so strategyRegistry.get()
    // reads exclusively from orderedMap during simulation.
    const liveMap = strategyRegistry._strategies;
    const prevOverlay = _replayOverlayMap;
    let sim;
    try {
      _replayOverlayMap = null;
      strategyRegistry._strategies = orderedMap;
      sim = runSimulation(simConfig);
      // Activate new replay overlay for Results & Arena rendering
      _replayOverlayMap = orderedMap;
    } catch (err) {
      _replayOverlayMap = prevOverlay;
      throw err;
    } finally {
      strategyRegistry._strategies = liveMap;
    }

    return {
      sim,
      replaySnapshot: {
        config: {
          schemaVersion: 1,
          mode: simConfig.mode,
          macroRounds: simConfig.macroRounds,
          subRounds: simConfig.subRounds,
          eco: simConfig.eco ? { ...simConfig.eco } : null,
          counts: { ...counts },
          seed: simConfig.seed,
          poolOrder: poolOrder.slice(),
          strategyOrder: strategyOrder.slice(),
          colorSlots: { ...colorSlots },
        },
        personasSnapshot: snapshotList.map((s) => JSON.parse(JSON.stringify(s))),
      },
    };
  }

  // ==================== Save Payload Builder ====================
  function _extractPersonaSnapshot(sid, activeReplaySnapshot) {
    if (activeReplaySnapshot && Array.isArray(activeReplaySnapshot.personasSnapshot)) {
      const fromSnap = activeReplaySnapshot.personasSnapshot.find((p) => p && p.id === sid);
      if (fromSnap) {
        return JSON.parse(JSON.stringify(fromSnap));
      }
    }
    const strat = _origGet(sid);
    if (!strat) return null;
    return {
      id: strat.id,
      name: strat.name,
      author: strat.author || '匿名',
      tag: strat.tag || '社区自创',
      summary: strat.description || (strat.blueprint && strat.blueprint.summary) || '',
      prompt: strat.prompt || '',
      blueprint: strat.blueprint ? JSON.parse(JSON.stringify(strat.blueprint)) : {},
      createdAt: strat.createdAt || null,
    };
  }

  function buildSavePayload({ sim, poolOrder, poolColorSlot, activeReplaySnapshot, aiCommentary }) {
    if (!sim || !sim.config) {
      throw new Error(_t('errNoSimToSave'));
    }

    const activeIds = Array.isArray(sim.activeStrategyIds) ? sim.activeStrategyIds.slice() : [];
    const activeCounts = {};
    for (const sid of activeIds) {
      const c = Math.floor(Number(sim.config.counts[sid]) || 0);
      if (c > 0) activeCounts[sid] = c;
    }

    let finalPoolOrder;
    const colorSlots = {};

    if (activeReplaySnapshot && activeReplaySnapshot.config) {
      finalPoolOrder = (activeReplaySnapshot.config.poolOrder || activeIds).filter(
        (sid) => activeCounts[sid] > 0
      );
      const snapSlots = activeReplaySnapshot.config.colorSlots || {};
      for (let i = 0; i < activeIds.length; i++) {
        const sid = activeIds[i];
        colorSlots[sid] = Number.isInteger(snapSlots[sid]) ? snapSlots[sid] : i % MATCH_PALETTE.length;
      }
    } else {
      finalPoolOrder = Array.isArray(poolOrder)
        ? poolOrder.filter((sid) => activeCounts[sid] > 0)
        : activeIds.slice();
      for (const sid of activeIds) {
        if (!finalPoolOrder.includes(sid)) finalPoolOrder.push(sid);
      }
      for (let i = 0; i < finalPoolOrder.length; i++) {
        const sid = finalPoolOrder[i];
        const slot =
          poolColorSlot && typeof poolColorSlot.get === 'function' && poolColorSlot.has(sid)
            ? poolColorSlot.get(sid)
            : i % MATCH_PALETTE.length;
        colorSlots[sid] = slot;
      }
    }

    const config = {
      schemaVersion: 1,
      mode: sim.config.mode,
      macroRounds: sim.isEco
        ? sim.config.maxMacroRounds || sim.config.macroRounds
        : sim.config.macroRounds,
      subRounds: sim.config.subRounds,
      eco: sim.isEco
        ? {
            initialEnergy: sim.config.eco.initialEnergy,
            upkeepCost: sim.config.eco.upkeepCost,
            killThreshold: sim.config.eco.killThreshold,
            reproThreshold: sim.config.eco.reproThreshold,
            maxPopulation: sim.config.eco.maxPopulation,
          }
        : null,
      counts: activeCounts,
      seed: sim.config.seed,
      poolOrder: finalPoolOrder,
      strategyOrder: activeIds,
      colorSlots,
    };

    const personasSnapshot = [];
    for (const sid of activeIds) {
      if (BUILTIN_IDS.has(sid)) continue;
      const snap = _extractPersonaSnapshot(sid, activeReplaySnapshot);
      if (snap) personasSnapshot.push(snap);
    }

    const topStrat = sim.summary && sim.summary.topStrategy;
    const isEco = Boolean(sim.isEco);
    const es = sim.ecoSummary || null;

    const participants = (sim.strategyLeaderboard || []).map((row) => {
      const p = {
        id: row.strategyId,
        name: row.name,
        color: row.color || '',
        initialCount: isEco ? row.initialCount : row.count,
      };
      if (isEco) {
        p.finalCount = row.finalCount;
        p.survived = Boolean(row.survived);
      } else {
        p.avgScore = Math.round(row.avgScore * 100) / 100;
      }
      return p;
    });

    let verdictTitle = '';
    let verdictType = '';
    let winnerName = '';
    let winnerColor = '';
    let winnerDetail = '';

    if (isEco && es) {
      verdictTitle = es.verdictTitle || '';
      verdictType = es.verdictType || '';
      if (es.finalPopulation === 0) {
        winnerName = '全员灭绝';
        winnerDetail = `第 ${es.extinctionMacroRound} 代全员能量耗尽`;
      } else if (topStrat) {
        winnerName = topStrat.name;
        winnerColor = topStrat.color || '';
        winnerDetail = `存活 ${topStrat.finalCount} 人（${Math.round(topStrat.finalShare * 100)}%）`;
      }
    } else if (topStrat) {
      verdictTitle = `${topStrat.name} 夺得积分冠军`;
      verdictType = 'tournament';
      winnerName = topStrat.name;
      winnerColor = topStrat.color || '';
      winnerDetail = `均分 ${topStrat.avgScore.toFixed(1)} · 场均 ${topStrat.avgPerPlay.toFixed(2)}`;
    }

    const summary = {
      mode: sim.config.mode,
      verdictTitle,
      verdictType,
      winnerName,
      winnerColor,
      winnerDetail,
      totalPrisoners: sim.summary ? sim.summary.totalPrisoners : Object.values(activeCounts).reduce((a, b) => a + b, 0),
      macroRounds: sim.config.macroRounds,
      subRounds: sim.config.subRounds,
      coopRate: sim.summary ? Math.round(sim.summary.overallCoopRate * 10000) / 10000 : 0,
      participants,
    };
    if (isEco && es) {
      summary.finalPopulation = es.finalPopulation;
    }

    const payload = { config, personasSnapshot, summary };
    if (aiCommentary) {
      const Commentary = global.PDSim && global.PDSim.Commentary;
      const serialized = Commentary && typeof Commentary.serializeBilingualCommentary === 'function'
        ? Commentary.serializeBilingualCommentary(aiCommentary)
        : typeof aiCommentary === 'string'
        ? aiCommentary.trim()
        : '';
      if (serialized) {
        payload.aiCommentary = serialized;
      }
    }
    return payload;
  }

  // ==================== API Calls ====================
  async function _requestJson(url, options) {
    let resp;
    try {
      resp = await fetch(url, { cache: 'no-store', ...options });
    } catch (_) {
      const err = new Error(_t('errNetworkApi'));
      err.status = 0;
      throw err;
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data.detail || _t('errRequestHttp', { status: resp.status }));
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function saveMatch(payload) {
    return _requestJson(`${API_BASE}/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  function listMatches(limit = 30) {
    const clamped = Math.max(1, Math.min(100, Math.floor(Number(limit) || 30)));
    return _requestJson(`${API_BASE}/matches?limit=${clamped}`, {
      method: 'GET',
    });
  }

  function fetchMatch(matchId) {
    const clean = String(matchId || '').trim();
    if (!clean) {
      const err = new Error(_t('errEnterMatchId'));
      err.status = 400;
      return Promise.reject(err);
    }
    return _requestJson(`${API_BASE}/matches/${encodeURIComponent(clean)}`, {
      method: 'GET',
    });
  }

  function saveCommentary(matchId, aiCommentary) {
    const clean = String(matchId || '').trim();
    const Commentary = global.PDSim && global.PDSim.Commentary;
    const serialized = Commentary && typeof Commentary.serializeBilingualCommentary === 'function'
      ? Commentary.serializeBilingualCommentary(aiCommentary)
      : String(aiCommentary || '').trim();
    return _requestJson(`${API_BASE}/matches/${encodeURIComponent(clean)}/commentary`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiCommentary: serialized }),
    });
  }

  // ==================== URL, Clipboard & Formatting Helpers ====================
  function buildShareUrl(matchId) {
    const url = new URL(global.location.href);
    url.searchParams.set('match', String(matchId));
    return url.toString();
  }

  function updateUrlMatchParam(matchId) {
    if (!global.history || typeof global.history.replaceState !== 'function') return;
    const url = new URL(global.location.href);
    if (matchId) {
      url.searchParams.set('match', String(matchId));
    } else {
      url.searchParams.delete('match');
    }
    global.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }

  function getMatchIdFromUrl() {
    try {
      const params = new URLSearchParams(global.location.search);
      const val = (params.get('match') || '').trim();
      return val || null;
    } catch (_) {
      return null;
    }
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // Fallback below
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function formatModeLabel(mode) {
    if (mode === 'eco_evolution') return _t('modeEcoEvolution');
    if (mode === 'round_robin') return _t('modeRoundRobin');
    if (mode === 'random_matching') return _t('modeRandomMatching');
    return _t('modeFallback');
  }

  function formatMatchTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diffSec >= 0 && diffSec < 60) return _t('timeJustNow');
    if (diffSec >= 60 && diffSec < 3600) return _t('timeMinAgo', { n: Math.floor(diffSec / 60) });
    if (diffSec >= 3600 && diffSec < 86400) return _t('timeHrAgo', { n: Math.floor(diffSec / 3600) });
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  global.PDSim = PDSim;
  global.PDSim.MatchStore = {
    BUILTIN_IDS,
    configureReplayScope,
    hasLiveStrategy,
    getLiveStrategy,
    clearReplayOverlay,
    withReplayOverlay,
    runWithSnapshot,
    buildSavePayload,
    saveMatch,
    listMatches,
    fetchMatch,
    saveCommentary,
    buildShareUrl,
    updateUrlMatchParam,
    getMatchIdFromUrl,
    copyToClipboard,
    formatModeLabel,
    formatMatchTime,
    formatBytes,
  };
})(window);
