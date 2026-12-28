/**
 * Expressive Character Avatar System for Prisoner's Dilemma Lab
 *
 * - Built-in 5 classic personas each have bespoke Evolution-of-Trust-inspired character art.
 * - Custom personas (compiled via Gemini JSON blueprint) deterministically derive their
 *   headgear, eyes, and expression from their blueprint traits (cross-round memory, energy
 *   awareness, periodic modulo rules, opener/defaultAction) + name hash.
 * - Zero backend/DB changes required; identical across every browser and replay.
 * - Exposes both inline SVG HTML (for DOM lists/cards) and lightweight Canvas drawing
 *   (for Live Battle Arena nodes).
 */
(function (global) {
  'use strict';

  function hashString(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function inspectCondition(cond, flags) {
    if (!cond || typeof cond !== 'object') return;
    if (Array.isArray(cond.all)) {
      cond.all.forEach((c) => inspectCondition(c, flags));
      return;
    }
    if (Array.isArray(cond.any)) {
      cond.any.forEach((c) => inspectCondition(c, flags));
      return;
    }
    if (cond.not) {
      inspectCondition(cond.not, flags);
      return;
    }
    const field = cond.field || '';
    if (
      field === 'hasMetOpponentBefore' ||
      field === 'oppPastMatches' ||
      field === 'oppPastDefects' ||
      field === 'oppPastCoops' ||
      field === 'oppTotalDefects' ||
      field === 'oppTotalDefectRate' ||
      field === 'oppEverDefectedMe' ||
      field === 'oppLastMatchLastMove'
    ) {
      flags.hasMemory = true;
    }
    if (field === 'myEnergy' || field === 'isEco') {
      flags.hasEnergy = true;
    }
    if (cond.op === 'mod_eq') {
      flags.hasMod = true;
    }
  }

  function extractTraits(strategy) {
    if (!strategy) {
      return { kind: 'custom', opener: 'C', hasMemory: false, hasEnergy: false, hasMod: false, hasRandom: false, seed: 1 };
    }
    const id = strategy.id || '';
    if (
      id === 'always_cooperate' ||
      id === 'always_defect' ||
      id === 'tit_for_tat' ||
      id === 'grim_trigger' ||
      id === 'random'
    ) {
      return { kind: id, seed: hashString(id) };
    }

    const bp = strategy.blueprint || null;
    const flags = {
      kind: 'custom',
      opener: 'C',
      hasMemory: false,
      hasEnergy: false,
      hasMod: false,
      hasRandom: false,
      seed: hashString(`${strategy.name || ''}|${strategy.tag || ''}|${id}`),
    };

    if (bp && typeof bp === 'object') {
      const defType = bp.defaultAction && bp.defaultAction.type;
      if (defType === 'D') flags.opener = 'D';
      else if (defType === 'RANDOM') {
        flags.opener = 'RANDOM';
        flags.hasRandom = true;
      } else if (defType === 'COPY_OPP_LAST' || defType === 'OPPOSITE_OPP_LAST') {
        flags.opener = 'COPY';
      } else {
        flags.opener = 'C';
      }

      if (Array.isArray(bp.rules)) {
        for (const r of bp.rules) {
          inspectCondition(r && r.when, flags);
          const at = r && r.action && r.action.type;
          if (at === 'RANDOM') flags.hasRandom = true;
        }
      }
    }
    return flags;
  }

  function buildInnerSvg(traits, color) {
    const c = color || '#38e2b5';
    const faceFill = '#090b0e';
    const head = `<path d="M13 38 C13 28.5, 35 28.5, 35 38" fill="${c}26" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>
      <circle cx="24" cy="23.2" r="9.4" fill="${faceFill}" stroke="${c}" stroke-width="2"/>`;

    if (traits.kind === 'always_cooperate') {
      return `
        <ellipse cx="24" cy="9.5" rx="7.6" ry="2.3" fill="none" stroke="${c}" stroke-width="1.8"/>
        ${head}
        <path d="M19.2 22.6 Q20.8 20.6 22.4 22.6 M25.6 22.6 Q27.2 20.6 28.8 22.6" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M21 26.3 Q24 28.9 27 26.3" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/>
      `;
    }

    if (traits.kind === 'always_defect') {
      return `
        <path d="M14 15.2 L24 6.6 L34 15.2 Z" fill="${c}30" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>
        ${head}
        <path d="M18.5 20.4 L22.5 22.2 M29.5 20.4 L25.5 22.2" stroke="${c}" stroke-width="1.9" stroke-linecap="round"/>
        <circle cx="20.6" cy="23.4" r="1.25" fill="${c}"/>
        <circle cx="27.4" cy="23.4" r="1.25" fill="${c}"/>
        <path d="M21 27.3 Q25.2 27.3 27.5 25.5" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/>
      `;
    }

    if (traits.kind === 'tit_for_tat') {
      return `
        <path d="M15 16.2 Q24 9.2 33 16.2" fill="${c}30" stroke="${c}" stroke-width="1.8"/>
        <path d="M13.5 16.2 L35.5 16.2" stroke="${c}" stroke-width="2" stroke-linecap="round"/>
        ${head}
        <circle cx="20.5" cy="22.7" r="1.6" fill="${c}"/>
        <circle cx="27.5" cy="22.7" r="1.6" fill="${c}"/>
        <path d="M21 27 L27 27" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>
      `;
    }

    if (traits.kind === 'grim_trigger') {
      return `
        <path d="M24 6 L21.4 12.4 L25.2 12.4 L22.8 16.6" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
        ${head}
        <rect x="17.8" y="20.9" width="12.4" height="3.2" rx="1.4" fill="${c}30" stroke="${c}" stroke-width="1.4"/>
        <path d="M20.5 27.9 Q24 25.9 27.5 27.9" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/>
      `;
    }

    if (traits.kind === 'random') {
      return `
        <path d="M24 13.8 L24 8.6" stroke="${c}" stroke-width="1.8"/>
        <circle cx="24" cy="7.5" r="2.2" fill="${c}"/>
        ${head}
        <circle cx="20.2" cy="22.2" r="2.2" fill="none" stroke="${c}" stroke-width="1.6"/>
        <circle cx="27.6" cy="22.8" r="1.35" fill="${c}"/>
        <path d="M20 27 Q22 25.4 24 27 T28 27" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>
      `;
    }

    // Procedural custom persona character based on blueprint traits + hash
    const h = traits.seed || 1;
    let hat = '';
    if (traits.hasEnergy) {
      hat = `<path d="M17 15.2 L15 8.5 L20.5 13.2 M31 15.2 L33 8.5 L27.5 13.2" fill="${c}30" stroke="${c}" stroke-width="1.7" stroke-linejoin="round"/>`;
    } else if (traits.hasMemory) {
      hat = `<path d="M15.5 14.8 Q24 10.2 32.5 14.8" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/>
        <circle cx="24" cy="10.4" r="2.3" fill="${faceFill}" stroke="${c}" stroke-width="1.6"/>`;
    } else if (traits.hasMod) {
      hat = `<path d="M15 15.2 Q24 7.6 34 13.8 L31 16.6 Z" fill="${c}32" stroke="${c}" stroke-width="1.6"/>`;
    } else if (traits.opener === 'RANDOM' || traits.hasRandom) {
      hat = `<path d="M20 14.2 L17 8.5 M28 14.2 L31 8.5" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>
        <circle cx="17" cy="8" r="1.6" fill="${c}"/><circle cx="31" cy="8" r="1.6" fill="${c}"/>`;
    } else if (traits.opener === 'C') {
      hat = `<path d="M24 13.8 Q24 8.2 29.2 8.7 Q27.6 12.8 24 13.8 Z" fill="${c}40" stroke="${c}" stroke-width="1.5"/>`;
    } else {
      hat = `<path d="M16 15.2 L18 9.2 L24 12.6 L30 9.2 L32 15.2 Z" fill="${c}2e" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/>`;
    }

    let eyes = '';
    if (traits.opener === 'D' || traits.hasEnergy) {
      eyes = `<path d="M18.6 21 L22.4 22.5 M29.4 21 L25.6 22.5" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/>
        <circle cx="20.6" cy="23.6" r="1.2" fill="${c}"/><circle cx="27.4" cy="23.6" r="1.2" fill="${c}"/>`;
    } else if (traits.opener === 'RANDOM' || traits.hasRandom) {
      eyes = `<circle cx="20.3" cy="22.4" r="2.1" fill="none" stroke="${c}" stroke-width="1.5"/>
        <circle cx="27.5" cy="22.6" r="1.5" fill="${c}"/>`;
    } else if (traits.hasMemory) {
      eyes = `<circle cx="20.4" cy="22.6" r="1.4" fill="${c}"/>
        <circle cx="27.4" cy="22.6" r="2.7" fill="none" stroke="${c}" stroke-width="1.5"/>
        <circle cx="27.4" cy="22.6" r="0.95" fill="${c}"/>`;
    } else {
      eyes = `<circle cx="20.4" cy="22.6" r="1.5" fill="${c}"/><circle cx="27.6" cy="22.6" r="1.5" fill="${c}"/>`;
    }

    const mouths = [
      `<path d="M21 27 Q24 29 27 27" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`,
      `<path d="M21 27.3 L27 26.3" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`,
      `<path d="M20.8 26.8 Q24 25.5 27.2 27.3" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`,
    ];
    const mouth =
      traits.opener === 'C' && !traits.hasEnergy
        ? mouths[0]
        : mouths[(h + (traits.hasMod ? 1 : 0)) % mouths.length];

    return `${hat}${head}${eyes}${mouth}`;
  }

  /**
   * Returns a compact HTML string rendering the persona's avatar badge.
   */
  function renderAvatarHtml(strategy, options) {
    const opts = options || {};
    const size = opts.size || 34;
    const neutral = Boolean(opts.neutral);
    const color = opts.color || (neutral ? '#8fa1b3' : (strategy && strategy.color) || '#38e2b5');
    const traits = extractTraits(strategy);
    const inner = buildInnerSvg(traits, color);
    const svgSize = Math.max(16, size - 4);
    const extraClass = opts.className ? ` ${opts.className}` : '';
    return `<span class="persona-avatar${extraClass}" style="width:${size}px;height:${size}px;background:${color}18;border-color:${color}66;" aria-hidden="true"><svg viewBox="0 0 48 48" width="${svgSize}" height="${svgSize}">${inner}</svg></span>`;
  }

  /**
   * Draws a lightweight character face directly inside a Live Arena Canvas node.
   */
  function drawCanvasAvatar(ctx, strategy, x, y, r, color) {
    const c = color || (strategy && strategy.color) || '#38e2b5';
    const traits = extractTraits(strategy);

    ctx.save();
    ctx.strokeStyle = c;
    ctx.fillStyle = c;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.2, r * 0.14);

    // Subtle top headgear marker
    if (traits.kind === 'always_cooperate') {
      ctx.beginPath();
      ctx.ellipse(x, y - r * 0.56, r * 0.42, r * 0.14, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (traits.kind === 'always_defect') {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.42, y - r * 0.34);
      ctx.lineTo(x, y - r * 0.72);
      ctx.lineTo(x + r * 0.42, y - r * 0.34);
      ctx.stroke();
    } else if (traits.kind === 'tit_for_tat') {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.48, y - r * 0.38);
      ctx.lineTo(x + r * 0.48, y - r * 0.38);
      ctx.stroke();
    } else if (traits.kind === 'grim_trigger') {
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.74);
      ctx.lineTo(x - r * 0.14, y - r * 0.46);
      ctx.lineTo(x + r * 0.1, y - r * 0.46);
      ctx.lineTo(x - r * 0.04, y - r * 0.24);
      ctx.stroke();
    } else if (traits.kind === 'random') {
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.38);
      ctx.lineTo(x, y - r * 0.68);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y - r * 0.72, Math.max(1.2, r * 0.13), 0, Math.PI * 2);
      ctx.fill();
    } else if (traits.hasEnergy) {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.38, y - r * 0.34);
      ctx.lineTo(x - r * 0.46, y - r * 0.66);
      ctx.lineTo(x - r * 0.14, y - r * 0.44);
      ctx.moveTo(x + r * 0.38, y - r * 0.34);
      ctx.lineTo(x + r * 0.46, y - r * 0.66);
      ctx.lineTo(x + r * 0.14, y - r * 0.44);
      ctx.stroke();
    } else if (traits.hasMemory) {
      ctx.beginPath();
      ctx.arc(x, y - r * 0.56, Math.max(1.4, r * 0.14), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Eyes
    const eyeY = y - r * 0.04;
    const eyeDx = r * 0.27;
    if (traits.kind === 'always_cooperate') {
      ctx.beginPath();
      ctx.arc(x - eyeDx, eyeY + r * 0.04, r * 0.14, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + eyeDx, eyeY + r * 0.04, r * 0.14, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (traits.kind === 'always_defect' || traits.opener === 'D' || traits.hasEnergy) {
      ctx.beginPath();
      ctx.moveTo(x - eyeDx - r * 0.14, eyeY - r * 0.16);
      ctx.lineTo(x - eyeDx + r * 0.14, eyeY - r * 0.04);
      ctx.moveTo(x + eyeDx + r * 0.14, eyeY - r * 0.16);
      ctx.lineTo(x + eyeDx - r * 0.14, eyeY - r * 0.04);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - eyeDx, eyeY + r * 0.06, Math.max(1.1, r * 0.1), 0, Math.PI * 2);
      ctx.arc(x + eyeDx, eyeY + r * 0.06, Math.max(1.1, r * 0.1), 0, Math.PI * 2);
      ctx.fill();
    } else if (traits.kind === 'grim_trigger') {
      ctx.beginPath();
      ctx.rect(x - r * 0.44, eyeY - r * 0.1, r * 0.88, r * 0.22);
      ctx.stroke();
    } else if (traits.kind === 'random' || traits.hasRandom) {
      ctx.beginPath();
      ctx.arc(x - eyeDx, eyeY, r * 0.15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + eyeDx, eyeY, Math.max(1.2, r * 0.11), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(x - eyeDx, eyeY, Math.max(1.2, r * 0.11), 0, Math.PI * 2);
      ctx.arc(x + eyeDx, eyeY, Math.max(1.2, r * 0.11), 0, Math.PI * 2);
      ctx.fill();
    }

    // Mouth
    const mouthY = y + r * 0.34;
    ctx.beginPath();
    if (traits.kind === 'always_cooperate' || (traits.kind === 'custom' && traits.opener === 'C' && !traits.hasEnergy)) {
      ctx.arc(x, mouthY - r * 0.08, r * 0.22, 0.15 * Math.PI, 0.85 * Math.PI);
    } else if (traits.kind === 'grim_trigger') {
      ctx.arc(x, mouthY + r * 0.16, r * 0.22, 1.15 * Math.PI, 1.85 * Math.PI);
    } else {
      ctx.moveTo(x - r * 0.22, mouthY);
      ctx.lineTo(x + r * 0.22, mouthY - (traits.kind === 'always_defect' ? r * 0.08 : 0));
    }
    ctx.stroke();
    ctx.restore();
  }

  global.PDSim = global.PDSim || {};
  global.PDSim.Avatars = {
    extractTraits,
    renderAvatarHtml,
    drawCanvasAvatar,
  };
})(window);
