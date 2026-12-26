/**
 * Fortiche / Arcane-inspired hand-painted 2D FX engine (cel-shaded flat shapes,
 * crisp graphic silhouettes, ink accents, angular brushstroke sparks, graphic
 * smoke curls with crescent cutouts, and glowing-rim charred ash shards).
 * Contours snap at ~20fps ("animated on twos") while moving smoothly.
 * Runs requestAnimationFrame ONLY while active (0% idle CPU).
 */

function prefersReducedMotion() {
  try {
    return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    return false;
  }
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

// Deterministic pseudo-random in [0, 1) for "on twos" hand-drawn boil
function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function hexMix(c1, c2, t) {
  const r = Math.round(lerp(c1[0], c2[0], t));
  const g = Math.round(lerp(c1[1], c2[1], t));
  const b = Math.round(lerp(c1[2], c2[2], t));
  return `${r}, ${g}, ${b}`;
}

export class FireAshFX {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.particles = [];
    this.emitters = [];
    this._raf = null;
    this._lastTime = 0;
    this._width = 0;
    this._height = 0;
    this._dpr = 1;
    this._onResize = () => this._resize();
  }

  _ensureCanvas() {
    if (this.canvas && document.body.contains(this.canvas)) return true;
    if (typeof document === "undefined" || !document.body) return false;

    this.canvas = document.createElement("canvas");
    this.canvas.className = "ytms-fx-canvas";
    this.canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this._resize();
    window.addEventListener("resize", this._onResize);
    return Boolean(this.ctx);
  }

  _resize() {
    if (!this.canvas || !this.ctx) return;
    this._dpr = Math.min(window.devicePixelRatio || 1, 2);
    this._width = window.innerWidth;
    this._height = window.innerHeight;
    this.canvas.width = Math.max(1, Math.floor(this._width * this._dpr));
    this.canvas.height = Math.max(1, Math.floor(this._height * this._dpr));
    this.canvas.style.width = `${this._width}px`;
    this.canvas.style.height = `${this._height}px`;
    this.ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);
  }

  _startLoop() {
    if (this._raf !== null) return;
    this._lastTime = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) / 1000));
      this._lastTime = now;
      this._stepAndDraw(dt, now * 0.001);

      if (this.particles.length > 0 || this.emitters.length > 0) {
        this._raf = requestAnimationFrame(tick);
      } else {
        this._raf = null;
        if (this.ctx) {
          this.ctx.clearRect(0, 0, this._width, this._height);
        }
      }
    };
    this._raf = requestAnimationFrame(tick);
  }

  cancelElement(el) {
    if (!el) return;
    this.emitters = this.emitters.filter((em) => em.el !== el);
  }

  _startEmitter(kind, target, isReveal, { direction, startOffset = 0, endOffset = 0, duration = 0.56, intensity = 1, onComplete = null } = {}) {
    const isEl = Boolean(target && typeof target.getBoundingClientRect === "function");
    const el = isEl ? target : null;
    const rawRect = isEl ? el.getBoundingClientRect() : target;

    if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0 || prefersReducedMotion() || !this._ensureCanvas()) {
      if (el) el.style.clipPath = "";
      onComplete?.();
      return;
    }

    if (el) {
      this.cancelElement(el);
    }

    const rect = {
      left: rawRect.left,
      top: rawRect.top,
      right: rawRect.right,
      bottom: rawRect.bottom,
      width: rawRect.width,
      height: rawRect.height
    };
    const radius = el ? (parseFloat(getComputedStyle(el).borderRadius) || 0) : 10;
    const isRsi = Boolean(el?.closest?.('[data-theme="rsi"]'));
    const chamfer = isRsi ? 10 : 0;

    const em = {
      kind,
      el,
      isReveal,
      rect,
      radius,
      chamfer,
      direction,
      startOffset: Math.max(0, startOffset),
      endOffset: Math.max(0, endOffset),
      duration: Math.max(0.18, duration),
      elapsed: 0,
      intensity,
      seed: Math.random() * 1000,
      acc: 0,
      onComplete
    };

    // Apply initial clipPath synchronously so there is zero 1-frame unclipped flash
    this._computeAndApplyFront(em, 0);

    this.emitters.push(em);
    this._startLoop();
  }

  _getEasing(kind, u) {
    switch (kind) {
      case "classic-in": return 1 - Math.pow(1 - u, 3);
      case "classic-out": return Math.pow(u, 1.7);
      case "ignite": return 1 - Math.pow(1 - u, 2.35);
      case "ash": return Math.pow(u, 1.35);
      case "parchment-in": return 1 - Math.pow(1 - u, 2.1);
      case "parchment-out": return Math.pow(u, 1.25);
      case "rsi-in": return 1 - Math.pow(1 - u, 2.6);
      case "rsi-out": return Math.pow(u, 1.45);
      default: return u;
    }
  }

  /* ------------------------ Exact Shape Geometry Helpers ------------------ */

  _traceRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    ctx.beginPath();
    if (rad <= 0.1) {
      ctx.rect(x, y, w, h);
      return;
    }
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.arcTo(x + w, y, x + w, y + rad, rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    ctx.lineTo(x + rad, y + h);
    ctx.arcTo(x, y + h, x, y + h - rad, rad);
    ctx.lineTo(x, y + rad);
    ctx.arcTo(x, y, x + rad, y, rad);
    ctx.closePath();
  }

  _getCornerChordInset(distFromEdge, radius) {
    const r = Math.max(0, radius);
    if (r <= 0 || distFromEdge >= r) return 0;
    const d = Math.max(0, r - distFromEdge);
    return Math.max(0, r - Math.sqrt(Math.max(0, r * r - d * d)));
  }

  _getRevealedRect(em, pos) {
    const r = em.rect;
    if (em.direction === "lr" || em.direction === "rl") {
      return { x: r.left, y: r.top, w: Math.max(0, pos - r.left), h: r.height };
    }
    if ((em.direction === "tb" && em.isReveal) || (em.direction === "bt" && !em.isReveal)) {
      return { x: r.left, y: r.top, w: r.width, h: Math.max(0, pos - r.top) };
    }
    return { x: r.left, y: pos, w: r.width, h: Math.max(0, r.bottom - pos) };
  }

  _clipPolyHalfPlane(poly, keepFn, intersectFn) {
    if (!poly.length) return [];
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const aIn = keepFn(a);
      const bIn = keepFn(b);
      if (aIn && bIn) {
        out.push(b);
      } else if (aIn && !bIn) {
        out.push(intersectFn(a, b));
      } else if (!aIn && bIn) {
        out.push(intersectFn(a, b));
        out.push(b);
      }
    }
    return out;
  }

  _getChamferedClipPoints(w, h, cut, x0, y0, x1, y1) {
    const c = Math.max(0, Math.min(cut, w * 0.5, h * 0.5));
    let poly = [
      [c, 0],
      [w, 0],
      [w, h - c],
      [w - c, h],
      [0, h],
      [0, c]
    ];
    poly = this._clipPolyHalfPlane(poly, (p) => p[0] >= x0, (a, b) => {
      const t = (x0 - a[0]) / ((b[0] - a[0]) || 1e-6);
      return [x0, a[1] + t * (b[1] - a[1])];
    });
    poly = this._clipPolyHalfPlane(poly, (p) => p[0] <= x1, (a, b) => {
      const t = (x1 - a[0]) / ((b[0] - a[0]) || 1e-6);
      return [x1, a[1] + t * (b[1] - a[1])];
    });
    poly = this._clipPolyHalfPlane(poly, (p) => p[1] >= y0, (a, b) => {
      const t = (y0 - a[1]) / ((b[1] - a[1]) || 1e-6);
      return [a[0] + t * (b[0] - a[0]), y0];
    });
    poly = this._clipPolyHalfPlane(poly, (p) => p[1] <= y1, (a, b) => {
      const t = (y1 - a[1]) / ((b[1] - a[1]) || 1e-6);
      return [a[0] + t * (b[0] - a[0]), y1];
    });
    return poly;
  }

  _tracePoly(ctx, pts, offsetX = 0, offsetY = 0) {
    if (!pts.length) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] + offsetX, pts[0][1] + offsetY);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0] + offsetX, pts[i][1] + offsetY);
    }
    ctx.closePath();
  }

  _getSpanAlongEdge(em, pos) {
    const r = em.rect;
    const isHoriz = em.direction === "lr" || em.direction === "rl";
    if (em.chamfer > 0) {
      const cut = em.chamfer;
      if (isHoriz) {
        const lx = pos - r.left;
        const topInset = lx < cut ? cut - lx : 0;
        const botInset = lx > r.width - cut ? lx - (r.width - cut) : 0;
        return [r.top + topInset, r.bottom - botInset];
      }
      const ly = pos - r.top;
      const leftInset = ly < cut ? cut - ly : 0;
      const rightInset = ly > r.height - cut ? ly - (r.height - cut) : 0;
      return [r.left + leftInset, r.right - rightInset];
    }

    const rev = this._getRevealedRect(em, pos);
    const effRad = Math.min(em.radius, rev.w * 0.5, rev.h * 0.5);
    if (isHoriz) {
      const dist = Math.min(Math.max(0, pos - r.left), Math.max(0, r.right - pos));
      const inset = this._getCornerChordInset(dist, effRad);
      return [r.top + inset, r.bottom - inset];
    }
    const dist = Math.min(Math.max(0, pos - r.top), Math.max(0, r.bottom - pos));
    const inset = this._getCornerChordInset(dist, effRad);
    return [r.left + inset, r.right - inset];
  }

  _buildParchmentHolePoints(em, eased, stepFrame) {
    const r = em.rect;
    const w = r.width;
    const h = r.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const s = em.seed;
    const count = 48;

    // Guaranteed to swallow all 4 corners even at the deepest noise trough (min noise = 0.66)
    const rxMax = w * 1.14;
    const ryMax = h * 1.24;
    const scale = em.isReveal ? 0.06 + 0.94 * eased : 0.02 + 0.98 * eased;
    const rx = rxMax * scale;
    const ry = ryMax * scale;

    const pts = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const noise =
        1 +
        0.16 * Math.sin(3 * a + s * 0.13) +
        0.10 * Math.sin(7 * a + s * 0.29) +
        0.055 * Math.sin(13 * a + s * 0.47) +
        0.025 * Math.sin(21 * a + s * 0.71 + stepFrame * 0.35);
      pts.push([cx + Math.cos(a) * rx * noise, cy + Math.sin(a) * ry * noise]);
    }
    return pts;
  }

  /**
   * Single source of truth: computes the exact front coordinate in screen px
   * AND writes the matching el.style.clipPath in the exact same frame.
   */
  _computeAndApplyFront(em, eased, stepFrame = 0) {
    const r = em.rect;
    const rad = em.radius;
    const w = r.width;
    const h = r.height;

    // Center-outward organic burning vintage parchment hole / bloom
    if (em.kind === "parchment-in" || em.kind === "parchment-out") {
      const pts = this._buildParchmentHolePoints(em, eased, stepFrame);
      em.holePts = pts;

      if (em.el) {
        const sub =
          `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)} ` +
          pts.slice(1).map((p) => `L ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ") +
          " Z";
        if (em.kind === "parchment-out") {
          em.el.style.clipPath = `path(evenodd, "M 0 0 H ${w.toFixed(1)} V ${h.toFixed(1)} H 0 Z ${sub}")`;
        } else {
          em.el.style.clipPath = `path("${sub}")`;
        }
      }
      return 0;
    }

    let pos = r.left;
    let clipLeft = 0;
    let clipRight = 0;
    let clipTop = 0;
    let clipBottom = 0;

    if (em.direction === "lr") {
      const startOff = Math.min(em.startOffset, w * 0.5);
      const frontPx = startOff + (w - startOff) * eased;
      clipRight = Math.max(0, w - frontPx);
      pos = r.left + frontPx;
    } else if (em.direction === "rl") {
      const endOff = Math.min(em.endOffset, w * 0.5);
      const frontPx = w - (w - endOff) * eased;
      clipRight = Math.max(0, w - frontPx);
      pos = r.left + frontPx;
    } else if (em.direction === "tb") {
      if (em.isReveal) {
        const startOff = Math.min(em.startOffset, h * 0.3);
        const frontPx = startOff + (h - startOff) * eased;
        clipBottom = Math.max(0, h - frontPx);
        pos = r.top + frontPx;
      } else {
        const endOff = Math.min(em.endOffset, h * 0.3);
        const frontPx = (h - endOff) * eased;
        clipTop = Math.max(0, frontPx);
        pos = r.top + frontPx;
      }
    } else {
      // "bt"
      if (em.isReveal) {
        const startOff = Math.min(em.startOffset, h * 0.3);
        const frontPx = (h - startOff) * (1 - eased);
        clipTop = Math.max(0, frontPx);
        pos = r.top + frontPx;
      } else {
        const endOff = Math.min(em.endOffset, h * 0.3);
        const frontPx = h - (h - endOff) * eased;
        clipBottom = Math.max(0, h - frontPx);
        pos = r.top + frontPx;
      }
    }

    if (em.el) {
      if (em.chamfer > 0) {
        const pts = this._getChamferedClipPoints(w, h, em.chamfer, clipLeft, clipTop, w - clipRight, h - clipBottom);
        if (pts.length >= 3) {
          em.el.style.clipPath = `polygon(${pts.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(", ")})`;
        } else {
          em.el.style.clipPath = "inset(50%)";
        }
      } else {
        const effRad = Math.min(rad, (w - clipLeft - clipRight) * 0.5, (h - clipTop - clipBottom) * 0.5);
        em.el.style.clipPath = `inset(${clipTop.toFixed(1)}px ${clipRight.toFixed(1)}px ${clipBottom.toFixed(1)}px ${clipLeft.toFixed(1)}px round ${effRad.toFixed(1)}px)`;
      }
    }

    return pos;
  }

  /**
   * Classic modern glass slide/unfold reveal locked 1:1 with clip-path.
   */
  classicIn(target, opts = {}) {
    this._startEmitter("classic-in", target, true, { direction: "lr", startOffset: 36, duration: 0.34, intensity: 1, ...opts });
  }

  /**
   * Classic modern glass slide/fold collapse locked 1:1 with clip-path.
   */
  classicOut(target, opts = {}) {
    this._startEmitter("classic-out", target, false, { direction: "rl", endOffset: 36, duration: 0.28, intensity: 1, ...opts });
  }

  /**
   * Arcane progressive flame-crest ignition sweeping from the button/edge.
   */
  ignite(target, opts = {}) {
    this._startEmitter("ignite", target, true, { direction: "lr", startOffset: 36, duration: 0.6, intensity: 1, ...opts });
  }

  /**
   * Arcane fracture-and-ash dissolve sweeping back toward the button/edge.
   */
  ash(target, opts = {}) {
    this._startEmitter("ash", target, false, { direction: "rl", endOffset: 36, duration: 0.58, intensity: 1, ...opts });
  }

  /**
   * Burning/unrolling parchment reveal sweeping outward from the button/edge.
   */
  parchmentUnroll(target, opts = {}) {
    this._startEmitter("parchment-in", target, true, { direction: "lr", startOffset: 36, duration: 0.68, intensity: 1, ...opts });
  }

  /**
   * Burning, scorching & curling parchment dissolve sweeping back toward the button/edge.
   */
  parchmentBurn(target, opts = {}) {
    this._startEmitter("parchment-out", target, false, { direction: "rl", endOffset: 36, duration: 0.72, intensity: 1, ...opts });
  }

  /**
   * Star Citizen RSI-style holographic cyan scan-beam boot reveal.
   */
  rsiBoot(target, opts = {}) {
    this._startEmitter("rsi-in", target, true, { direction: "lr", startOffset: 36, duration: 0.54, intensity: 1, ...opts });
  }

  /**
   * Star Citizen RSI-style holographic de-rez collapse sweep.
   */
  rsiShutdown(target, opts = {}) {
    this._startEmitter("rsi-out", target, false, { direction: "rl", endOffset: 36, duration: 0.48, intensity: 1, ...opts });
  }

  _drawClassicSheen(ctx, em, pos, u, isReveal) {
    const rev = this._getRevealedRect(em, pos);
    if (rev.w < 2 || rev.h < 2) return;

    const effRad = Math.min(em.radius, rev.w * 0.5, rev.h * 0.5);
    const isHoriz = em.direction === "lr" || em.direction === "rl";
    const fade = isReveal
      ? 1 - Math.pow(Math.max(0, (u - 0.68) / 0.32), 1.4)
      : 1 - Math.pow(Math.max(0, (u - 0.72) / 0.28), 1.4);
    if (fade <= 0.02) return;

    ctx.save();
    ctx.globalAlpha = fade;

    // Clip strictly to the exact rounded silhouette of the revealed capsule/drawer
    ctx.save();
    this._traceRoundedRect(ctx, rev.x, rev.y, rev.w, rev.h, effRad);
    ctx.clip();

    if (isHoriz) {
      const bandW = Math.min(28, Math.max(12, effRad + 14));
      const g = ctx.createLinearGradient(pos, 0, pos - bandW, 0);
      g.addColorStop(0, "rgba(255, 248, 248, 0.55)");
      g.addColorStop(0.32, "rgba(239, 68, 68, 0.38)");
      g.addColorStop(1, "rgba(239, 68, 68, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(pos - bandW, rev.y, bandW + 2, rev.h);
    } else {
      const atBottom = (em.direction === "tb" && em.isReveal) || (em.direction === "bt" && !em.isReveal);
      const sign = atBottom ? -1 : 1;
      const bandH = Math.min(22, Math.max(12, effRad + 10));
      const g = ctx.createLinearGradient(0, pos, 0, pos + sign * bandH);
      g.addColorStop(0, "rgba(255, 248, 248, 0.5)");
      g.addColorStop(0.32, "rgba(239, 68, 68, 0.34)");
      g.addColorStop(1, "rgba(239, 68, 68, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(rev.x, Math.min(pos, pos + sign * bandH), rev.w, bandH + 2);
    }
    ctx.restore();

    // Stroke the bright rim highlight precisely along the curved leading cap!
    ctx.strokeStyle = "rgba(255, 242, 242, 0.88)";
    ctx.lineWidth = 1.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (isHoriz) {
      const rx = rev.x + rev.w - 0.8;
      const ry0 = rev.y + 0.8;
      const ry1 = rev.y + rev.h - 0.8;
      const cr = Math.max(0.5, effRad - 0.8);
      if (cr > 0.6) {
        ctx.moveTo(rx - cr, ry0);
        ctx.arcTo(rx, ry0, rx, ry0 + cr, cr);
        ctx.lineTo(rx, ry1 - cr);
        ctx.arcTo(rx, ry1, rx - cr, ry1, cr);
      } else {
        ctx.moveTo(rx, ry0);
        ctx.lineTo(rx, ry1);
      }
    } else {
      const atBottom = (em.direction === "tb" && em.isReveal) || (em.direction === "bt" && !em.isReveal);
      const lx0 = rev.x + 0.8;
      const lx1 = rev.x + rev.w - 0.8;
      const cr = Math.max(0.5, effRad - 0.8);
      if (atBottom) {
        const by = rev.y + rev.h - 0.8;
        ctx.moveTo(lx0, by - cr);
        ctx.arcTo(lx0, by, lx0 + cr, by, cr);
        ctx.lineTo(lx1 - cr, by);
        ctx.arcTo(lx1, by, lx1, by - cr, cr);
      } else {
        const ty = rev.y + 0.8;
        ctx.moveTo(lx0, ty + cr);
        ctx.arcTo(lx0, ty, lx0 + cr, ty, cr);
        ctx.lineTo(lx1 - cr, ty);
        ctx.arcTo(lx1, ty, lx1, ty + cr, cr);
      }
    }
    ctx.stroke();

    ctx.restore();
  }

  /* --------------------------- Emitter Stepping --------------------------- */

  _stepEmitters(ctx, dt, stepFrame) {
    const active = [];
    const completed = [];

    for (let i = 0; i < this.emitters.length; i++) {
      const em = this.emitters[i];
      em.elapsed += dt;
      const u = Math.min(1, Math.max(0, em.elapsed / em.duration));
      const eased = this._getEasing(em.kind, u);
      const pos = this._computeAndApplyFront(em, eased, stepFrame);

      if (em.kind === "classic-in") {
        this._drawClassicSheen(ctx, em, pos, u, true);
      } else if (em.kind === "classic-out") {
        this._drawClassicSheen(ctx, em, pos, u, false);
      } else if (em.kind === "ignite") {
        this._spawnIgniteTrail(em, pos, u, dt);
        this._drawArcaneFlameCrest(ctx, em, pos, u, stepFrame);
      } else if (em.kind === "ash") {
        this._spawnAshTrail(em, pos, u, dt);
        this._drawArcaneFractureEdge(ctx, em, pos, u, stepFrame);
      } else if (em.kind === "parchment-in") {
        this._spawnParchmentHoleTrail(em, u, dt, false);
        this._drawParchmentHole(ctx, em, u, stepFrame, false);
      } else if (em.kind === "parchment-out") {
        this._spawnParchmentHoleTrail(em, u, dt, true);
        this._drawParchmentHole(ctx, em, u, stepFrame, true);
      } else if (em.kind === "rsi-in") {
        this._spawnRsiBits(em, pos, u, dt, false);
        this._drawRsiScan(ctx, em, pos, u, stepFrame, false);
      } else if (em.kind === "rsi-out") {
        this._spawnRsiBits(em, pos, u, dt, true);
        this._drawRsiScan(ctx, em, pos, u, stepFrame, true);
      }

      if (u < 1) {
        active.push(em);
      } else {
        completed.push(em);
      }
    }

    this.emitters = active;

    for (const em of completed) {
      if (em.isReveal && em.el) {
        em.el.style.clipPath = "";
      }
      em.onComplete?.();
    }
  }

  /* ------------------------ Spawners (Arcane Style) ----------------------- */

  _spawnIgniteTrail(em, pos, u, dt) {
    const r = em.rect;
    const isHoriz = em.direction === "lr" || em.direction === "rl";
    const rate = dt * 60 * em.intensity;
    const strength = 1 - Math.pow(u, 3);
    em.acc += rate;

    // Detached cel-shaded flame licks curling off the crest
    const lickChance = Math.min(1, 0.85 * rate * (0.45 + 0.55 * strength));
    if (Math.random() < lickChance) {
      const x = isHoriz ? pos + rand(-8, 2) : rand(r.left + 8, r.right - 8);
      const y = isHoriz ? rand(r.top - 2, r.bottom + 2) : pos + rand(-6, 6);
      this.particles.push({
        kind: "lick",
        x,
        y,
        vx: isHoriz ? rand(-55, -8) : rand(-22, 22),
        vy: rand(-88, -28),
        size: rand(7, 15) * (0.7 + 0.35 * strength),
        angle: isHoriz ? rand(-0.6, 0.2) : rand(-0.35, 0.35),
        spin: rand(-2.5, 2.5),
        life: 0,
        maxLife: rand(0.18, 0.34),
        curve: rand(-0.7, 0.7),
        seed: Math.random() * 100
      });
    }

    // Angular brushstroke spark slashes
    const slashCount = Math.random() < rate * 0.9 ? (Math.random() < 0.45 ? 2 : 1) : 0;
    for (let i = 0; i < slashCount; i++) {
      const x = isHoriz ? pos + rand(-10, 4) : rand(r.left + 2, r.right - 2);
      const y = isHoriz ? rand(r.top - 4, r.bottom + 4) : pos + rand(-6, 6);
      const vx = isHoriz ? rand(-90, 20) : rand(-45, 45);
      const vy = rand(-115, -25);
      this.particles.push({
        kind: "slash",
        x,
        y,
        vx,
        vy,
        len: rand(7, 16),
        width: rand(1.8, 3.8),
        life: 0,
        maxLife: rand(0.16, 0.36),
        hot: Math.random() < 0.55,
        seed: Math.random() * 100
      });
    }

    // Tiny graphic smoke curls trailing behind the crest
    if (em.acc >= 3.2) {
      em.acc = 0;
      const x = isHoriz ? pos - rand(10, 22) : rand(r.left + 10, r.right - 10);
      const y = isHoriz ? rand(r.top + 2, r.bottom - 4) : pos + (em.direction === "tb" ? -8 : 8);
      this.particles.push({
        kind: "smoke",
        x,
        y,
        vx: isHoriz ? rand(-36, -8) : rand(-14, 14),
        vy: rand(-52, -20),
        size: rand(7, 13),
        angle: rand(0, Math.PI * 2),
        spin: rand(-1.4, 1.4),
        life: 0,
        maxLife: rand(0.32, 0.55),
        cutAngle: rand(0, Math.PI * 2),
        dark: true,
        seed: Math.random() * 100
      });
    }
  }

  _spawnAshTrail(em, pos, u, dt) {
    const r = em.rect;
    const isHoriz = em.direction === "rl" || em.direction === "lr";
    const rate = dt * 60 * em.intensity;
    em.acc += rate;

    // Cel-shaded Arcane smoke curls puffing right along the fracture line
    if (em.acc >= 1.65) {
      em.acc = 0;
      const x = isHoriz ? pos + rand(-6, 12) : rand(r.left + 8, r.right - 8);
      const y = isHoriz ? rand(r.top + 2, r.bottom - 2) : pos + rand(-6, 6);
      this.particles.push({
        kind: "smoke",
        x,
        y,
        vx: isHoriz ? rand(18, 52) : rand(-18, 32),
        vy: rand(-56, -18),
        size: rand(9, 19),
        angle: rand(0, Math.PI * 2),
        spin: rand(-1.6, 1.6),
        life: 0,
        maxLife: rand(0.45, 0.82),
        cutAngle: rand(0, Math.PI * 2),
        dark: Math.random() < 0.55,
        seed: Math.random() * 100
      });
    }

    // Angular burnt-paper ash shards with glowing ember rim
    const shardCount = Math.max(1, Math.round(rate * (isHoriz ? 1.55 : 2.2)));
    for (let i = 0; i < shardCount; i++) {
      const x = isHoriz ? pos + rand(-4, 10) : rand(r.left, r.right);
      const y = isHoriz ? rand(r.top, r.bottom) : pos + rand(-5, 5);
      const w = rand(4, 10);
      const h = rand(3, 7);
      this.particles.push({
        kind: "shard",
        x,
        y,
        vx: isHoriz ? rand(18, 68) : rand(-24, 52),
        vy: rand(-74, -18),
        angle: rand(0, Math.PI * 2),
        spin: rand(-5.2, 5.2),
        life: 0,
        maxLife: rand(0.5, 0.96),
        pts: this._makeShardPoly(w, h),
        shade: Math.round(rand(36, 98)),
        emberEdge: Math.floor(rand(0, 4)),
        seed: Math.random() * 100
      });
    }

    // Painterly cooling ember slashes
    if (Math.random() < Math.min(1, 0.85 * rate)) {
      const x = isHoriz ? pos + rand(-4, 8) : rand(r.left + 4, r.right - 4);
      const y = isHoriz ? rand(r.top + 2, r.bottom - 2) : pos + rand(-4, 4);
      this.particles.push({
        kind: "slash",
        x,
        y,
        vx: isHoriz ? rand(24, 86) : rand(-36, 56),
        vy: rand(-92, -22),
        len: rand(5, 13),
        width: rand(1.6, 3.2),
        life: 0,
        maxLife: rand(0.28, 0.62),
        hot: u < 0.78,
        cooling: true,
        seed: Math.random() * 100
      });
    }
  }

  _makeShardPoly(w, h) {
    const hw = w * 0.5;
    const hh = h * 0.5;
    const pts = [
      [-hw * rand(0.65, 1.15), -hh * rand(0.55, 1.1)],
      [hw * rand(0.6, 1.2), -hh * rand(0.5, 1.05)],
      [hw * rand(0.55, 1.15), hh * rand(0.5, 1.15)],
      [-hw * rand(0.5, 1.1), hh * rand(0.55, 1.15)]
    ];
    if (Math.random() < 0.5) {
      pts.splice(1, 0, [rand(-hw * 0.2, hw * 0.3), -hh * rand(0.95, 1.35)]);
    }
    return pts;
  }

  /* ------------------ Arcane Crest & Fracture Renderers ------------------- */

  _drawArcaneFlameCrest(ctx, em, pos, u, stepFrame) {
    const r = em.rect;
    const fade = 1 - Math.pow(Math.max(0, (u - 0.72) / 0.28), 1.5);
    if (fade <= 0.02) return;

    const isHoriz = em.direction === "lr" || em.direction === "rl";
    const s = em.seed;

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (isHoriz) {
      const [spanTop, spanBot] = this._getSpanAlongEdge(em, pos);
      const top = spanTop - 3;
      const bot = spanBot + 3;
      const segs = 7;

      // 3 crisp cel-shaded layers: dark ink silhouette -> vermilion -> gold-cream core
      const layers = [
        { reach: 24, back: 12, fill: "#9E1318", stroke: "#260A10", lw: 1.8 },
        { reach: 16, back: 8, fill: "#FF5E14", stroke: null, lw: 0 },
        { reach: 9, back: 3, fill: "#FFE484", stroke: null, lw: 0 }
      ];

      for (let li = 0; li < layers.length; li++) {
        const ly = layers[li];
        ctx.beginPath();
        // Leading slightly jagged edge
        ctx.moveTo(pos + 2, top + 2);
        for (let k = 1; k < segs; k++) {
          const y = lerp(top, bot, k / segs);
          const j = (hash(s + stepFrame * 13.7 + k * 7.3 + li * 31) - 0.4) * (5 - li * 1.1);
          ctx.lineTo(pos + j + 2, y);
        }
        ctx.lineTo(pos + 2, bot - 2);

        // Trailing sharp painterly flame tongues sweeping back to the left
        for (let k = segs - 1; k >= 1; k--) {
          const y = lerp(top, bot, k / segs);
          const spike = hash(s + stepFrame * 19.1 + k * 11.7 + li * 43);
          const reach = ly.reach * (0.45 + spike * 0.95);
          const yWave = (hash(s + stepFrame * 7.9 + k * 5.1) - 0.5) * 6;
          // Tip of tongue
          ctx.lineTo(pos - reach, y + yWave);
          // Notch back inward for crisp silhouette
          if (k > 1) {
            const yMid = lerp(top, bot, (k - 0.5) / segs);
            ctx.lineTo(pos - ly.back * (0.3 + spike * 0.5), yMid);
          }
        }
        ctx.closePath();
        ctx.fillStyle = ly.fill;
        ctx.fill();
        if (ly.stroke) {
          ctx.strokeStyle = ly.stroke;
          ctx.lineWidth = ly.lw;
          ctx.stroke();
        }
      }

      // Razor-sharp white-gold spark seam along the very front edge
      ctx.beginPath();
      ctx.moveTo(pos + 1, spanTop + 1);
      for (let k = 1; k < segs; k++) {
        const y = lerp(spanTop + 1, spanBot - 1, k / segs);
        const j = (hash(s + stepFrame * 23.3 + k * 9.1) - 0.5) * 3.5;
        ctx.lineTo(pos + j + 1, y);
      }
      ctx.lineTo(pos + 1, spanBot - 1);
      ctx.strokeStyle = "#FFFBE6";
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      // Horizontal flame crest sweeping top-to-bottom ("tb") or bottom-to-top ("bt")
      const [spanLeft, spanRight] = this._getSpanAlongEdge(em, pos);
      const dirSign = em.direction === "tb" ? -1 : 1;
      const segs = 12;
      const layers = [
        { reach: 20, back: 9, fill: "#9E1318", stroke: "#260A10", lw: 1.6 },
        { reach: 13, back: 6, fill: "#FF5E14", stroke: null, lw: 0 },
        { reach: 7, back: 2.5, fill: "#FFE484", stroke: null, lw: 0 }
      ];

      for (let li = 0; li < layers.length; li++) {
        const ly = layers[li];
        ctx.beginPath();
        ctx.moveTo(spanLeft + 1, pos);
        for (let k = 1; k < segs; k++) {
          const x = lerp(spanLeft, spanRight, k / segs);
          const j = (hash(s + stepFrame * 13.7 + k * 7.3 + li * 31) - 0.5) * (4.5 - li);
          ctx.lineTo(x, pos + j);
        }
        ctx.lineTo(spanRight - 1, pos);

        for (let k = segs - 1; k >= 1; k--) {
          const x = lerp(spanLeft, spanRight, k / segs);
          const spike = hash(s + stepFrame * 19.1 + k * 11.7 + li * 43);
          const reach = ly.reach * (0.4 + spike * 0.95);
          ctx.lineTo(x, pos + dirSign * reach);
          if (k > 1) {
            const xMid = lerp(spanLeft, spanRight, (k - 0.5) / segs);
            ctx.lineTo(xMid, pos + dirSign * ly.back * (0.3 + spike * 0.5));
          }
        }
        ctx.closePath();
        ctx.fillStyle = ly.fill;
        ctx.fill();
        if (ly.stroke) {
          ctx.strokeStyle = ly.stroke;
          ctx.lineWidth = ly.lw;
          ctx.stroke();
        }
      }

      ctx.beginPath();
      ctx.moveTo(spanLeft + 2, pos);
      for (let k = 1; k < segs; k++) {
        const x = lerp(spanLeft + 2, spanRight - 2, k / segs);
        const j = (hash(s + stepFrame * 23.3 + k * 9.1) - 0.5) * 3;
        ctx.lineTo(x, pos + j);
      }
      ctx.lineTo(spanRight - 2, pos);
      ctx.strokeStyle = "#FFFBE6";
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawArcaneFractureEdge(ctx, em, pos, u, stepFrame) {
    const r = em.rect;
    const fade = 1 - Math.pow(Math.max(0, (u - 0.8) / 0.2), 1.4);
    if (fade <= 0.02) return;

    const isHoriz = em.direction === "rl" || em.direction === "lr";
    const s = em.seed;
    const segs = isHoriz ? 7 : 12;

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Build jagged charred fracture path clamped to the element's corner geometry
    const [span0, span1] = this._getSpanAlongEdge(em, pos);
    const buildPath = (offsetX, offsetY) => {
      ctx.beginPath();
      if (isHoriz) {
        ctx.moveTo(pos + offsetX, span0 + 1);
        for (let k = 1; k < segs; k++) {
          const y = lerp(span0, span1, k / segs);
          const j = (hash(s + stepFrame * 11.3 + k * 13.7) - 0.5) * 8;
          ctx.lineTo(pos + j + offsetX, y + offsetY);
        }
        ctx.lineTo(pos + offsetX, span1 - 1);
      } else {
        ctx.moveTo(span0 + 1, pos + offsetY);
        for (let k = 1; k < segs; k++) {
          const x = lerp(span0, span1, k / segs);
          const j = (hash(s + stepFrame * 11.3 + k * 13.7) - 0.5) * 8;
          ctx.lineTo(x + offsetX, pos + j + offsetY);
        }
        ctx.lineTo(span1 - 1, pos + offsetY);
      }
    };

    // 1. Thick charred ink border
    buildPath(0, 0);
    ctx.strokeStyle = "#1B1420";
    ctx.lineWidth = 7;
    ctx.stroke();

    // 2. Burning vermilion edge
    buildPath(0, 0);
    ctx.strokeStyle = "#F24816";
    ctx.lineWidth = 3.6;
    ctx.stroke();

    // 3. Hot gold paper-burn rim
    buildPath(0, 0);
    ctx.strokeStyle = "#FFD166";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.restore();
  }

  /* ------------------------- Parchment Burn Style ------------------------- */

  _spawnParchmentHoleTrail(em, u, dt, isBurn) {
    const pts = em.holePts;
    if (!pts || !pts.length) return;
    const r = em.rect;
    const rate = dt * 60 * em.intensity;
    em.acc += rate;

    // Collect vertices currently visible inside the scroll bounds
    const visible = [];
    for (let i = 0; i < pts.length; i++) {
      const x = r.left + pts[i][0];
      const y = r.top + pts[i][1];
      if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3) {
        visible.push([x, y, pts[i][0] - r.width * 0.5, pts[i][1] - r.height * 0.5]);
      }
    }
    if (!visible.length) return;

    const pick = () => visible[Math.floor(Math.random() * visible.length)];

    // Curling burnt-parchment strips peeling outward from the burning hole rim
    const curlCount = Math.random() < Math.min(1, (isBurn ? 1.1 : 0.72) * rate) ? 1 : 0;
    for (let i = 0; i < curlCount; i++) {
      const p = pick();
      const mag = Math.hypot(p[2], p[3]) || 1;
      const nx = p[2] / mag;
      const ny = p[3] / mag;
      this.particles.push({
        kind: "curl",
        x: p[0],
        y: p[1],
        vx: nx * rand(12, 34) + rand(-14, 14),
        vy: ny * rand(8, 22) - rand(22, 54),
        len: rand(6, 14),
        thick: rand(2.2, 4.2),
        angle: rand(0, Math.PI * 2),
        spin: rand(-5, 5),
        life: 0,
        maxLife: rand(0.42, 0.85),
        bend: rand(0.65, 1.35) * (Math.random() < 0.5 ? 1 : -1),
        tone: Math.random() < 0.45 ? "sepia" : "char",
        seed: Math.random() * 100
      });
    }

    // Thin warm taupe-grey smoke wisps drifting up from the burning contour
    if (em.acc >= (isBurn ? 1.85 : 2.8)) {
      em.acc = 0;
      const p = pick();
      this.particles.push({
        kind: "wisp",
        x: p[0],
        y: p[1],
        vx: rand(-12, 24),
        vy: rand(-56, -24),
        len: rand(14, 28),
        amp: rand(3, 7),
        phase: rand(0, Math.PI * 2),
        life: 0,
        maxLife: rand(0.45, 0.85),
        seed: Math.random() * 100
      });
    }

    // Glowing paper-ember flecks & charred ash shards
    if (Math.random() < Math.min(1, (isBurn ? 0.95 : 0.6) * rate)) {
      const p = pick();
      const mag = Math.hypot(p[2], p[3]) || 1;
      this.particles.push({
        kind: "shard",
        x: p[0],
        y: p[1],
        vx: (p[2] / mag) * rand(14, 42) + rand(-12, 12),
        vy: -rand(16, 48),
        angle: rand(0, Math.PI * 2),
        spin: rand(-3.8, 3.8),
        life: 0,
        maxLife: rand(0.32, 0.64),
        pts: this._makeShardPoly(rand(3, 6), rand(2, 4.5)),
        shade: Math.round(rand(48, 88)),
        emberEdge: Math.floor(rand(0, 4)),
        seed: Math.random() * 100
      });
    }

    // Hot ember sparks
    if (Math.random() < Math.min(1, 0.65 * rate * (1 - u * 0.25))) {
      const p = pick();
      const mag = Math.hypot(p[2], p[3]) || 1;
      this.particles.push({
        kind: "slash",
        x: p[0],
        y: p[1],
        vx: (p[2] / mag) * rand(20, 62),
        vy: (p[3] / mag) * rand(8, 28) - rand(28, 72),
        len: rand(4, 9),
        width: rand(1.4, 2.5),
        life: 0,
        maxLife: rand(0.2, 0.42),
        hot: true,
        cooling: true,
        seed: Math.random() * 100
      });
    }
  }

  _drawParchmentHole(ctx, em, u, stepFrame, isBurn) {
    const pts = em.holePts;
    if (!pts || pts.length < 3) return;
    const r = em.rect;
    const s = em.seed;
    const fadeStart = isBurn ? 0.84 : 0.78;
    const fade = 1 - Math.pow(Math.max(0, (u - fadeStart) / (1 - fadeStart)), 1.35);
    if (fade <= 0.02) return;

    const traceHole = () => {
      ctx.beginPath();
      ctx.moveTo(r.left + pts[0][0], r.top + pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(r.left + pts[i][0], r.top + pts[i][1]);
      }
      ctx.closePath();
    };

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Clip everything strictly inside the scroll's exact rounded rectangle so when
    // the center hole breaches the top/bottom edges it splits cleanly left & right!
    this._traceRoundedRect(ctx, r.left, r.top, r.width, r.height, Math.min(em.radius, r.width * 0.5, r.height * 0.5));
    ctx.clip();

    // 1. Toasted sepia-brown scorch bleed strictly on the surviving parchment side
    ctx.save();
    if (isBurn) {
      ctx.beginPath();
      ctx.rect(r.left - 1, r.top - 1, r.width + 2, r.height + 2);
      ctx.moveTo(r.left + pts[0][0], r.top + pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(r.left + pts[i][0], r.top + pts[i][1]);
      }
      ctx.closePath();
      ctx.clip("evenodd");
    } else {
      traceHole();
      ctx.clip();
    }

    traceHole();
    ctx.strokeStyle = "rgba(138, 72, 22, 0.45)";
    ctx.lineWidth = 28;
    ctx.stroke();

    traceHole();
    ctx.strokeStyle = "rgba(68, 30, 8, 0.78)";
    ctx.lineWidth = 14;
    ctx.stroke();
    ctx.restore();

    // 2. Blackened carbonized crinkled paper crust
    traceHole();
    ctx.strokeStyle = "#140C07";
    ctx.lineWidth = 7.5;
    ctx.stroke();

    // 3. Sizzling crimson-orange paper fire band
    traceHole();
    ctx.strokeStyle = "#C22B08";
    ctx.lineWidth = 4.6;
    ctx.stroke();

    traceHole();
    ctx.strokeStyle = "#FF6A14";
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // 4. Flickering golden-white flame hotspots & mini licking tongues along the hole
    for (let i = 0; i < pts.length; i += 2) {
      const px = r.left + pts[i][0];
      const py = r.top + pts[i][1];
      if (px < r.left - 4 || px > r.right + 4 || py < r.top - 4 || py > r.bottom + 4) continue;

      const flick = hash(s + stepFrame * 17.3 + i * 11.7);
      if (flick > 0.34) {
        const hotRad = flick > 0.78 ? 3.2 : 2.1;
        ctx.fillStyle = flick > 0.76 ? "#FFF6D1" : "#FFD166";
        ctx.beginPath();
        ctx.arc(px, py, hotRad, 0, Math.PI * 2);
        ctx.fill();
      }
      if (flick > 0.68) {
        // Tiny upward flame lick kissing the burning edge
        const fh = 5 + flick * 9;
        ctx.fillStyle = flick > 0.85 ? "rgba(255, 224, 125, 0.9)" : "rgba(255, 110, 22, 0.85)";
        ctx.beginPath();
        ctx.moveTo(px - 2.6, py + 1);
        ctx.quadraticCurveTo(px - 1.5, py - fh * 0.5, px + (flick - 0.8) * 6, py - fh);
        ctx.quadraticCurveTo(px + 2.2, py - fh * 0.45, px + 2.6, py + 1);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.restore();
  }

  /* --------------------- RSI Hologram (Star Citizen) ---------------------- */

  _spawnRsiBits(em, pos, u, dt, isShutdown) {
    const r = em.rect;
    const isHoriz = em.direction === "lr" || em.direction === "rl";
    const rate = dt * 60 * em.intensity;
    em.acc += rate;

    const count = Math.max(0, Math.round(rate * (isShutdown ? 1.5 : 1.0) * (1 - u * 0.35)));
    for (let i = 0; i < count; i++) {
      const x = isHoriz ? pos + rand(-6, 6) : rand(r.left + 2, r.right - 2);
      const y = isHoriz ? rand(r.top + 2, r.bottom - 2) : pos + rand(-5, 5);
      const dirSign = em.direction === "rl" ? -1 : em.direction === "lr" ? 1 : 0;
      const isSquare = Math.random() < 0.3;
      const isAmber = Math.random() < 0.12;
      this.particles.push({
        kind: "holobit",
        x,
        y,
        vx: isHoriz ? (isShutdown ? -dirSign * rand(18, 64) : -dirSign * rand(8, 38)) : rand(-14, 14),
        vy: isHoriz ? rand(-8, 8) : (em.direction === "tb" ? rand(-24, 6) : rand(-6, 24)),
        w: isSquare ? rand(3.5, 6) : rand(6, 18),
        h: isSquare ? rand(3.5, 6) : rand(1.3, 2.3),
        square: isSquare,
        amber: isAmber,
        life: 0,
        maxLife: rand(0.14, 0.34),
        seed: Math.random() * 100
      });
    }
  }

  _drawRsiScan(ctx, em, pos, u, stepFrame, isShutdown) {
    const r = em.rect;
    const isHoriz = em.direction === "lr" || em.direction === "rl";
    const fade = 1 - Math.pow(Math.max(0, (u - 0.78) / 0.22), 1.3);
    if (fade <= 0.02) return;

    const s = em.seed;
    ctx.save();
    ctx.globalAlpha = fade;

    // 1. Holographic wireframe grid overlay clipped to exact chamfered RSI silhouette
    const rev = this._getRevealedRect(em, pos);
    const chamferPts = em.chamfer > 0
      ? this._getChamferedClipPoints(
          r.width, r.height, em.chamfer,
          rev.x - r.left, rev.y - r.top,
          rev.x + rev.w - r.left, rev.y + rev.h - r.top
        )
      : null;

    ctx.save();
    if (chamferPts && chamferPts.length >= 3) {
      this._tracePoly(ctx, chamferPts, r.left, r.top);
    } else {
      this._traceRoundedRect(ctx, rev.x, rev.y, rev.w, rev.h, Math.min(em.radius, rev.w * 0.5, rev.h * 0.5));
    }
    ctx.clip();

    const gridAlpha = (isShutdown ? 0.34 : 0.24) * (1 - u * 0.45);
    ctx.strokeStyle = `rgba(56, 189, 248, ${gridAlpha})`;
    ctx.lineWidth = 1;
    const step = 14;
    ctx.beginPath();
    for (let x = r.left + 8; x < r.right; x += step) {
      ctx.moveTo(x, r.top);
      ctx.lineTo(x, r.bottom);
    }
    for (let y = r.top + 6; y < r.bottom; y += step) {
      ctx.moveTo(r.left, y);
      ctx.lineTo(r.right, y);
    }
    ctx.stroke();

    // Fine horizontal CRT holographic scanlines
    ctx.fillStyle = `rgba(125, 211, 252, ${gridAlpha * 0.35})`;
    for (let y = r.top; y < r.bottom; y += 4) {
      ctx.fillRect(r.left, y, r.width, 1);
    }

    // Laser beam glow strictly inside the chamfered silhouette
    if (isHoriz) {
      const beamSign = em.direction === "lr" ? -1 : 1;
      const g = ctx.createLinearGradient(pos, 0, pos + beamSign * 22, 0);
      g.addColorStop(0, "rgba(56, 189, 248, 0.72)");
      g.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(Math.min(pos, pos + beamSign * 22), r.top, 22, r.height);
    } else {
      const beamSign = em.direction === "tb" ? -1 : 1;
      const g = ctx.createLinearGradient(0, pos, 0, pos + beamSign * 20);
      g.addColorStop(0, "rgba(56, 189, 248, 0.65)");
      g.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(r.left, Math.min(pos, pos + beamSign * 20), r.width, 20);
    }
    ctx.restore();

    // 2. Micro-glitch horizontal displacement bars near the scan seam
    const glitchCount = isShutdown ? 4 : 3;
    for (let g = 0; g < glitchCount; g++) {
      const flick = hash(s + stepFrame * 19.7 + g * 13.1);
      if (flick > 0.42) {
        if (isHoriz) {
          const gy = r.top + hash(s + stepFrame * 7.3 + g * 29.1) * (r.height - 4);
          const gw = 10 + hash(s + g * 41.3 + stepFrame) * 34;
          const gx = pos - gw * (0.4 + hash(s + g * 17.7) * 0.5);
          ctx.fillStyle = flick > 0.85 ? "rgba(245, 158, 11, 0.72)" : "rgba(56, 189, 248, 0.65)";
          ctx.fillRect(gx, gy, gw, 1.8);
        } else {
          const gx = r.left + hash(s + stepFrame * 7.3 + g * 29.1) * (r.width - 28);
          const gw = 16 + hash(s + g * 41.3 + stepFrame) * 52;
          const gy = pos + (hash(s + g * 17.7 + stepFrame) - 0.5) * 10;
          ctx.fillStyle = flick > 0.85 ? "rgba(245, 158, 11, 0.72)" : "rgba(56, 189, 248, 0.65)";
          ctx.fillRect(gx, gy, gw, 1.8);
        }
      }
    }

    // 3. Laser scanline edge trimmed precisely to the chamfered corners + amber pips
    const [span0, span1] = this._getSpanAlongEdge(em, pos);
    if (isHoriz) {
      ctx.strokeStyle = "#E6FAFF";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pos, span0);
      ctx.lineTo(pos, span1);
      ctx.stroke();

      ctx.fillStyle = "#F59E0B";
      ctx.fillRect(pos - 2, span0 - 2.5, 4, 2.5);
      ctx.fillRect(pos - 2, span1, 4, 2.5);
    } else {
      ctx.strokeStyle = "#E6FAFF";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(span0, pos);
      ctx.lineTo(span1, pos);
      ctx.stroke();

      ctx.fillStyle = "#F59E0B";
      ctx.fillRect(span0 - 2.5, pos - 2, 2.5, 4);
      ctx.fillRect(span1, pos - 2, 2.5, 4);
    }

    // 4. Locking RSI corner targeting brackets (┌ ┐ └ ┘)
    const lock = isShutdown ? 1 - u : u;
    const expand = (1 - lock) * 7;
    const arm = 9;
    const bl = r.left - 2 - expand;
    const br = r.right + 2 + expand;
    const bt = r.top - 2 - expand;
    const bb = r.bottom + 2 + expand;

    ctx.strokeStyle = `rgba(125, 211, 252, ${0.4 + lock * 0.55})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(bl, bt + arm);
    ctx.lineTo(bl, bt);
    ctx.lineTo(bl + arm, bt);
    // Top-right
    ctx.moveTo(br - arm, bt);
    ctx.lineTo(br, bt);
    ctx.lineTo(br, bt + arm);
    // Bottom-left
    ctx.moveTo(bl, bb - arm);
    ctx.lineTo(bl, bb);
    ctx.lineTo(bl + arm, bb);
    // Bottom-right
    ctx.moveTo(br - arm, bb);
    ctx.lineTo(br, bb);
    ctx.lineTo(br, bb - arm);
    ctx.stroke();

    ctx.restore();
  }

  /* ----------------------- Main Particle Render Loop ---------------------- */

  _stepAndDraw(dt, timeSec) {
    const ctx = this.ctx;
    if (!ctx) return;

    const stepFrame = Math.floor(timeSec * 20); // ~20fps "on twos" hand-animated feel
    ctx.clearRect(0, 0, this._width, this._height);

    // Draw moving Arcane crests/fractures first
    if (this.emitters.length > 0) {
      this._stepEmitters(ctx, dt, stepFrame);
    }

    const alive = [];
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) continue;
      alive.push(p);

      const t = p.life / p.maxLife;

      if (p.kind === "smoke") {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.angle += p.spin * dt;
        this._drawArcaneSmoke(ctx, p, t);
      } else if (p.kind === "shard") {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx += 16 * dt;
        p.vy += 26 * dt;
        p.angle += p.spin * dt;
        this._drawArcaneShard(ctx, p, t);
      } else if (p.kind === "lick") {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.95;
        p.vy *= 0.96;
        p.angle += p.spin * dt;
        this._drawArcaneLick(ctx, p, t);
      } else if (p.kind === "slash") {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.95;
        p.vy += 45 * dt;
        this._drawArcaneSlash(ctx, p, t);
      } else if (p.kind === "curl") {
        p.x += p.vx * dt + Math.sin(timeSec * 6 + p.seed) * 18 * dt;
        p.y += p.vy * dt;
        p.vx *= 0.97;
        p.vy += 12 * dt;
        p.angle += p.spin * dt;
        this._drawParchmentCurl(ctx, p, t);
      } else if (p.kind === "wisp") {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.phase += dt * 5.2;
        this._drawParchmentWisp(ctx, p, t);
      } else if (p.kind === "holobit") {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
        this._drawRsiBit(ctx, p, t);
      }
    }

    this.particles = alive;
  }

  _drawArcaneLick(ctx, p, t) {
    const s = p.size * (1 - t * 0.65);
    if (s < 1) return;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = 1 - Math.pow(t, 1.8);

    // Outer cel-shaded teardrop flame tongue
    const drawTear = (scaleX, scaleY) => {
      ctx.beginPath();
      ctx.moveTo(0, s * scaleY);
      ctx.bezierCurveTo(
        -s * scaleX * 0.95, s * scaleY * 0.2,
        -s * scaleX * 0.45, -s * scaleY * 0.7,
        p.curve * s * 0.6, -s * scaleY * 1.45
      );
      ctx.bezierCurveTo(
        s * scaleX * 0.75, -s * scaleY * 0.5,
        s * scaleX * 0.9, s * scaleY * 0.3,
        0, s * scaleY
      );
      ctx.closePath();
    };

    drawTear(0.56, 0.85);
    ctx.fillStyle = t < 0.35 ? "#F24816" : "#C91E1B";
    ctx.fill();
    ctx.strokeStyle = "#260A10";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (t < 0.65) {
      drawTear(0.32, 0.52);
      ctx.fillStyle = t < 0.25 ? "#FFF6CC" : "#FFC845";
      ctx.fill();
    }

    ctx.restore();
  }

  _drawArcaneSlash(ctx, p, t) {
    const angle = Math.atan2(p.vy, p.vx);
    const len = p.len * (1 - t * 0.55);
    const hw = p.width * (1 - t * 0.6);
    if (len < 1.2 || hw < 0.4) return;

    let color;
    if (p.cooling) {
      const cool = Math.min(1, t * 1.45);
      const rgb = hexMix([255, 209, 102], [68, 56, 78], cool);
      color = `rgba(${rgb}, ${1 - Math.pow(t, 1.5)})`;
    } else {
      color = t < 0.35 ? "#FFF5C4" : p.hot ? "#FFAA2B" : "#F24816";
    }

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);
    ctx.globalAlpha = 1 - Math.pow(t, 1.6);

    // Sharp tapered diamond brushstroke
    ctx.beginPath();
    ctx.moveTo(-len * 0.55, 0);
    ctx.lineTo(len * 0.1, -hw);
    ctx.lineTo(len * 0.65, 0);
    ctx.lineTo(len * 0.1, hw);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();

    ctx.restore();
  }

  _drawArcaneSmoke(ctx, p, t) {
    const grow = t < 0.22 ? lerp(0.35, 1.0, t / 0.22) : lerp(1.0, 1.28, (t - 0.22) / 0.78);
    const r = p.size * grow;
    const alpha = t < 0.1 ? t / 0.1 : 1 - Math.pow(Math.max(0, (t - 0.35) / 0.65), 1.4);
    if (alpha <= 0.02 || r < 1.5) return;

    // Stepped crisp cel-shaded puff with hard shadow & highlight crescent
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = alpha * 0.9;

    const drawBlob = (rad) => {
      ctx.beginPath();
      ctx.arc(0, 0, rad * 0.62, 0, Math.PI * 2);
      ctx.arc(-rad * 0.36, rad * 0.14, rad * 0.44, 0, Math.PI * 2);
      ctx.arc(rad * 0.38, rad * 0.12, rad * 0.4, 0, Math.PI * 2);
      ctx.arc(rad * 0.08, -rad * 0.32, rad * 0.38, 0, Math.PI * 2);
    };

    // Ink silhouette rim
    drawBlob(r * 1.06);
    ctx.fillStyle = "#17111F";
    ctx.fill();

    // Base cel-shaded charcoal-violet tone
    drawBlob(r * 0.92);
    ctx.fillStyle = p.dark ? "#2E263A" : "#4A4158";
    ctx.fill();

    // Hard lighter slate rim slice on upper-left
    if (t < 0.7) {
      ctx.beginPath();
      ctx.arc(-r * 0.14, -r * 0.14, r * 0.36, Math.PI * 0.9, Math.PI * 1.85);
      ctx.arc(0, 0, r * 0.28, Math.PI * 1.75, Math.PI * 0.95, true);
      ctx.closePath();
      ctx.fillStyle = p.dark ? "#544A66" : "#786E88";
      ctx.fill();
    }

    ctx.restore();
  }

  _drawArcaneShard(ctx, p, t) {
    const alpha = t < 0.08 ? t / 0.08 : 1 - Math.pow(Math.max(0, (t - 0.35) / 0.65), 1.45);
    if (alpha <= 0.02) return;

    const pts = p.pts;
    const cool = Math.min(1, t * 1.55);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.scale(1 - t * 0.25, 0.52 + Math.abs(Math.cos(p.angle * 1.6)) * 0.48);
    ctx.globalAlpha = alpha;

    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) {
      ctx.lineTo(pts[k][0], pts[k][1]);
    }
    ctx.closePath();

    // Flat painted burnt-paper polygon + dark ink contour
    ctx.fillStyle = `rgb(${p.shade}, ${p.shade - 5}, ${p.shade + 8})`;
    ctx.fill();
    ctx.strokeStyle = "#17111F";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Glowing molten ember edge on one facet that cools into ash
    if (cool < 0.9) {
      const a = pts[p.emberEdge % pts.length];
      const b = pts[(p.emberEdge + 1) % pts.length];
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.strokeStyle = `rgba(${hexMix([255, 200, 75], [220, 62, 18], cool)}, ${1 - cool})`;
      ctx.lineWidth = 1.8;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawParchmentCurl(ctx, p, t) {
    const alpha = t < 0.1 ? t / 0.1 : 1 - Math.pow(Math.max(0, (t - 0.4) / 0.6), 1.5);
    if (alpha <= 0.02) return;

    const len = p.len * (1 - t * 0.25);
    const curl = p.bend * len * (0.45 + t * 0.85);
    const cool = Math.min(1, t * 1.45);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.globalAlpha = alpha;
    ctx.lineCap = "round";

    // Curled burnt-parchment ribbon
    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.bezierCurveTo(-len * 0.2, curl * 0.8, len * 0.25, -curl * 0.45, len * 0.5, curl * 0.7);
    ctx.strokeStyle = p.tone === "sepia" ? "#6B4423" : "#221814";
    ctx.lineWidth = p.thick;
    ctx.stroke();

    // Crisp cooling amber-orange ember seam along the curling edge
    if (cool < 0.92) {
      ctx.beginPath();
      ctx.moveTo(-len * 0.5, 0);
      ctx.bezierCurveTo(-len * 0.2, curl * 0.8, len * 0.25, -curl * 0.45, len * 0.5, curl * 0.7);
      ctx.strokeStyle = `rgba(${hexMix([255, 206, 94], [210, 68, 18], cool)}, ${(1 - cool) * 0.95})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawParchmentWisp(ctx, p, t) {
    const fadeIn = Math.min(1, t / 0.16);
    const fadeOut = 1 - Math.pow(Math.max(0, (t - 0.3) / 0.7), 1.35);
    const alpha = fadeIn * fadeOut * 0.48;
    if (alpha <= 0.015) return;

    const len = p.len * (0.75 + t * 0.65);
    const amp = p.amp * (0.8 + t * 0.65);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = alpha;
    ctx.lineCap = "round";
    ctx.strokeStyle = t < 0.4 ? "#8B7D6B" : "#6E6760";
    ctx.lineWidth = 2.6 * (1 - t * 0.35);

    ctx.beginPath();
    ctx.moveTo(0, len * 0.5);
    ctx.bezierCurveTo(
      Math.sin(p.phase) * amp, len * 0.18,
      -Math.cos(p.phase * 0.8) * amp, -len * 0.2,
      Math.sin(p.phase + 1.2) * amp * 0.7, -len * 0.5
    );
    ctx.stroke();
    ctx.restore();
  }

  _drawRsiBit(ctx, p, t) {
    // Crisp digital blink-out instead of slow muddy fade
    const alpha = t < 0.72 ? 0.92 : (1 - t) / 0.28;
    if (alpha <= 0.02) return;

    ctx.save();
    ctx.globalAlpha = alpha;
    const color = p.amber ? "#F59E0B" : t < 0.28 ? "#E6FAFF" : "#38BDF8";

    if (p.square) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(p.x - p.w * 0.5, p.y - p.h * 0.5, p.w, p.h);
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(p.x - p.w * 0.5, p.y - p.h * 0.5, p.w * (1 - t * 0.45), p.h);
    }

    ctx.restore();
  }

  destroy() {
    if (this._raf !== null) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
    this.particles = [];
    this.emitters = [];
    window.removeEventListener("resize", this._onResize);
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
  }
}
