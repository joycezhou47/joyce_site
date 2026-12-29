/**
 * Interactive High-DPI Canvas Score Curve Chart
 * Supports:
 * - Strategy mode: average curves with translucent min-max bands
 * - Individual mode: selected prisoner curve colored segment-by-segment by
 *   5-tier non-zero-sum match outcome, horizontal 3.0/1.0 benchmark lines
 *   in average mode, macro-round spotlight band, opponent dashed comparison curve,
 *   contextual tooltip, and click-to-jump to macro-round row.
 */
(function (global) {
  'use strict';

  const { strategyRegistry, MATCH_OUTCOMES } = global.PDSim;

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  class ScoreCurveChart {
    constructor(canvas, tooltipEl, options) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.tooltipEl = tooltipEl;
      this.options = options || {};

      this.sim = null;
      this.viewMode = this.options.viewMode || 'strategy'; // 'strategy' | 'individual'
      this.metric = 'cumulative'; // 'cumulative' | 'average'
      this.hiddenStrategies = new Set();

      // Individual mode linkage state
      this.selectedPrisonerId = null;
      this.hoveredPrisonerId = null;
      this.onlySelected = false;
      this.highlightMacroRound = null;
      this.pinnedMacroRound = null;

      this.hoverStep = null;
      this.hoverY = null;

      this.padding =
        this.viewMode === 'individual'
          ? { top: 24, right: 20, bottom: 26, left: 48 }
          : { top: 24, right: 24, bottom: 34, left: 54 };

      this._onResize = this.resize.bind(this);
      this._onMouseMove = this._handleMouseMove.bind(this);
      this._onMouseLeave = this._handleMouseLeave.bind(this);
      this._onClick = this._handleClick.bind(this);

      window.addEventListener('resize', this._onResize);
      canvas.addEventListener('mousemove', this._onMouseMove);
      canvas.addEventListener('mouseleave', this._onMouseLeave);
      canvas.addEventListener('click', this._onClick);
    }

    destroy() {
      window.removeEventListener('resize', this._onResize);
      this.canvas.removeEventListener('mousemove', this._onMouseMove);
      this.canvas.removeEventListener('mouseleave', this._onMouseLeave);
      this.canvas.removeEventListener('click', this._onClick);
    }

    setData(sim) {
      this.sim = sim;
      this.hiddenStrategies.clear();
      this.hoveredPrisonerId = null;
      this.highlightMacroRound = null;
      this.pinnedMacroRound = null;
      this.hoverStep = null;
      this.resize();
    }

    setMetric(metric) {
      this.metric = metric;
      this.render();
    }

    setOnlySelected(flag) {
      this.onlySelected = Boolean(flag);
      this.render();
    }

    setSelectedPrisoner(prisonerId) {
      this.selectedPrisonerId = prisonerId;
      this.highlightMacroRound = null;
      this.pinnedMacroRound = null;
      this.render();
    }

    setHighlightMacroRound(macroRound, isPinned) {
      if (isPinned) {
        this.pinnedMacroRound = macroRound;
      }
      this.highlightMacroRound = macroRound || this.pinnedMacroRound;
      this.render();
    }

    clearHoverMacroRound() {
      this.highlightMacroRound = this.pinnedMacroRound;
      this.render();
    }

    toggleStrategy(strategyId) {
      if (!this.sim) return true;
      if (this.hiddenStrategies.has(strategyId)) {
        this.hiddenStrategies.delete(strategyId);
      } else {
        const visibleCount = this.sim.activeStrategyIds.filter(
          (id) => !this.hiddenStrategies.has(id)
        ).length;
        if (visibleCount > 1) {
          this.hiddenStrategies.add(strategyId);
        }
      }
      this.render();
      return !this.hiddenStrategies.has(strategyId);
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.max(300, Math.floor(rect.width));
      this.height = Math.max(130, Math.floor(rect.height));
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.render();
    }

    _getPlotRect() {
      const p = this.padding;
      return {
        x: p.left,
        y: p.top,
        w: Math.max(10, this.width - p.left - p.right),
        h: Math.max(10, this.height - p.top - p.bottom),
      };
    }

    _getActiveMacroEntry() {
      if (
        this.viewMode !== 'individual' ||
        !this.sim ||
        this.selectedPrisonerId === null ||
        !this.highlightMacroRound
      ) {
        return null;
      }
      const p = this.sim.prisonerById.get(this.selectedPrisonerId);
      if (!p) return null;
      return p.matchHistory.find((e) => e.macroRound === this.highlightMacroRound) || null;
    }

    _getStrategyArray(series) {
      if (this.metric === 'energy' && series.avgEnergy) return series.avgEnergy;
      if (this.metric === 'average') return series.avgPerPlay;
      return series.avgScore;
    }

    _getPrisonerArray(p) {
      if (this.metric === 'energy' && p.energySeries) return p.energySeries;
      if (this.metric === 'average') return p.avgSeries;
      return p.scoreSeries;
    }

    _computeYMax() {
      if (!this.sim) return 10;
      if (this.metric === 'average') {
        return 5;
      }
      if (this.metric === 'energy') {
        const repro = this.sim.config.eco ? this.sim.config.eco.reproThreshold : 100;
        let maxE = Math.ceil(repro * 1.15);
        if (this.viewMode === 'strategy') {
          for (const sid of this.sim.activeStrategyIds) {
            if (this.hiddenStrategies.has(sid)) continue;
            const arr = this.sim.strategySeries[sid].maxEnergy || [];
            for (let i = 0; i < arr.length; i++) {
              if (arr[i] !== null && arr[i] > maxE) maxE = arr[i];
            }
          }
        } else {
          for (const p of this.sim.prisoners) {
            if (p.peakEnergy && p.peakEnergy > maxE) maxE = p.peakEnergy;
          }
        }
        return Math.ceil(maxE / 10) * 10;
      }

      let maxVal = 0;
      if (this.viewMode === 'strategy') {
        for (const sid of this.sim.activeStrategyIds) {
          if (this.hiddenStrategies.has(sid)) continue;
          const arr = this.sim.strategySeries[sid].maxScore;
          for (let i = 0; i < arr.length; i++) {
            if (arr[i] !== null && arr[i] > maxVal) maxVal = arr[i];
          }
        }
      } else {
        const activeEntry = this._getActiveMacroEntry();
        const oppId = activeEntry && !activeEntry.isBye ? activeEntry.opponentId : null;
        for (const p of this.sim.prisoners) {
          if (this.onlySelected && p.id !== this.selectedPrisonerId && p.id !== oppId) {
            continue;
          }
          if (
            !this.onlySelected &&
            this.hiddenStrategies.has(p.strategyId) &&
            p.id !== this.selectedPrisonerId
          ) {
            continue;
          }
          if (p.score > maxVal) maxVal = p.score;
        }
      }

      if (maxVal <= 0) return 10;
      const mag = Math.pow(10, Math.floor(Math.log10(maxVal)));
      const norm = maxVal / mag;
      const niceNorm = norm <= 1.2 ? 1.2 : norm <= 2 ? 2 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10;
      return Math.ceil(niceNorm * mag);
    }

    _stepToMacroRound(step) {
      if (!this.sim || step <= 0) return 1;
      return Math.min(this.sim.config.macroRounds, Math.ceil(step / this.sim.config.subRounds));
    }

    _handleClick(e) {
      if (this.viewMode !== 'individual' || !this.sim || !this.options.onSelectMacroRound) {
        return;
      }
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const plot = this._getPlotRect();
      if (mx < plot.x || mx > plot.x + plot.w || my < plot.y || my > plot.y + plot.h) {
        return;
      }

      const totalSteps = this.sim.config.totalSteps;
      const step = Math.max(
        1,
        Math.min(totalSteps, Math.round(((mx - plot.x) / plot.w) * totalSteps))
      );
      const macroRound = this._stepToMacroRound(step);
      this.options.onSelectMacroRound(macroRound);
    }

    _handleMouseMove(e) {
      if (!this.sim) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const plot = this._getPlotRect();

      if (mx < plot.x || mx > plot.x + plot.w || my < plot.y || my > plot.y + plot.h) {
        this._handleMouseLeave();
        return;
      }

      const totalSteps = this.sim.config.totalSteps;
      const ratio = (mx - plot.x) / plot.w;
      const step = Math.max(0, Math.min(totalSteps, Math.round(ratio * totalSteps)));
      this.hoverStep = step;
      this.hoverY = my;

      if (this.viewMode === 'individual') {
        const yMax = this._computeYMax();
        let bestId = null;
        let bestDist = 20;
        if (!this.onlySelected) {
          for (const p of this.sim.prisoners) {
            if (this.hiddenStrategies.has(p.strategyId) && p.id !== this.selectedPrisonerId) {
              continue;
            }
            const val = this._getPrisonerArray(p)[step];
            if (val === null || val === undefined) continue;
            const py = plot.y + plot.h - (val / yMax) * plot.h;
            const d = Math.abs(my - py);
            if (d < bestDist) {
              bestDist = d;
              bestId = p.id;
            }
          }
        }
        this.hoveredPrisonerId = bestId;
        this.canvas.style.cursor = 'pointer';
      }

      this.render();
      this._updateTooltip(mx, my, step);
    }

    _handleMouseLeave() {
      this.hoverStep = null;
      this.hoverY = null;
      this.hoveredPrisonerId = null;
      if (this.tooltipEl) {
        this.tooltipEl.classList.add('hidden');
      }
      this.render();
    }

    _updateTooltip(mx, my, step) {
      if (!this.tooltipEl || !this.sim) return;
      const I18n = global.PDSim && global.PDSim.I18n;
      const t = I18n ? I18n.t : (k) => k;
      const subRounds = this.sim.config.subRounds;
      const macro = step === 0 ? 0 : Math.ceil(step / subRounds);
      const sub = step === 0 ? 0 : ((step - 1) % subRounds) + 1;

      const header =
        step === 0
          ? t('chartInitHeader')
          : this.sim.isEco
          ? t('chartStepHeaderEco', { macro, sub, step })
          : t('chartStepHeaderTourney', { macro, sub, step });

      const formatVal = (val) => {
        if (val === null || val === undefined) return '—';
        if (this.metric === 'energy') return t('chartUnitEnergy', { val: val.toFixed(1) });
        if (this.metric === 'average') return t('chartUnitAvg', { val: val.toFixed(2) });
        return t('chartUnitPts', { val: val.toFixed(this.viewMode === 'strategy' ? 1 : 0) });
      };

      let rowsHtml = '';
      if (this.viewMode === 'strategy') {
        const items = this.sim.activeStrategyIds
          .filter((sid) => !this.hiddenStrategies.has(sid))
          .map((sid) => {
            const strat = strategyRegistry.get(sid);
            const series = this.sim.strategySeries[sid];
            const val = this._getStrategyArray(series)[step];
            const alive = this.sim.isEco && series.aliveCount ? series.aliveCount[step] : null;
            return { strat, val, alive };
          })
          .sort((a, b) => (b.val ?? -1) - (a.val ?? -1));

        rowsHtml = items
          .map(
            (item) => `
            <div class="chart-tt-row">
              <span class="chart-tt-dot" style="background:${item.strat.color}"></span>
              <span class="chart-tt-name">${I18n ? I18n.getStrategyName(item.strat) : item.strat.name}${item.alive !== null ? t('chartAliveInline', { n: item.alive }) : ''}</span>
              <span class="chart-tt-val">${item.val === null || item.val === undefined ? t('chartExtinct') : formatVal(item.val)}</span>
            </div>`
          )
          .join('');
      } else {
        const selP =
          this.selectedPrisonerId !== null
            ? this.sim.prisonerById.get(this.selectedPrisonerId)
            : null;

        if (selP) {
          const selVal = this._getPrisonerArray(selP)[step];
          let statusLabel = formatVal(selVal);
          if (selVal === null || selVal === undefined) {
            if (this.sim.isEco && step < selP.bornStep) statusLabel = t('chartUnborn', { round: selP.bornMacroRound });
            else if (this.sim.isEco && selP.diedStep !== null && step > selP.diedStep) statusLabel = t('chartEliminatedAt', { round: selP.diedMacroRound });
          }
          rowsHtml += `
            <div class="chart-tt-row is-highlighted">
              <span class="chart-tt-dot" style="background:${selP.color}"></span>
              <span class="chart-tt-name">${I18n ? I18n.getPrisonerLabel(selP) : selP.label}</span>
              <span class="chart-tt-val">${statusLabel}</span>
            </div>`;

          if (macro >= 1) {
            const entry = selP.matchHistory.find((m) => m.macroRound === macro);
            if (entry) {
              const prefix = this.sim.isEco
                ? t('roundPrefixEco', { round: macro })
                : t('roundPrefixTourney', { round: macro });
              if (entry.isBye) {
                rowsHtml += `<div class="chart-tt-note">${entry.isIsolated ? t('chartNoteIsolated', { prefix }) : t('chartNoteBye', { prefix })}</div>`;
              } else {
                const opp = this.sim.prisonerById.get(entry.opponentId);
                const meta = MATCH_OUTCOMES[entry.outcomeType];
                const oppVal = this._getPrisonerArray(opp)[step];
                const oppLabel = I18n ? I18n.getPrisonerLabel(opp) : opp.label;
                const outcomeLabel = I18n ? I18n.getOutcomeLabel(entry.outcomeType, entry.isExtremeOutcome) : entry.outcomeLabel;
                const noteText =
                  typeof entry.energyDelta === 'number'
                    ? t('chartNoteMatchEco', {
                        outcome: outcomeLabel,
                        s1: entry.myScore,
                        s2: entry.oppScore,
                        delta: `${entry.energyDelta >= 0 ? '+' : ''}${entry.energyDelta.toFixed(1)}`,
                      })
                    : t('chartNoteMatchTourney', {
                        outcome: outcomeLabel,
                        s1: entry.myScore,
                        s2: entry.oppScore,
                        avg: entry.myAvg.toFixed(1),
                      });
                rowsHtml += `
                  <div class="chart-tt-row">
                    <span class="chart-tt-dot" style="background:${opp.color}"></span>
                    <span class="chart-tt-name">${t('chartOpponentLabel', { label: oppLabel })}</span>
                    <span class="chart-tt-val">${formatVal(oppVal)}</span>
                  </div>
                  <div class="chart-tt-note" style="color:${meta.color};">
                    ${noteText}
                  </div>`;
              }
            }
          }
        }
      }

      this.tooltipEl.innerHTML = `<div class="chart-tt-title">${header}</div>${rowsHtml}`;
      this.tooltipEl.classList.remove('hidden');

      const ttW = this.tooltipEl.offsetWidth || 225;
      const ttH = this.tooltipEl.offsetHeight || 100;
      let left = mx + 14;
      if (left + ttW > this.width - 8) {
        left = mx - ttW - 14;
      }
      let top = Math.max(4, Math.min(this.height - ttH - 4, my - ttH / 2));
      this.tooltipEl.style.left = left + 'px';
      this.tooltipEl.style.top = top + 'px';
    }

    render() {
      const ctx = this.ctx;
      if (!this.sim || !this.width || !this.height) return;

      ctx.clearRect(0, 0, this.width, this.height);
      const plot = this._getPlotRect();
      const totalSteps = this.sim.config.totalSteps;
      const subRounds = this.sim.config.subRounds;
      const macroRounds = this.sim.config.macroRounds;
      const yMax = this._computeYMax();

      const xFor = (step) => plot.x + (totalSteps > 0 ? (step / totalSteps) * plot.w : 0);
      const yFor = (val) => plot.y + plot.h - (Math.max(0, val) / yMax) * plot.h;

      // 1. Macro-round spotlight band (tinted by outcome color!)
      const activeEntry = this._getActiveMacroEntry();
      if (this.viewMode === 'individual' && this.highlightMacroRound) {
        const startStep = (this.highlightMacroRound - 1) * subRounds;
        const endStep = Math.min(totalSteps, this.highlightMacroRound * subRounds);
        const bx1 = xFor(startStep);
        const bx2 = xFor(endStep);
        const bandColor =
          activeEntry && !activeEntry.isBye
            ? MATCH_OUTCOMES[activeEntry.outcomeType].color
            : '#38e2b5';

        ctx.save();
        ctx.fillStyle = hexToRgba(bandColor, 0.16);
        ctx.fillRect(bx1, plot.y, Math.max(4, bx2 - bx1), plot.h);
        ctx.strokeStyle = hexToRgba(bandColor, 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx1, plot.y);
        ctx.lineTo(bx1, plot.y + plot.h);
        ctx.moveTo(bx2, plot.y);
        ctx.lineTo(bx2, plot.y + plot.h);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Grid lines (Y)
      const yTicks = this.height < 180 ? 3 : 4;
      ctx.save();
      ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      for (let i = 0; i <= yTicks; i++) {
        const val = (yMax / yTicks) * i;
        const y = yFor(val);
        ctx.strokeStyle = i === 0 ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plot.x, y);
        ctx.lineTo(plot.x + plot.w, y);
        ctx.stroke();

        const label = this.metric === 'average' ? val.toFixed(1) : Math.round(val).toString();
        ctx.fillText(label, plot.x - 8, y);
      }

      // Benchmark reference lines in average / energy mode
      const I18n = global.PDSim && global.PDSim.I18n;
      const t = I18n ? I18n.t : (k) => k;
      if (this.metric === 'average' || this.metric === 'energy') {
        const ecoCfg = this.sim.config.eco || { initialEnergy: 50, reproThreshold: 100, killThreshold: 0 };
        const benchmarks =
          this.metric === 'energy'
            ? [
                { val: ecoCfg.reproThreshold, color: '#38e2b5', label: t('bmRepro', { val: ecoCfg.reproThreshold }) },
                { val: ecoCfg.initialEnergy, color: '#64748b', label: t('bmInit', { val: ecoCfg.initialEnergy }) },
                { val: ecoCfg.killThreshold, color: '#ff5c6c', label: t('bmKill', { val: ecoCfg.killThreshold }) },
              ]
            : [
                { val: 3.0, color: '#38e2b5', label: t('bmWinWin') },
                { val: 1.0, color: '#f5b942', label: t('bmLoseLose') },
              ];
        for (const bm of benchmarks) {
          const by = yFor(bm.val);
          ctx.save();
          ctx.strokeStyle = hexToRgba(bm.color, 0.48);
          ctx.setLineDash([5, 4]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(plot.x, by);
          ctx.lineTo(plot.x + plot.w, by);
          ctx.stroke();

          ctx.setLineDash([]);
          ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          ctx.fillStyle = hexToRgba(bm.color, 0.9);
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(bm.label, plot.x + plot.w - 4, by - 2);
          ctx.restore();
        }
      }

      // Subtle vertical macro-round dividers
      if (macroRounds <= 35) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
        ctx.setLineDash([2, 4]);
        for (let m = 1; m < macroRounds; m++) {
          const sx = xFor(m * subRounds);
          ctx.beginPath();
          ctx.moveTo(sx, plot.y);
          ctx.lineTo(sx, plot.y + plot.h);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // X-axis macro-round labels
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const maxXLabels = Math.min(10, macroRounds);
      const labelStepM = Math.max(1, Math.ceil(macroRounds / maxXLabels));
      const axisKey = this.sim.isEco ? 'chartAxisGen' : 'chartAxisRound';
      ctx.fillText(t('chartAxisStart'), xFor(0), plot.y + plot.h + 7);
      for (let m = labelStepM; m <= macroRounds; m += labelStepM) {
        ctx.fillText(t(axisKey, { n: m }), xFor(m * subRounds), plot.y + plot.h + 7);
      }
      if (macroRounds % labelStepM !== 0 && macroRounds > 1) {
        ctx.fillText(t(axisKey, { n: macroRounds }), xFor(totalSteps), plot.y + plot.h + 7);
      }
      ctx.restore();

      const stride = Math.max(1, Math.floor(totalSteps / 320));

      const strokeNullSafe = (arr) => {
        let drawing = false;
        ctx.beginPath();
        for (let step = 0; step <= totalSteps; step += stride) {
          const v = arr[step];
          if (v === null || v === undefined) {
            drawing = false;
            continue;
          }
          const x = xFor(step);
          const y = yFor(v);
          if (!drawing) {
            ctx.moveTo(x, y);
            drawing = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        const lastV = arr[totalSteps];
        if (lastV !== null && lastV !== undefined && drawing) {
          ctx.lineTo(xFor(totalSteps), yFor(lastV));
        }
        ctx.stroke();
      };

      const fillNullSafeBand = (maxArr, minArr, color) => {
        let segStart = null;
        const flush = (a, b) => {
          if (b < a) return;
          ctx.save();
          ctx.beginPath();
          for (let step = a; step <= b; step += stride) {
            const x = xFor(step);
            const y = yFor(maxArr[step]);
            if (step === a) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.lineTo(xFor(b), yFor(maxArr[b]));
          ctx.lineTo(xFor(b), yFor(minArr[b]));
          for (let step = b; step >= a; step -= stride) {
            ctx.lineTo(xFor(step), yFor(minArr[step]));
          }
          ctx.lineTo(xFor(a), yFor(minArr[a]));
          ctx.closePath();
          ctx.fillStyle = hexToRgba(color, 0.11);
          ctx.fill();
          ctx.restore();
        };
        for (let step = 0; step <= totalSteps; step++) {
          const valid =
            maxArr[step] !== null &&
            maxArr[step] !== undefined &&
            minArr[step] !== null &&
            minArr[step] !== undefined;
          if (valid && segStart === null) {
            segStart = step;
          } else if (!valid && segStart !== null) {
            flush(segStart, step - 1);
            segStart = null;
          }
        }
        if (segStart !== null) {
          flush(segStart, totalSteps);
        }
      };

      if (this.viewMode === 'strategy') {
        const visibleIds = this.sim.activeStrategyIds.filter(
          (sid) => !this.hiddenStrategies.has(sid)
        );

        if (this.metric === 'cumulative' || this.metric === 'energy') {
          for (const sid of visibleIds) {
            const strat = strategyRegistry.get(sid);
            const s = this.sim.strategySeries[sid];
            const maxA = this.metric === 'energy' ? s.maxEnergy : s.maxScore;
            const minA = this.metric === 'energy' ? s.minEnergy : s.minScore;
            if (maxA && minA) {
              fillNullSafeBand(maxA, minA, strat.color);
            }
          }
        }

        for (const sid of visibleIds) {
          const strat = strategyRegistry.get(sid);
          const s = this.sim.strategySeries[sid];
          const arr = this._getStrategyArray(s);
          ctx.save();
          ctx.strokeStyle = strat.color;
          ctx.lineWidth = 2.6;
          ctx.lineJoin = 'round';
          strokeNullSafe(arr);
          ctx.restore();
        }
      } else {
        // Individual participant curves
        const selId = this.selectedPrisonerId;
        const oppId = activeEntry && !activeEntry.isBye ? activeEntry.opponentId : null;

        // Background participants (cap count for smooth 60fps in high-birth eco runs)
        if (!this.onlySelected) {
          const bgPool =
            this.sim.prisoners.length > 90
              ? this.sim.individualLeaderboard.slice(0, 65)
              : this.sim.prisoners;
          for (const p of bgPool) {
            if (p.id === selId || p.id === oppId) continue;
            if (this.hiddenStrategies.has(p.strategyId)) continue;
            const arr = this._getPrisonerArray(p);
            ctx.save();
            ctx.strokeStyle = hexToRgba(p.color, selId !== null ? 0.14 : 0.45);
            ctx.lineWidth = 1.1;
            strokeNullSafe(arr);
            ctx.restore();
          }
        }

        // Matched opponent dashed comparison curve
        if (oppId !== null) {
          const opp = this.sim.prisonerById.get(oppId);
          if (opp) {
            const arr = this._getPrisonerArray(opp);
            ctx.save();
            ctx.strokeStyle = hexToRgba(opp.color, 0.78);
            ctx.lineWidth = 1.8;
            ctx.setLineDash([5, 4]);
            strokeNullSafe(arr);
            ctx.restore();
          }
        }

        // Selected prisoner curve: colored segment-by-segment by each macro-round's non-zero-sum outcome!
        if (selId !== null) {
          const selP = this.sim.prisonerById.get(selId);
          if (selP) {
            const arr = this._getPrisonerArray(selP);

            for (const entry of selP.matchHistory) {
              const m = entry.macroRound;
              const sStart = Math.max(selP.bornStep || 0, (m - 1) * subRounds);
              const sEnd = Math.min(totalSteps, m * subRounds);
              const isSpotlight = this.highlightMacroRound === m;
              const segColor = entry.isBye
                ? '#64748b'
                : MATCH_OUTCOMES[entry.outcomeType].color;

              ctx.save();
              ctx.strokeStyle = segColor;
              ctx.lineWidth = isSpotlight ? 4.4 : 3.0;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              if (entry.isBye) {
                ctx.setLineDash([3, 3]);
              }
              if (isSpotlight) {
                ctx.shadowColor = segColor;
                ctx.shadowBlur = 12;
              } else {
                ctx.shadowColor = hexToRgba(segColor, 0.45);
                ctx.shadowBlur = 5;
              }

              let started = false;
              ctx.beginPath();
              for (let step = sStart; step <= sEnd; step++) {
                const v = arr[step];
                if (v === null || v === undefined) continue;
                const x = xFor(step);
                const y = yFor(v);
                if (!started) {
                  ctx.moveTo(x, y);
                  started = true;
                } else {
                  ctx.lineTo(x, y);
                }
              }
              ctx.stroke();
              ctx.restore();

              // Crisp macro-round end joint dot
              const endVal = arr[sEnd];
              if (macroRounds <= 40 && endVal !== null && endVal !== undefined) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(xFor(sEnd), yFor(endVal), isSpotlight ? 4.2 : 2.2, 0, Math.PI * 2);
                ctx.fillStyle = segColor;
                ctx.fill();
                if (isSpotlight) {
                  ctx.lineWidth = 1.8;
                  ctx.strokeStyle = '#ffffff';
                  ctx.stroke();
                }
                ctx.restore();
              }
            }

            // Eco birth & death lifecycle markers on selected prisoner curve
            if (this.sim.isEco) {
              if (selP.bornStep > 0 && arr[selP.bornStep] !== null && arr[selP.bornStep] !== undefined) {
                const bx = xFor(selP.bornStep);
                const by = yFor(arr[selP.bornStep]);
                ctx.save();
                ctx.beginPath();
                ctx.arc(bx, by, 4.5, 0, Math.PI * 2);
                ctx.fillStyle = '#38bdf8';
                ctx.fill();
                ctx.lineWidth = 1.6;
                ctx.strokeStyle = '#ffffff';
                ctx.stroke();
                ctx.restore();
              }
              if (selP.diedStep !== null && arr[selP.diedStep] !== null && arr[selP.diedStep] !== undefined) {
                const dx = xFor(selP.diedStep);
                const dy = yFor(arr[selP.diedStep]);
                ctx.save();
                ctx.strokeStyle = '#f43f5e';
                ctx.lineWidth = 2.4;
                ctx.beginPath();
                ctx.moveTo(dx - 5, dy - 5);
                ctx.lineTo(dx + 5, dy + 5);
                ctx.moveTo(dx + 5, dy - 5);
                ctx.lineTo(dx - 5, dy + 5);
                ctx.stroke();
                ctx.restore();
              }
            }

            // Floating callout pill for spotlighted macro-round
            if (this.highlightMacroRound) {
              const sStart = (this.highlightMacroRound - 1) * subRounds;
              const sEnd = Math.min(totalSteps, this.highlightMacroRound * subRounds);
              const midX = (xFor(sStart) + xFor(sEnd)) / 2;

              ctx.save();
              const spotColor =
                activeEntry && !activeEntry.isBye
                  ? MATCH_OUTCOMES[activeEntry.outcomeType].color
                  : '#38e2b5';
              if (arr[sStart] !== null && arr[sStart] !== undefined) {
                ctx.beginPath();
                ctx.arc(xFor(sStart), yFor(arr[sStart]), 4, 0, Math.PI * 2);
                ctx.fillStyle = spotColor;
                ctx.fill();
                ctx.lineWidth = 1.8;
                ctx.strokeStyle = '#ffffff';
                ctx.stroke();
              }

              const roundPrefix = this.sim.isEco
                ? t('roundBadgeEco', { round: this.highlightMacroRound })
                : t('roundPrefixTourney', { round: this.highlightMacroRound });
              let calloutText = roundPrefix;
              if (activeEntry) {
                if (activeEntry.isBye) {
                  calloutText = activeEntry.isIsolated
                    ? t('chartCalloutIsolated', { prefix: roundPrefix })
                    : t('chartCalloutBye', { prefix: roundPrefix });
                } else {
                  const opp = this.sim.prisonerById.get(activeEntry.opponentId);
                  const oppLabel = I18n ? I18n.getPrisonerLabel(opp) : opp.label;
                  const outLbl = I18n ? I18n.getOutcomeLabel(activeEntry.outcomeType, activeEntry.isExtremeOutcome) : activeEntry.outcomeLabel;
                  const tail =
                    this.sim.isEco && typeof activeEntry.energyDelta === 'number'
                      ? t('chartCalloutEnergyTail', { delta: `${activeEntry.energyDelta >= 0 ? '+' : ''}${activeEntry.energyDelta.toFixed(1)}` })
                      : t('chartCalloutScoreTail', { pts: activeEntry.myScore });
                  calloutText = `${roundPrefix} vs ${oppLabel} · ${outLbl}${tail}`;
                }
              }

              ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
              const tw = ctx.measureText(calloutText).width + 16;
              const bx = Math.max(plot.x, Math.min(plot.x + plot.w - tw, midX - tw / 2));
              const by = 2;
              ctx.fillStyle = 'rgba(14, 17, 22, 0.96)';
              ctx.strokeStyle = hexToRgba(spotColor, 0.85);
              ctx.lineWidth = 1.2;
              this._roundRect(ctx, bx, by, tw, 19, 6);
              ctx.fill();
              ctx.stroke();

              ctx.fillStyle = '#f8fafc';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(calloutText, bx + tw / 2, by + 10);
              ctx.restore();
            }
          }
        }
      }

      // Hover crosshair
      if (this.hoverStep !== null) {
        const hx = xFor(this.hoverStep);
        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx, plot.y);
        ctx.lineTo(hx, plot.y + plot.h);
        ctx.stroke();
        ctx.restore();

        if (this.viewMode === 'strategy') {
          for (const sid of this.sim.activeStrategyIds) {
            if (this.hiddenStrategies.has(sid)) continue;
            const strat = strategyRegistry.get(sid);
            const s = this.sim.strategySeries[sid];
            const val = this._getStrategyArray(s)[this.hoverStep];
            if (val === null || val === undefined) continue;
            ctx.save();
            ctx.beginPath();
            ctx.arc(hx, yFor(val), 4.5, 0, Math.PI * 2);
            ctx.fillStyle = strat.color;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#0f172a';
            ctx.stroke();
            ctx.restore();
          }
        } else if (this.selectedPrisonerId !== null) {
          const p = this.sim.prisonerById.get(this.selectedPrisonerId);
          if (p) {
            const val = this._getPrisonerArray(p)[this.hoverStep];
            if (val !== null && val !== undefined) {
              const m = this._stepToMacroRound(this.hoverStep);
              const entry = p.matchHistory.find((e) => e.macroRound === m);
              const dotColor =
                entry && !entry.isBye ? MATCH_OUTCOMES[entry.outcomeType].color : p.color;
              ctx.save();
              ctx.beginPath();
              ctx.arc(hx, yFor(val), 4.8, 0, Math.PI * 2);
              ctx.fillStyle = dotColor;
              ctx.fill();
              ctx.lineWidth = 2;
              ctx.strokeStyle = '#ffffff';
              ctx.stroke();
              ctx.restore();
            }
          }
        }
      }
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
  }

  /**
   * Interactive Population Evolution Chart (Stacked Area + Line modes)
   * Visualizes species counts, total population dynamics, carrying capacity,
   * and extinction milestones across generations.
   */
  class PopulationChart {
    constructor(canvas, tooltipEl) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.tooltipEl = tooltipEl;

      this.sim = null;
      this.chartStyle = 'stacked'; // 'stacked' | 'line'
      this.hiddenStrategies = new Set();
      this.hoverStep = null;
      this.padding = { top: 24, right: 24, bottom: 34, left: 50 };

      this._onResize = this.resize.bind(this);
      this._onMouseMove = this._handleMouseMove.bind(this);
      this._onMouseLeave = this._handleMouseLeave.bind(this);

      window.addEventListener('resize', this._onResize);
      canvas.addEventListener('mousemove', this._onMouseMove);
      canvas.addEventListener('mouseleave', this._onMouseLeave);
    }

    destroy() {
      window.removeEventListener('resize', this._onResize);
      this.canvas.removeEventListener('mousemove', this._onMouseMove);
      this.canvas.removeEventListener('mouseleave', this._onMouseLeave);
    }

    setData(sim) {
      this.sim = sim;
      this.hiddenStrategies.clear();
      this.hoverStep = null;
      this.resize();
    }

    setChartStyle(style) {
      this.chartStyle = style;
      this.render();
    }

    toggleStrategy(strategyId) {
      if (!this.sim) return true;
      if (this.hiddenStrategies.has(strategyId)) {
        this.hiddenStrategies.delete(strategyId);
      } else {
        const visibleCount = this.sim.activeStrategyIds.filter(
          (id) => !this.hiddenStrategies.has(id)
        ).length;
        if (visibleCount > 1) {
          this.hiddenStrategies.add(strategyId);
        }
      }
      this.render();
      return !this.hiddenStrategies.has(strategyId);
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.max(300, Math.floor(rect.width));
      this.height = Math.max(180, Math.floor(rect.height));
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.render();
    }

    _getPlotRect() {
      const p = this.padding;
      return {
        x: p.left,
        y: p.top,
        w: Math.max(10, this.width - p.left - p.right),
        h: Math.max(10, this.height - p.top - p.bottom),
      };
    }

    _computeYMax() {
      if (!this.sim || !this.sim.isEco) return 20;
      const maxPop = this.sim.config.eco.maxPopulation;
      const peak = this.sim.ecoSummary.peakPopulation;
      if (this.chartStyle === 'stacked') {
        const ref = Math.max(maxPop, peak);
        return Math.max(10, Math.ceil((ref * 1.08) / 10) * 10);
      }
      let maxVal = peak;
      for (const sid of this.sim.activeStrategyIds) {
        if (this.hiddenStrategies.has(sid)) continue;
        const arr = this.sim.strategySeries[sid].aliveCount;
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] > maxVal) maxVal = arr[i];
        }
      }
      return Math.max(10, Math.ceil((Math.max(maxVal, maxPop * 0.5) * 1.1) / 5) * 5);
    }

    _handleMouseMove(e) {
      if (!this.sim || !this.sim.isEco) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const plot = this._getPlotRect();

      if (mx < plot.x || mx > plot.x + plot.w || my < plot.y || my > plot.y + plot.h) {
        this._handleMouseLeave();
        return;
      }

      const totalSteps = this.sim.config.totalSteps;
      const ratio = (mx - plot.x) / plot.w;
      const step = Math.max(0, Math.min(totalSteps, Math.round(ratio * totalSteps)));
      this.hoverStep = step;
      this.render();
      this._updateTooltip(mx, my, step);
    }

    _handleMouseLeave() {
      this.hoverStep = null;
      if (this.tooltipEl) {
        this.tooltipEl.classList.add('hidden');
      }
      this.render();
    }

    _updateTooltip(mx, my, step) {
      if (!this.tooltipEl || !this.sim || !this.sim.isEco) return;
      const I18n = global.PDSim && global.PDSim.I18n;
      const t = I18n ? I18n.t : (k) => k;
      const subRounds = this.sim.config.subRounds;
      const macro = step === 0 ? 0 : Math.ceil(step / subRounds);
      const totalAlive = this.sim.totalPopulationSeries[step] ?? 0;
      const maxPop = this.sim.config.eco.maxPopulation;

      const header =
        step === 0
          ? t('popTooltipInit', { alive: totalAlive })
          : t('popTooltipGen', { macro, alive: totalAlive, cap: maxPop });

      const items = this.sim.activeStrategyIds
        .map((sid) => {
          const strat = strategyRegistry.get(sid);
          const count = this.sim.strategySeries[sid].aliveCount[step] ?? 0;
          const share = totalAlive > 0 ? (count / totalAlive) * 100 : 0;
          return { strat, count, share };
        })
        .sort((a, b) => b.count - a.count);

      const rowsHtml = items
        .map(
          (item) => `
          <div class="chart-tt-row" style="opacity:${item.count === 0 ? 0.55 : 1};">
            <span class="chart-tt-dot" style="background:${item.strat.color}"></span>
            <span class="chart-tt-name">${I18n ? I18n.getStrategyName(item.strat) : item.strat.name}</span>
            <span class="chart-tt-val">${
              item.count === 0
                ? t('popTooltipExtinct')
                : t('popTooltipCount', { count: item.count, pct: item.share.toFixed(0) })
            }</span>
          </div>`
        )
        .join('');

      this.tooltipEl.innerHTML = `<div class="chart-tt-title">${header}</div>${rowsHtml}`;
      this.tooltipEl.classList.remove('hidden');

      const ttW = this.tooltipEl.offsetWidth || 220;
      const ttH = this.tooltipEl.offsetHeight || 110;
      let left = mx + 14;
      if (left + ttW > this.width - 8) {
        left = mx - ttW - 14;
      }
      let top = Math.max(4, Math.min(this.height - ttH - 4, my - ttH / 2));
      this.tooltipEl.style.left = left + 'px';
      this.tooltipEl.style.top = top + 'px';
    }

    render() {
      const ctx = this.ctx;
      if (!this.sim || !this.sim.isEco || !this.width || !this.height) return;

      ctx.clearRect(0, 0, this.width, this.height);
      const plot = this._getPlotRect();
      const totalSteps = this.sim.config.totalSteps;
      const subRounds = this.sim.config.subRounds;
      const macroRounds = this.sim.config.macroRounds;
      const yMax = this._computeYMax();
      const maxPop = this.sim.config.eco.maxPopulation;

      const xFor = (step) => plot.x + (totalSteps > 0 ? (step / totalSteps) * plot.w : 0);
      const yFor = (val) => plot.y + plot.h - (Math.max(0, val) / yMax) * plot.h;

      // Y grid lines
      const yTicks = 4;
      ctx.save();
      ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      for (let i = 0; i <= yTicks; i++) {
        const val = (yMax / yTicks) * i;
        const y = yFor(val);
        ctx.strokeStyle = i === 0 ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plot.x, y);
        ctx.lineTo(plot.x + plot.w, y);
        ctx.stroke();
        ctx.fillText(String(Math.round(val)), plot.x - 8, y);
      }

      // Carrying capacity dashed line (MaxPop)
      const I18n = global.PDSim && global.PDSim.I18n;
      const t = I18n ? I18n.t : (k) => k;
      if (maxPop <= yMax) {
        const cy = yFor(maxPop);
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(plot.x, cy);
        ctx.lineTo(plot.x + plot.w, cy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillStyle = 'rgba(56, 189, 248, 0.88)';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(t('popCapLine', { cap: maxPop }), plot.x + plot.w - 4, cy - 3);
        ctx.restore();
      }

      // X-axis generation labels
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const maxXLabels = Math.min(10, macroRounds);
      const labelStepM = Math.max(1, Math.ceil(macroRounds / maxXLabels));
      ctx.fillText(t('chartAxisStart'), xFor(0), plot.y + plot.h + 7);
      for (let m = labelStepM; m <= macroRounds; m += labelStepM) {
        ctx.fillText(t('chartAxisGen', { n: m }), xFor(m * subRounds), plot.y + plot.h + 7);
      }
      if (macroRounds % labelStepM !== 0 && macroRounds > 1) {
        ctx.fillText(t('chartAxisGen', { n: macroRounds }), xFor(totalSteps), plot.y + plot.h + 7);
      }
      ctx.restore();

      // Sample points at every macro-round boundary (since births/deaths happen at macro-round end)
      const sampleSteps = [0];
      for (let m = 1; m <= macroRounds; m++) {
        sampleSteps.push(Math.min(totalSteps, m * subRounds));
      }

      const visibleIds = this.sim.activeStrategyIds.filter(
        (sid) => !this.hiddenStrategies.has(sid)
      );

      if (this.chartStyle === 'stacked') {
        const cumulative = new Array(sampleSteps.length).fill(0);
        for (const sid of visibleIds) {
          const strat = strategyRegistry.get(sid);
          const arr = this.sim.strategySeries[sid].aliveCount;
          const prevCum = cumulative.slice();
          for (let i = 0; i < sampleSteps.length; i++) {
            cumulative[i] += arr[sampleSteps[i]] || 0;
          }

          ctx.save();
          ctx.beginPath();
          for (let i = 0; i < sampleSteps.length; i++) {
            const x = xFor(sampleSteps[i]);
            const y = yFor(cumulative[i]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          for (let i = sampleSteps.length - 1; i >= 0; i--) {
            const x = xFor(sampleSteps[i]);
            const y = yFor(prevCum[i]);
            ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fillStyle = hexToRgba(strat.color, 0.52);
          ctx.fill();

          // Crisp top border of each layer
          ctx.beginPath();
          for (let i = 0; i < sampleSteps.length; i++) {
            const x = xFor(sampleSteps[i]);
            const y = yFor(cumulative[i]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = hexToRgba(strat.color, 0.92);
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }
      } else {
        // Total population subtle dashed reference line
        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let i = 0; i < sampleSteps.length; i++) {
          const x = xFor(sampleSteps[i]);
          const y = yFor(this.sim.totalPopulationSeries[sampleSteps[i]] || 0);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();

        // Individual species count lines + extinction markers
        for (const sid of visibleIds) {
          const strat = strategyRegistry.get(sid);
          const arr = this.sim.strategySeries[sid].aliveCount;
          const lbItem = this.sim.strategyLeaderboard.find((s) => s.strategyId === sid);

          ctx.save();
          ctx.strokeStyle = strat.color;
          ctx.lineWidth = 2.6;
          ctx.lineJoin = 'round';
          ctx.beginPath();
          for (let i = 0; i < sampleSteps.length; i++) {
            const x = xFor(sampleSteps[i]);
            const y = yFor(arr[sampleSteps[i]] || 0);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          // Extinction X marker on the X-axis where species hits 0
          if (lbItem && lbItem.extinctMacroRound !== null) {
            const exStep = Math.min(totalSteps, lbItem.extinctMacroRound * subRounds);
            const exX = xFor(exStep);
            const exY = yFor(0);
            ctx.strokeStyle = strat.color;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(exX - 4.5, exY - 4.5);
            ctx.lineTo(exX + 4.5, exY + 4.5);
            ctx.moveTo(exX + 4.5, exY - 4.5);
            ctx.lineTo(exX - 4.5, exY + 4.5);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // Hover crosshair
      if (this.hoverStep !== null) {
        const hx = xFor(this.hoverStep);
        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.4)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx, plot.y);
        ctx.lineTo(hx, plot.y + plot.h);
        ctx.stroke();
        ctx.restore();

        if (this.chartStyle === 'line') {
          for (const sid of visibleIds) {
            const strat = strategyRegistry.get(sid);
            const val = this.sim.strategySeries[sid].aliveCount[this.hoverStep] ?? 0;
            ctx.save();
            ctx.beginPath();
            ctx.arc(hx, yFor(val), 4.2, 0, Math.PI * 2);
            ctx.fillStyle = strat.color;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#0f172a';
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }
  }

  global.PDSim = global.PDSim || {};
  global.PDSim.ScoreCurveChart = ScoreCurveChart;
  global.PDSim.PopulationChart = PopulationChart;
})(window);
