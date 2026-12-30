/**
 * Lightweight vanilla-JS ports of popular react-bits.dev interactive effects
 * (DotGrid, SpotlightCard, Magnet, DecryptedText, ScrollReveal).
 * Zero dependencies, 60fps canvas/RAF, respects prefers-reduced-motion.
 */

const REDUCED_MOTION =
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function initDotGrid(canvas, {
  gap = 28,
  dotRadius = 1.25,
  baseColor = 'rgba(255,255,255,0.11)',
  activeColor = '16, 185, 129', // signal emerald RGB
  proximity = 155,
  shockRadius = 220,
} = {}) {
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  let width = 0;
  let height = 0;
  let dots = [];
  const pointer = { x: -9999, y: -9999, active: false };
  const ripples = [];

  function resize() {
    const rect = canvas.parentElement?.getBoundingClientRect() || { width: window.innerWidth, height: 600 };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    dots = [];
    const cols = Math.ceil(width / gap) + 1;
    const rows = Math.ceil(height / gap) + 1;
    const ox = (width - (cols - 1) * gap) / 2;
    const oy = (height - (rows - 1) * gap) / 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        dots.push({
          bx: ox + c * gap,
          by: oy + r * gap,
          x: ox + c * gap,
          y: oy + r * gap,
          vx: 0,
          vy: 0,
        });
      }
    }
  }

  function render() {
    ctx.clearRect(0, 0, width, height);

    // Advance click ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      ripples[i].r += 6.5;
      ripples[i].alpha *= 0.94;
      if (ripples[i].alpha < 0.02) ripples.splice(i, 1);
    }

    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      // Spring back to base
      const dxBase = d.bx - d.x;
      const dyBase = d.by - d.y;
      d.vx += dxBase * 0.08;
      d.vy += dyBase * 0.08;

      let intensity = 0;
      if (!REDUCED_MOTION && pointer.active) {
        const dx = d.bx - pointer.x;
        const dy = d.by - pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < proximity) {
          const t = 1 - dist / proximity;
          intensity = t * t;
          const push = intensity * 3.2;
          const angle = Math.atan2(dy, dx);
          d.vx += Math.cos(angle) * push * 0.25;
          d.vy += Math.sin(angle) * push * 0.25;
        }
      }

      if (!REDUCED_MOTION) {
        for (const rp of ripples) {
          const dist = Math.hypot(d.bx - rp.x, d.by - rp.y);
          const diff = Math.abs(dist - rp.r);
          if (diff < 28) {
            intensity = Math.max(intensity, (1 - diff / 28) * rp.alpha);
            const push = (1 - diff / 28) * rp.alpha * 4;
            const ang = Math.atan2(d.by - rp.y, d.bx - rp.x);
            d.vx += Math.cos(ang) * push * 0.18;
            d.vy += Math.sin(ang) * push * 0.18;
          }
        }
      }

      d.vx *= 0.78;
      d.vy *= 0.78;
      d.x += d.vx;
      d.y += d.vy;

      // Subtle vertical edge fade so dots melt into background
      const fadeY = Math.min(1, d.by / 90, (height - d.by) / 110);
      const radius = dotRadius + intensity * 1.4;
      ctx.beginPath();
      ctx.arc(d.x, d.y, Math.max(0.5, radius), 0, Math.PI * 2);
      if (intensity > 0.04) {
        ctx.fillStyle = `rgba(${activeColor}, ${Math.min(0.95, (0.22 + intensity * 0.75) * fadeY).toFixed(3)})`;
      } else {
        ctx.fillStyle = baseColor;
        ctx.globalAlpha = Math.max(0.05, fadeY);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    if (!REDUCED_MOTION) requestAnimationFrame(render);
  }

  const host = canvas.parentElement || window;
  host.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = e.clientX - rect.left;
    pointer.y = e.clientY - rect.top;
    pointer.active = true;
  }, { passive: true });
  host.addEventListener('pointerleave', () => {
    pointer.active = false;
  }, { passive: true });
  host.addEventListener('click', (e) => {
    if (e.target.closest('a, button, input, textarea, select')) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x >= 0 && y >= 0 && x <= shockRadius * 8) {
      ripples.push({ x, y, r: 8, alpha: 0.95 });
    }
  });

  window.addEventListener('resize', resize, { passive: true });
  resize();
  render();
}

export function initSpotlightCards(selector = '.spotlight-card') {
  const cards = document.querySelectorAll(selector);
  for (const card of cards) {
    card.addEventListener('pointermove', (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      card.style.setProperty('--my', `${e.clientY - rect.top}px`);
    }, { passive: true });
  }
}

export function initMagneticButtons(selector = '.magnet', strength = 0.24) {
  if (REDUCED_MOTION) return;
  const els = document.querySelectorAll(selector);
  for (const el of els) {
    el.addEventListener('pointermove', (e) => {
      const rect = el.getBoundingClientRect();
      const x = (e.clientX - rect.left - rect.width / 2) * strength;
      const y = (e.clientY - rect.top - rect.height / 2) * strength;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    });
    el.addEventListener('pointerleave', () => {
      el.style.transform = 'translate3d(0, 0, 0)';
    });
  }
}

export function scrambleText(el, finalText, { speed = 24, chars = '01/_#+-*<>=' } = {}) {
  if (!el || REDUCED_MOTION) {
    if (el) el.textContent = finalText;
    return;
  }
  let frame = 0;
  const len = finalText.length;
  const timer = setInterval(() => {
    frame += 0.55;
    let out = '';
    for (let i = 0; i < len; i++) {
      const ch = finalText[i];
      if (ch === ' ' || i < frame) {
        out += ch;
      } else {
        out += chars[Math.floor(Math.random() * chars.length)];
      }
    }
    el.textContent = out;
    if (frame >= len) {
      el.textContent = finalText;
      clearInterval(timer);
    }
  }, speed);
}

export function initDecryptedText(selector = '[data-decrypt]') {
  const els = document.querySelectorAll(selector);
  for (const el of els) {
    const finalText = el.dataset.decrypt || el.textContent;
    el.addEventListener('mouseenter', () => scrambleText(el, finalText, { speed: 18 }));
    scrambleText(el, finalText, { speed: 22 });
  }
}

export function initScrollReveals(selector = '[data-reveal]') {
  const els = document.querySelectorAll(selector);
  if (REDUCED_MOTION || !('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('revealed'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          io.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -24px 0px' }
  );
  els.forEach((el) => io.observe(el));
}
