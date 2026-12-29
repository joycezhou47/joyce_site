/**
 * High-DPI Canvas Battle Arena Renderer
 * Visualizes prisoners in a glowing ring, pairing arcs, live C/D energy pulses,
 * and score halos with smooth requestAnimationFrame playback.
 */
(function (global) {
  'use strict';

  const { MOVE } = global.PDSim;

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  class BattleArena {
    constructor(canvas, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks || {};

      this.sim = null;
      this.frameIndex = 0; // 0 .. frames.length - 1
      this.isPlaying = false;
      this.speed = 1; // 1x, 3x, 10x, 30x
      this.stepProgress = 0; // 0..1 animation progress inside current step
      this.rafId = null;
      this.lastTimestamp = 0;
      this.nodePositions = new Map();
      this.visiblePrisoners = [];
      this.lastLayoutStep = -1;
      this.hoveredPrisonerId = null;

      this._onResize = this._resize.bind(this);
      this._onMouseMove = this._handleMouseMove.bind(this);
      this._onMouseLeave = () => {
        this.hoveredPrisonerId = null;
      };

      window.addEventListener('resize', this._onResize);
      canvas.addEventListener('mousemove', this._onMouseMove);
      canvas.addEventListener('mouseleave', this._onMouseLeave);
    }

    destroy() {
      this.pause();
      window.removeEventListener('resize', this._onResize);
      this.canvas.removeEventListener('mousemove', this._onMouseMove);
      this.canvas.removeEventListener('mouseleave', this._onMouseLeave);
    }

    load(sim) {
      this.pause();
      this.sim = sim;
      this.frameIndex = 0;
      this.stepProgress = 0.65;
      this.lastLayoutStep = -1;
      this._resize();
      this._emitFrame();
      this.render();
    }

    play() {
      if (!this.sim || this.sim.frames.length === 0) return;
      if (this.frameIndex >= this.sim.frames.length - 1 && this.stepProgress >= 0.99) {
        this.frameIndex = 0;
        this.stepProgress = 0;
      }
      if (this.isPlaying) return;
      this.isPlaying = true;
      this.lastTimestamp = performance.now();
      this._emitState();
      this._loop(this.lastTimestamp);
    }

    pause() {
      this.isPlaying = false;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this._emitState();
      if (this.sim) {
        this.render();
      }
    }

    togglePlay() {
      if (this.isPlaying) this.pause();
      else this.play();
    }

    setSpeed(speed) {
      this.speed = speed;
      this._emitState();
    }

    seek(index) {
      if (!this.sim) return;
      const clamped = Math.max(0, Math.min(this.sim.frames.length - 1, index));
      this.frameIndex = clamped;
      this.stepProgress = 0.72;
      this._emitFrame();
      this.render();
    }

    stepBy(delta) {
      this.pause();
      this.seek(this.frameIndex + delta);
    }

    _emitFrame() {
      if (this.callbacks.onFrame && this.sim) {
        this.callbacks.onFrame(this.frameIndex, this.sim.frames[this.frameIndex]);
      }
    }

    _emitState() {
      if (this.callbacks.onStateChange) {
        this.callbacks.onStateChange({
          isPlaying: this.isPlaying,
          speed: this.speed,
          frameIndex: this.frameIndex,
        });
      }
    }

    _resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(320, Math.floor(rect.width));
      const height = Math.max(360, Math.floor(rect.height));
      this.width = width;
      this.height = height;
      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._computeLayout();
      if (this.sim) this.render();
    }

    _computeLayout() {
      this.nodePositions.clear();
      this.visiblePrisoners = [];
      this.lastLayoutStep = -1;
      if (!this.sim) return;
      const cx = this.width / 2;
      const cy = this.height / 2;
      const radius = Math.min(this.width, this.height) * 0.405;
      this.center = { x: cx, y: cy, radius };

      if (this.sim.isEco) {
        const frame = this.sim.frames[this.frameIndex];
        if (frame) {
          this._computeEcoFrameLayout(frame);
        }
        return;
      }

      const prisoners = this.sim.prisoners;
      const count = prisoners.length;
      this.visiblePrisoners = prisoners;

      // Arrange prisoners evenly around the ring starting from top (-PI/2)
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI / 2 + (i / count) * Math.PI * 2;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        this.nodePositions.set(prisoners[i].id, {
          x,
          y,
          angle,
          prisoner: prisoners[i],
        });
      }
    }

    _computeEcoFrameLayout(frame) {
      if (!this.sim || !this.center || !frame) return;
      const stepIdx = frame.step;
      if (this.lastLayoutStep === stepIdx && this.nodePositions.size > 0) return;

      this.lastLayoutStep = stepIdx;
      this.nodePositions.clear();

      const stratOrder = new Map();
      this.sim.activeStrategyIds.forEach((sid, idx) => stratOrder.set(sid, idx));

      // Include alive prisoners + prisoners who just died at this exact step
      const active = this.sim.prisoners
        .filter((p) => {
          if (p.bornStep > stepIdx) return false;
          if (p.diedStep !== null && p.diedStep < stepIdx) return false;
          return true;
        })
        .sort(
          (a, b) =>
            (stratOrder.get(a.strategyId) ?? 99) - (stratOrder.get(b.strategyId) ?? 99) ||
            a.id - b.id
        );

      this.visiblePrisoners = active;
      const count = active.length;
      if (count === 0) return;

      const { x: cx, y: cy, radius } = this.center;
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI / 2 + (i / count) * Math.PI * 2;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        this.nodePositions.set(active[i].id, {
          x,
          y,
          angle,
          prisoner: active[i],
        });
      }
    }

    _handleMouseMove(e) {
      if (!this.sim) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      let nearest = null;
      let bestDist = 26;
      for (const [id, pos] of this.nodePositions.entries()) {
        const d = Math.hypot(mx - pos.x, my - pos.y);
        if (d < bestDist) {
          bestDist = d;
          nearest = id;
        }
      }
      if (nearest !== this.hoveredPrisonerId) {
        this.hoveredPrisonerId = nearest;
        if (!this.isPlaying) this.render();
      }
    }

    _loop(now) {
      if (!this.isPlaying || !this.sim) return;
      const dt = Math.min(0.1, (now - this.lastTimestamp) / 1000);
      this.lastTimestamp = now;

      // Base step duration: 0.72s at 1x speed
      const stepsPerSecond = (1 / 0.72) * this.speed;
      this.stepProgress += dt * stepsPerSecond;

      let advanced = false;
      while (this.stepProgress >= 1) {
        if (this.frameIndex < this.sim.frames.length - 1) {
          this.frameIndex += 1;
          this.stepProgress -= 1;
          advanced = true;
        } else {
          this.stepProgress = 1;
          this.isPlaying = false;
          this._emitFrame();
          this._emitState();
          this.render();
          if (this.callbacks.onComplete) {
            this.callbacks.onComplete();
          }
          return;
        }
      }

      if (advanced) {
        this._emitFrame();
      }
      this.render();
      this.rafId = requestAnimationFrame((ts) => this._loop(ts));
    }

    render() {
      const ctx = this.ctx;
      const { width, height, sim, center } = this;
      if (!sim || !center) return;

      const frame = sim.frames[this.frameIndex];
      if (!frame) return;
      const t = this.stepProgress;
      const isEco = Boolean(sim.isEco);

      if (isEco) {
        this._computeEcoFrameLayout(frame);
      }

      const visiblePrisoners = isEco ? this.visiblePrisoners : sim.prisoners;
      const n = visiblePrisoners.length;

      ctx.clearRect(0, 0, width, height);

      // Subtle radial background glow
      const bgGrad = ctx.createRadialGradient(
        center.x,
        center.y,
        10,
        center.x,
        center.y,
        center.radius * 1.35
      );
      if (isEco && frame.totalAlive === 0) {
        bgGrad.addColorStop(0, 'rgba(255, 92, 108, 0.22)');
        bgGrad.addColorStop(0.65, 'rgba(9, 11, 14, 0.14)');
        bgGrad.addColorStop(1, 'rgba(9, 11, 14, 0)');
      } else {
        bgGrad.addColorStop(0, 'rgba(56, 226, 181, 0.10)');
        bgGrad.addColorStop(0.65, 'rgba(9, 11, 14, 0.08)');
        bgGrad.addColorStop(1, 'rgba(9, 11, 14, 0)');
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Decorative arena guide rings
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(center.x, center.y, center.radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = 'rgba(56, 226, 181, 0.13)';
      ctx.beginPath();
      ctx.arc(center.x, center.y, center.radius * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Determine max score at current step for proportional halos (classic mode)
      const stepIdx = frame.step;
      let maxScoreNow = 1;
      if (!isEco) {
        for (const p of visiblePrisoners) {
          const s = p.scoreSeries[stepIdx] || 0;
          if (s > maxScoreNow) maxScoreNow = s;
        }
      }

      // Draw pairing arcs & move animations
      const lineAlphaBase = n > 44 ? 0.36 : n > 24 ? 0.56 : 0.78;
      const showFloatScores = n <= 32 && this.speed <= 5;

      for (const duel of frame.duels) {
        const posA = this.nodePositions.get(duel.aId);
        const posB = this.nodePositions.get(duel.bId);
        if (!posA || !posB) continue;

        const isHighlighted =
          this.hoveredPrisonerId === null ||
          this.hoveredPrisonerId === duel.aId ||
          this.hoveredPrisonerId === duel.bId;
        const alphaMult = isHighlighted ? 1 : 0.18;

        // Quadratic curve pulled slightly toward center
        const midX = (posA.x + posB.x) * 0.5;
        const midY = (posA.y + posB.y) * 0.5;
        const ctrlX = midX * 0.62 + center.x * 0.38;
        const ctrlY = midY * 0.62 + center.y * 0.38;

        const isCC = duel.moveA === MOVE.COOPERATE && duel.moveB === MOVE.COOPERATE;
        const isDD = duel.moveA === MOVE.DEFECT && duel.moveB === MOVE.DEFECT;
        const isBetrayal = !isCC && !isDD;

        ctx.save();
        if (isCC) {
          ctx.strokeStyle = `rgba(16, 185, 129, ${lineAlphaBase * alphaMult})`;
          ctx.lineWidth = isHighlighted && this.hoveredPrisonerId ? 2.6 : 1.7;
        } else if (isDD) {
          ctx.strokeStyle = `rgba(245, 158, 11, ${lineAlphaBase * 0.72 * alphaMult})`;
          ctx.lineWidth = isHighlighted && this.hoveredPrisonerId ? 2.4 : 1.4;
          ctx.setLineDash([5, 5]);
        } else {
          ctx.strokeStyle = `rgba(244, 63, 94, ${Math.min(0.92, lineAlphaBase * 1.15) * alphaMult})`;
          ctx.lineWidth = isHighlighted && this.hoveredPrisonerId ? 2.8 : 2.0;
        }

        ctx.beginPath();
        ctx.moveTo(posA.x, posA.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, posB.x, posB.y);
        ctx.stroke();
        ctx.restore();

        // Animated pulse traveling along bezier curve
        const quadPoint = (u, p0, pc, p1) => {
          const inv = 1 - u;
          return {
            x: inv * inv * p0.x + 2 * inv * u * pc.x + u * u * p1.x,
            y: inv * inv * p0.y + 2 * inv * u * pc.y + u * u * p1.y,
          };
        };

        const pulsePhase = Math.min(1, t * 1.25);
        if (isCC) {
          const u1 = pulsePhase * 0.5;
          const u2 = 1 - pulsePhase * 0.5;
          const pt1 = quadPoint(u1, posA, { x: ctrlX, y: ctrlY }, posB);
          const pt2 = quadPoint(u2, posA, { x: ctrlX, y: ctrlY }, posB);
          this._drawGlowDot(pt1.x, pt1.y, 3.6, `rgba(52, 211, 153, ${0.95 * alphaMult})`);
          this._drawGlowDot(pt2.x, pt2.y, 3.6, `rgba(52, 211, 153, ${0.95 * alphaMult})`);
        } else if (isDD) {
          const midPt = quadPoint(0.5, posA, { x: ctrlX, y: ctrlY }, posB);
          const sparkRadius = 2.5 + Math.sin(pulsePhase * Math.PI) * 3.5;
          this._drawGlowDot(midPt.x, midPt.y, sparkRadius, `rgba(251, 191, 36, ${0.85 * alphaMult})`);
        } else if (isBetrayal) {
          const fromPos = duel.moveA === MOVE.DEFECT ? posA : posB;
          const toPos = duel.moveA === MOVE.DEFECT ? posB : posA;
          const boltPt = quadPoint(pulsePhase, fromPos, { x: ctrlX, y: ctrlY }, toPos);
          this._drawGlowDot(boltPt.x, boltPt.y, 4.4, `rgba(251, 113, 133, ${0.98 * alphaMult})`);

          if (pulsePhase > 0.65 && isHighlighted) {
            const impactT = (pulsePhase - 0.65) / 0.35;
            ctx.save();
            ctx.strokeStyle = `rgba(244, 63, 94, ${(1 - impactT) * 0.85})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(toPos.x, toPos.y, 12 + impactT * 16, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Optional floating delta badges near midpoints for smaller pools
        if (showFloatScores && isHighlighted && pulsePhase > 0.25) {
          const pAOff = quadPoint(0.22, posA, { x: ctrlX, y: ctrlY }, posB);
          const pBOff = quadPoint(0.78, posA, { x: ctrlX, y: ctrlY }, posB);
          const floatAlpha = Math.sin(Math.min(1, (pulsePhase - 0.25) / 0.75) * Math.PI);
          if (isEco && typeof duel.deltaA === 'number') {
            const fmtDelta = (d) => (d > 0 ? '+' : '') + (Number.isInteger(d) ? d : d.toFixed(1));
            const colDelta = (d) => (d > 0 ? '#34d399' : d < 0 ? '#fb7185' : '#94a3b8');
            this._drawMiniPoints(pAOff.x, pAOff.y, fmtDelta(duel.deltaA), colDelta(duel.deltaA), floatAlpha);
            this._drawMiniPoints(pBOff.x, pBOff.y, fmtDelta(duel.deltaB), colDelta(duel.deltaB), floatAlpha);
          } else {
            this._drawMiniPoints(pAOff.x, pAOff.y, '+' + duel.ptsA, duel.ptsA === 5 ? '#fb7185' : duel.ptsA === 3 ? '#34d399' : '#94a3b8', floatAlpha);
            this._drawMiniPoints(pBOff.x, pBOff.y, '+' + duel.ptsB, duel.ptsB === 5 ? '#fb7185' : duel.ptsB === 3 ? '#34d399' : '#94a3b8', floatAlpha);
          }
        }
      }

      // Draw birth tethers in eco mode
      if (isEco && frame.events && frame.events.births.length > 0 && t > 0.4) {
        const birthT = Math.min(1, (t - 0.4) / 0.6);
        for (const b of frame.events.births) {
          const pPos = this.nodePositions.get(b.parentId);
          const cPos = this.nodePositions.get(b.id);
          if (!pPos || !cPos) continue;
          ctx.save();
          ctx.strokeStyle = hexToRgba(b.color, (1 - birthT * 0.45) * 0.75);
          ctx.lineWidth = 1.6;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(pPos.x, pPos.y);
          ctx.lineTo(cPos.x, cPos.y);
          ctx.stroke();
          ctx.restore();
        }
      }

      // Draw prisoner nodes on top of arcs
      const nodeRadius = n <= 16 ? 15 : n <= 32 ? 12 : n <= 54 ? 9 : n <= 84 ? 7 : 5.5;
      const reproThreshold = isEco ? sim.config.eco.reproThreshold : 100;

      for (const p of visiblePrisoners) {
        const pos = this.nodePositions.get(p.id);
        if (!pos) continue;
        const isHovered = this.hoveredPrisonerId === p.id;
        const isBye = frame.byeId === p.id;

        if (isEco) {
          const curEnergy = p.energySeries[stepIdx] ?? 0;
          const energyRatio = Math.max(0, Math.min(1, curEnergy / reproThreshold));
          const justDied = p.diedStep === stepIdx;
          const justBorn = p.bornStep === stepIdx && stepIdx > 0;

          let nodeAlpha = 1;
          let radiusScale = 1;
          if (justDied && t > 0.5) {
            const deathT = (t - 0.5) / 0.5;
            nodeAlpha = Math.max(0.18, 1 - deathT * 0.82);
            // Expanding crimson shatter ring
            ctx.save();
            ctx.strokeStyle = `rgba(244, 63, 94, ${(1 - deathT) * 0.9})`;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, nodeRadius + 2 + deathT * 18, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else if (justBorn) {
            const birthT = Math.min(1, Math.max(0, (t - 0.35) / 0.65));
            nodeAlpha = Math.max(0.2, birthT);
            radiusScale = 0.65 + 0.35 * birthT;
            ctx.save();
            ctx.strokeStyle = hexToRgba(p.color, (1 - birthT) * 0.9);
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, nodeRadius + 3 + birthT * 16, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          const r = (isHovered ? nodeRadius + 2.5 : nodeRadius) * radiusScale;

          ctx.save();
          ctx.globalAlpha = nodeAlpha;

          // Subtle status aura (danger low energy or ready to split)
          if (!justDied && curEnergy <= 18) {
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, r + 4.5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
            ctx.fill();
          } else if (!justDied && energyRatio >= 0.85) {
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, r + 4.5, 0, Math.PI * 2);
            ctx.fillStyle = hexToRgba(p.color, 0.24);
            ctx.fill();
          }

          // Node dark body + muted track ring
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
          ctx.fillStyle = '#090b0e';
          ctx.fill();
          ctx.lineWidth = isHovered ? 3 : 2.2;
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
          ctx.stroke();

          // Circular energy gauge arc
          if (energyRatio > 0.01 && !justDied) {
            const arcColor = curEnergy <= 18 ? '#ff5c6c' : energyRatio >= 0.88 ? '#38e2b5' : p.color;
            ctx.beginPath();
            ctx.arc(
              pos.x,
              pos.y,
              r,
              -Math.PI / 2,
              -Math.PI / 2 + energyRatio * Math.PI * 2
            );
            ctx.lineWidth = isHovered ? 3.2 : 2.5;
            ctx.strokeStyle = arcColor;
            ctx.stroke();
          }

          const stratObj = global.PDSim && global.PDSim.strategyRegistry
            ? global.PDSim.strategyRegistry.get(p.strategyId)
            : null;
          const canDrawAvatar = !justDied && r >= 10.5 && global.PDSim && global.PDSim.Avatars;

          if (justDied) {
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, Math.max(2.2, r * 0.56), 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 92, 108, 0.42)';
            ctx.fill();
            ctx.strokeStyle = '#fda4af';
            ctx.lineWidth = 1.8;
            const cr = Math.max(3, r * 0.42);
            ctx.beginPath();
            ctx.moveTo(pos.x - cr, pos.y - cr);
            ctx.lineTo(pos.x + cr, pos.y + cr);
            ctx.moveTo(pos.x + cr, pos.y - cr);
            ctx.lineTo(pos.x - cr, pos.y + cr);
            ctx.stroke();
          } else if (canDrawAvatar) {
            global.PDSim.Avatars.drawCanvasAvatar(
              ctx,
              stratObj || { id: p.strategyId, color: p.color },
              pos.x,
              pos.y,
              r * 0.78,
              isBye ? hexToRgba(p.color, 0.55) : p.color
            );
            if (n <= 24) {
              ctx.fillStyle = 'rgba(197, 206, 216, 0.88)';
              ctx.font = '700 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              ctx.fillText(String(Math.round(curEnergy)), pos.x, pos.y + r + 3.5);
            }
          } else {
            // Inner colored core for dense populations
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, Math.max(2.2, r * 0.56), 0, Math.PI * 2);
            ctx.fillStyle = hexToRgba(p.color, isBye ? 0.35 : 0.85);
            ctx.fill();
            if (n <= 32) {
              ctx.fillStyle = '#f8fafc';
              ctx.font = `700 ${n <= 18 ? 9.5 : 8.5}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(String(Math.round(curEnergy)), pos.x, pos.y + 0.5);
            }
          }

          if (isBye && !justDied) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
            ctx.setLineDash([3, 3]);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, r + 5, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        } else {
          const curScore = p.scoreSeries[stepIdx] || 0;
          const scoreRatio = maxScoreNow > 0 ? curScore / maxScoreNow : 0;

          // Outer score halo
          if (scoreRatio > 0.15) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, nodeRadius + 3 + scoreRatio * 6, 0, Math.PI * 2);
            ctx.fillStyle = hexToRgba(p.color, 0.08 + scoreRatio * 0.16);
            ctx.fill();
            ctx.restore();
          }

          // Node body
          const nr = isHovered ? nodeRadius + 2.5 : nodeRadius;
          ctx.save();
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, nr, 0, Math.PI * 2);
          ctx.fillStyle = '#090b0e';
          ctx.fill();
          ctx.lineWidth = isHovered ? 3 : 2.2;
          ctx.strokeStyle = p.color;
          ctx.stroke();

          const stratObj = global.PDSim && global.PDSim.strategyRegistry
            ? global.PDSim.strategyRegistry.get(p.strategyId)
            : null;
          if (nr >= 10.5 && global.PDSim && global.PDSim.Avatars) {
            global.PDSim.Avatars.drawCanvasAvatar(
              ctx,
              stratObj || { id: p.strategyId, color: p.color },
              pos.x,
              pos.y,
              nr * 0.78,
              isBye ? hexToRgba(p.color, 0.55) : p.color
            );
          } else {
            // Inner colored core
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, Math.max(2.5, nodeRadius * 0.56), 0, Math.PI * 2);
            ctx.fillStyle = hexToRgba(p.color, isBye ? 0.35 : 0.85);
            ctx.fill();

            if (n <= 32) {
              ctx.fillStyle = '#f8fafc';
              ctx.font = `600 ${n <= 18 ? 10 : 9}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(String(p.strategyIndex), pos.x, pos.y + 0.5);
            }
          }

          if (isBye) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
            ctx.setLineDash([3, 3]);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, nodeRadius + 5, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // Extinction center badge on final extinction frame
      const I18n = global.PDSim && global.PDSim.I18n;
      const tr = I18n ? I18n.t : (k) => k;
      if (isEco && frame.totalAlive === 0) {
        ctx.save();
        const badgeW = 240;
        const badgeH = 54;
        const bx = center.x - badgeW / 2;
        const by = center.y - badgeH / 2;
        ctx.fillStyle = 'rgba(14, 17, 22, 0.95)';
        ctx.strokeStyle = 'rgba(255, 92, 108, 0.8)';
        ctx.lineWidth = 1.6;
        this._roundRect(ctx, bx, by, badgeW, badgeH, 12);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fda4af';
        ctx.font = '800 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(I18n ? tr('canvasExtinctTitle') : '☠ 全员灭绝', center.x, center.y - 8);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.fillText(
          I18n ? tr('canvasExtinctSub', { round: frame.macroRound }) : `第 ${frame.macroRound} 代 · 文明能量耗尽`,
          center.x,
          center.y + 12
        );
        ctx.restore();
      }

      // Hover tooltip inside canvas
      if (this.hoveredPrisonerId !== null) {
        const pos = this.nodePositions.get(this.hoveredPrisonerId);
        if (pos) {
          const p = pos.prisoner;
          const score = p.scoreSeries[stepIdx] ?? p.score;
          const pLabel = I18n ? I18n.getPrisonerLabel(p) : p.label;
          const pStrat = I18n ? I18n.getStrategyNameById(p.strategyId, p.strategyName) : p.strategyName;
          let label = I18n
            ? tr('canvasHoverScore', { label: pLabel, strat: pStrat, score })
            : `${p.label}（${p.strategyName}）· ${score} 分`;
          if (isEco) {
            const curE = p.energySeries[stepIdx] ?? 0;
            label =
              p.diedStep === stepIdx
                ? I18n
                  ? tr('canvasHoverDied', { label: pLabel, strat: pStrat })
                  : `${p.label}（${p.strategyName}）· 能量耗尽被斩杀`
                : I18n
                ? tr('canvasHoverEnergy', { label: pLabel, strat: pStrat, energy: curE.toFixed(1), max: reproThreshold, score })
                : `${p.label}（${p.strategyName}）· 能量 ${curE.toFixed(1)}/${reproThreshold} · ${score} 分`;
          }
          ctx.save();
          ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          const textW = ctx.measureText(label).width;
          const boxW = textW + 20;
          const boxH = 28;
          let bx = pos.x - boxW / 2;
          let by = pos.y - nodeRadius - boxH - 10;
          if (by < 8) by = pos.y + nodeRadius + 10;
          bx = Math.max(8, Math.min(width - boxW - 8, bx));

          ctx.fillStyle = 'rgba(14, 17, 22, 0.96)';
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 1.2;
          this._roundRect(ctx, bx, by, boxW, boxH, 7);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#f8fafc';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, bx + boxW / 2, by + boxH / 2 + 0.5);
          ctx.restore();
        }
      }
    }

    _drawGlowDot(x, y, radius, color) {
      const ctx = this.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, radius * 2.1, 0, Math.PI * 2);
      ctx.fillStyle = color.replace(/[\d.]+\)$/, '0.22)');
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    _drawMiniPoints(x, y, text, color, alpha) {
      if (alpha <= 0.05) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.restore();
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

  global.PDSim = global.PDSim || {};
  global.PDSim.BattleArena = BattleArena;
})(window);
