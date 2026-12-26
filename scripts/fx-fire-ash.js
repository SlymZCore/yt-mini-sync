/**
 * Lightweight HiDPI canvas particle engine for ignition ("embrasement")
 * and ash dissolve ("disparition en cendre") animations.
 * Runs requestAnimationFrame ONLY while particles are alive (0% idle CPU).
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

export class FireAshFX {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.particles = [];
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

      if (this.particles.length > 0) {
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

  /**
   * Spawn an ignition burst of additive flame plumes and rising sparks.
   * @param {DOMRect} rect
   * @param {{ intensity?: number }} [opts]
   */
  ignite(rect, { intensity = 1 } = {}) {
    if (!rect || rect.width <= 0 || rect.height <= 0 || prefersReducedMotion()) return;
    if (!this._ensureCanvas()) return;

    const areaFactor = Math.min(1.6, Math.max(0.75, Math.sqrt((rect.width * rect.height) / (344 * 46)) * 0.55));
    const scale = intensity * areaFactor;

    const flameCount = Math.round(34 * scale);
    for (let i = 0; i < flameCount; i++) {
      const fromEdge = Math.random() < 0.45;
      const x = fromEdge
        ? (Math.random() < 0.5 ? rect.left + rand(-6, 18) : rect.right + rand(-18, 6))
        : rand(rect.left + 4, rect.right - 4);
      const y = rand(rect.top + rect.height * 0.15, rect.bottom);

      this.particles.push({
        kind: "flame",
        x,
        y,
        vx: rand(-38, 38),
        vy: rand(-145, -55),
        size: rand(16, 40) * Math.min(1.25, Math.max(0.8, scale)),
        life: 0,
        maxLife: rand(0.38, 0.78),
        seed: rand(0, Math.PI * 2),
        turbulence: rand(28, 65)
      });
    }

    const sparkCount = Math.round(46 * scale);
    for (let i = 0; i < sparkCount; i++) {
      const x = rand(rect.left - 4, rect.right + 4);
      const y = rand(rect.top, rect.bottom);
      const centerX = rect.left + rect.width * 0.5;
      const spread = (x - centerX) / Math.max(1, rect.width * 0.5);

      this.particles.push({
        kind: "spark",
        x,
        y,
        vx: spread * rand(25, 95) + rand(-35, 35),
        vy: rand(-210, -70),
        size: rand(1.4, 3.6),
        life: 0,
        maxLife: rand(0.35, 0.82),
        seed: rand(0, Math.PI * 2),
        turbulence: rand(45, 95),
        hue: rand(18, 48)
      });
    }

    this._startLoop();
  }

  /**
   * Spawn an ash dissolve effect: tumbling charcoal flakes & cooling embers.
   * @param {DOMRect} rect
   * @param {{ intensity?: number }} [opts]
   */
  ash(rect, { intensity = 1 } = {}) {
    if (!rect || rect.width <= 0 || rect.height <= 0 || prefersReducedMotion()) return;
    if (!this._ensureCanvas()) return;

    const areaFactor = Math.min(1.85, Math.max(0.8, Math.sqrt((rect.width * rect.height) / (344 * 46)) * 0.6));
    const scale = intensity * areaFactor;

    const flakeCount = Math.round(78 * scale);
    for (let i = 0; i < flakeCount; i++) {
      const x = rand(rect.left, rect.right);
      const y = rand(rect.top, rect.bottom);
      const w = rand(2.5, 7.5);
      const h = rand(1.8, 5.2);
      const shade = Math.round(rand(42, 138));
      const delay = rand(0, 0.22);

      this.particles.push({
        kind: "ash",
        x,
        y,
        vx: rand(10, 56) + rand(-18, 12),
        vy: rand(-78, -22),
        w,
        h,
        angle: rand(0, Math.PI * 2),
        spin: rand(-5.5, 5.5),
        shade,
        life: -delay,
        maxLife: rand(0.55, 0.98),
        seed: rand(0, Math.PI * 2),
        turbulence: rand(18, 44),
        points: this._makeIrregularQuad(w, h)
      });
    }

    const emberCount = Math.round(30 * scale);
    for (let i = 0; i < emberCount; i++) {
      const x = rand(rect.left + 4, rect.right - 4);
      const y = rand(rect.top + 4, rect.bottom - 4);
      const delay = rand(0, 0.16);

      this.particles.push({
        kind: "ember",
        x,
        y,
        vx: rand(-12, 62),
        vy: rand(-95, -34),
        size: rand(1.6, 3.4),
        life: -delay,
        maxLife: rand(0.48, 0.92),
        seed: rand(0, Math.PI * 2),
        turbulence: rand(22, 55)
      });
    }

    this._startLoop();
  }

  _makeIrregularQuad(w, h) {
    const hw = w * 0.5;
    const hh = h * 0.5;
    return [
      [-hw * rand(0.6, 1.1), -hh * rand(0.6, 1.1)],
      [hw * rand(0.6, 1.1), -hh * rand(0.5, 1.1)],
      [hw * rand(0.5, 1.1), hh * rand(0.6, 1.1)],
      [-hw * rand(0.5, 1.1), hh * rand(0.6, 1.1)]
    ];
  }

  _stepAndDraw(dt, timeSec) {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, this._width, this._height);

    const alive = [];
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) continue;
      alive.push(p);

      // Delayed ash/ember particles haven't spawned yet
      if (p.life < 0) continue;

      const t = p.life / p.maxLife;
      const sway = Math.sin(timeSec * 8 + p.seed) * p.turbulence * dt;

      if (p.kind === "flame") {
        p.x += p.vx * dt + sway;
        p.y += p.vy * dt;
        p.vx *= 0.96;
        p.vy *= 0.95;

        const r = p.size * (0.7 + t * 0.75);
        const alpha = (1 - t) * (1 - t) * 0.78;

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        if (t < 0.25) {
          g.addColorStop(0, `rgba(255, 250, 210, ${alpha})`);
          g.addColorStop(0.35, `rgba(255, 185, 45, ${alpha * 0.85})`);
          g.addColorStop(0.7, `rgba(245, 78, 16, ${alpha * 0.45})`);
          g.addColorStop(1, "rgba(180, 25, 0, 0)");
        } else {
          g.addColorStop(0, `rgba(255, 155, 35, ${alpha * 0.9})`);
          g.addColorStop(0.45, `rgba(235, 65, 12, ${alpha * 0.55})`);
          g.addColorStop(1, "rgba(120, 15, 0, 0)");
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === "spark") {
        p.x += p.vx * dt + sway * 1.4;
        p.y += p.vy * dt;
        p.vx *= 0.95;
        p.vy += 65 * dt;

        const alpha = Math.pow(1 - t, 1.25);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = `hsla(${p.hue}, 100%, ${65 - t * 20}%, ${alpha})`;
        ctx.lineWidth = p.size * (1 - t * 0.45);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.032, p.y - p.vy * 0.032);
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === "ash") {
        p.x += p.vx * dt + sway;
        p.y += p.vy * dt;
        p.vx += 18 * dt; // gentle breeze
        p.vy += 28 * dt; // slight slowing / drift
        p.angle += p.spin * dt;

        const fadeIn = Math.min(1, t / 0.1);
        const fadeOut = 1 - Math.pow(Math.max(0, (t - 0.35) / 0.65), 1.6);
        const alpha = fadeIn * fadeOut * 0.92;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.scale(1 - t * 0.25, 0.55 + Math.abs(Math.cos(p.angle * 1.7)) * 0.45);
        ctx.fillStyle = `rgba(${p.shade}, ${p.shade - 2}, ${p.shade - 5}, ${alpha})`;
        ctx.beginPath();
        const pts = p.points;
        ctx.moveTo(pts[0][0], pts[0][1]);
        ctx.lineTo(pts[1][0], pts[1][1]);
        ctx.lineTo(pts[2][0], pts[2][1]);
        ctx.lineTo(pts[3][0], pts[3][1]);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (p.kind === "ember") {
        p.x += p.vx * dt + sway * 1.1;
        p.y += p.vy * dt;
        p.vx += 14 * dt;
        p.vy += 22 * dt;

        // Cool from glowing orange-red into dark charcoal ash
        const cool = Math.min(1, t * 1.35);
        const r = Math.round(255 - cool * 180);
        const g = Math.round(135 - cool * 72);
        const b = Math.round(28 + cool * 38);
        const alpha = (1 - Math.pow(t, 1.5)) * 0.95;

        ctx.save();
        if (cool < 0.7) {
          ctx.globalCompositeOperation = "lighter";
          const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2.4);
          glow.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`);
          glow.addColorStop(1, "rgba(255, 80, 0, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 - t * 0.3), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    this.particles = alive;
  }

  destroy() {
    if (this._raf !== null) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
    this.particles = [];
    window.removeEventListener("resize", this._onResize);
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
  }
}
