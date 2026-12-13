/*
 * Draws a style (see src/reruns/style.ts): colours, type, shapes, motion,
 * transitions and title-card backdrops. A plain script, so it also loads in
 * OBS's browser.
 */
(function () {
  const FONTS = {
    broadcast: '"Bahnschrift", "Segoe UI", sans-serif',
    impact: 'Impact, "Arial Narrow", sans-serif',
    black: '"Segoe UI Black", "Arial Black", sans-serif',
    clean: '"Segoe UI", system-ui, sans-serif',
    rounded: '"Trebuchet MS", "Segoe UI", sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    book: '"Palatino Linotype", "Book Antiqua", Palatino, serif',
    mono: '"Cascadia Mono", Consolas, monospace',
    hand: '"Segoe Print", "Comic Sans MS", cursive',
    typewriter: '"Courier New", Courier, monospace'
  };
  const EASINGS = {
    snappy: 'cubic-bezier(.16, 1, .3, 1)',
    smooth: 'cubic-bezier(.45, 0, .25, 1)',
    bouncy: 'cubic-bezier(.34, 1.6, .5, 1)',
    stepped: 'steps(7, end)',
    elastic: 'linear(0, .6 15%, 1.18 28%, .93 44%, 1.04 60%, .99 78%, 1)'
  };
  const COLOURS = ['deep', 'deep2', 'primary', 'accent', 'accent2', 'ink', 'dim', 'paper', 'live'];

  // ---- colours from a logo ----
  const hex = (h, s, l) => {
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
    const channel = (n) => {
      const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
      return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
    };
    return '#' + channel(0) + channel(8) + channel(4);
  };

  /** A palette from a logo's pixels (RGBA), or null when it has no real colour to work with. */
  function paletteFrom(pixels) {
    const buckets = new Array(24).fill(0);
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), light = (max + min) / 2;
      if (pixels[i + 3] < 128 || light < 0.2 || light > 0.85) continue;
      const saturation = (max - min) / (1 - Math.abs(2 * light - 1));
      if (saturation < 0.4) continue;
      const sector = max === r ? (g - b) / (max - min) : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
      buckets[Math.floor(((sector * 60 + 360) % 360) / 15)] += saturation;
    }
    const best = buckets.indexOf(Math.max.apply(null, buckets));
    if (buckets[best] < 4) return null;
    const main = best * 15 + 7;
    // A second colour well away from the first, if the logo really has one; otherwise a contrasting one.
    let other = -1;
    buckets.forEach((weight, i) => {
      const apart = Math.min(Math.abs(i - best), 24 - Math.abs(i - best));
      if (apart >= 4 && weight > buckets[best] * 0.15 && (other < 0 || weight > buckets[other])) other = i;
    });
    const second = other < 0 ? main - 90 : other * 15 + 7;
    return {
      deep: hex(main, 75, 10), deep2: hex(main, 72, 20), primary: hex(main, 75, 55),
      accent: hex(second, 95, 62), accent2: hex(main + 45, 90, 58), dim: hex(main, 40, 80)
    };
  }

  const logoPalettes = {};
  function logoPalette(url, use) {
    if (url in logoPalettes) { if (logoPalettes[url]) use(logoPalettes[url]); return; }
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 48;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, 48, 48);
      logoPalettes[url] = paletteFrom(context.getImageData(0, 0, 48, 48).data);
      if (logoPalettes[url]) use(logoPalettes[url]);
    };
    image.src = url;
  }

  let applied = '';
  /** Puts a resolved style on the page. `calm` slows everything down. */
  function apply(resolved, logoUrl, calm) {
    const key = JSON.stringify([resolved, logoUrl, calm]);
    if (key === applied) return;
    applied = key;
    const style = resolved.style, root = document.documentElement.style, body = document.body;
    COLOURS.forEach((name) => root.setProperty('--' + name, style[name]));
    if (resolved.logoColours && logoUrl) {
      logoPalette(logoUrl, (palette) => {
        if (applied !== key) return;
        Object.keys(palette).forEach((name) => { if (!resolved.own.includes(name)) root.setProperty('--' + name, palette[name]); });
      });
    }
    root.setProperty('--font', FONTS[style.font] || FONTS.broadcast);
    root.setProperty('--case', style['case'] === 'upper' ? 'uppercase' : 'none');
    root.setProperty('--title-size', style.titleSize);
    root.setProperty('--size', style.scale);
    root.setProperty('--ease', CSS.supports('transition-timing-function', EASINGS[style.easing]) ? EASINGS[style.easing] : EASINGS.snappy);
    root.setProperty('--pace', (calm ? 1.45 : 1) / style.speed);
    root.setProperty('--bug-size', style.bugSize);
    root.setProperty('--bug-opacity', calm ? style.bugOpacity * 0.65 : style.bugOpacity);
    body.dataset.shape = style.shape;
    body.dataset.edge = style.edge;
    body.dataset.entrance = style.entrance;
    body.dataset.corner = style.bugCorner;
    body.classList.toggle('spin', !!style.bugSpin && !calm);
  }

  // ---- transitions: each covers the screen, lets `swap` happen underneath, then clears it ----
  const IN = 'cubic-bezier(.7, 0, .2, 1)', OUT = 'cubic-bezier(.8, 0, .3, 1)';
  const LAYERS = ['var(--accent2)', 'var(--accent)', 'var(--primary)', 'linear-gradient(120deg, var(--deep2), var(--deep))'];
  const SHADES = ['var(--primary)', 'var(--deep2)', 'var(--deep)'];
  const SWAP_AT = 760, TOTAL = 1500;

  function piece(parent, style) {
    const element = document.createElement('div');
    element.style.cssText = 'position:absolute;' + style;
    parent.appendChild(element);
    return element;
  }

  /** In, hold over the swap, out. */
  const sweep = (element, from, hold, to, delay, duration) => element.animate([
    Object.assign({ easing: IN }, from), Object.assign({ offset: .42 }, hold), Object.assign({ offset: .62, easing: OUT }, hold), to
  ], { duration: duration || 1300, delay: delay, fill: 'both' });
  const move = (value) => ({ transform: value });
  const clip = (value) => ({ clipPath: value });

  const KINDS = {
    slats(stage) {
      LAYERS.forEach((colour, i) => sweep(piece(stage, 'top:0;bottom:0;left:-22vw;width:144vw;background:' + colour),
        move('translateX(-160vw) skewX(-16deg)'), move('translateX(0) skewX(-16deg)'), move('translateX(165vw) skewX(-16deg)'), i * 70));
    },
    blades(stage) {
      for (let row = 0; row < 7; row++) {
        const side = row % 2 ? 1 : -1;
        sweep(piece(stage, 'left:-5vw;width:110vw;top:' + row * 100 / 7 + 'vh;height:' + (100 / 7 + .3) + 'vh;background:' + SHADES[row % 3]),
          move('translateX(' + side * 120 + 'vw)'), move('translateX(0)'), move('translateX(' + -side * 120 + 'vw)'), row * 30);
      }
    },
    iris(stage) {
      LAYERS.forEach((colour, i) => sweep(piece(stage, 'inset:0;background:' + colour),
        clip('circle(0% at 50% 50%)'), clip('circle(80% at 50% 50%)'), clip('circle(0% at 100% 0%)'), i * 65));
    },
    tiles(stage) {
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 8; x++) {
          sweep(piece(stage, 'left:' + x * 12.5 + 'vw;top:' + y * 20 + 'vh;width:12.7vw;height:20.2vh;background:' + SHADES[(x + y) % 3]),
            move('scale(0) rotate(-45deg)'), move('scale(1)'), move('scale(0) rotate(45deg)'), (x + y) * 36, 1100);
        }
      }
    },
    glitch(stage) {
      for (let row = 0; row < 18; row++) {
        const slice = piece(stage, 'left:-10vw;width:120vw;top:' + row * 100 / 18 + 'vh;height:' + (100 / 18 + .3) + 'vh;background:'
          + (row % 5 === 0 ? 'var(--accent)' : row % 7 === 0 ? 'var(--accent2)' : SHADES[row % 3]));
        const jump = () => (Math.random() * 120 - 60) + 'vw';
        slice.animate([
          { transform: 'translateX(' + jump() + ')', opacity: 0 }, { transform: 'translateX(' + jump() + ')', opacity: 1, offset: .18 },
          { transform: 'translateX(0)', opacity: 1, offset: .4 }, { transform: 'translateX(0)', opacity: 1, offset: .62 },
          { transform: 'translateX(' + jump() + ')', opacity: 1, offset: .82 }, { transform: 'translateX(' + jump() + ')', opacity: 0 }
        ], { duration: 1200, delay: Math.random() * 90, easing: 'steps(14, end)', fill: 'both' });
      }
    },
    slash(stage) {
      // Three claw cuts that open into darkness, then close away.
      ['var(--primary)', 'var(--accent2)', 'var(--deep)'].forEach((colour, i) => sweep(piece(stage, 'inset:0;background:' + colour),
        clip('polygon(72% 0, 78% 0, 30% 100%, 24% 100%)'), clip('polygon(-60% 0, 210% 0, 160% 100%, -110% 100%)'),
        clip('polygon(30% 0, 36% 0, 84% 100%, 78% 100%)'), i * 90));
    },
    shutter(stage) {
      for (let blade = 0; blade < 8; blade++) {
        const angle = blade * 45;
        sweep(piece(stage, 'left:50vw;top:50vh;width:120vmax;height:120vmax;transform-origin:0 0;background:' + SHADES[blade % 3]),
          move('rotate(' + angle + 'deg) translate(100vmax, 100vmax)'), move('rotate(' + (angle + 22) + 'deg) translate(0, 0)'),
          move('rotate(' + (angle + 44) + 'deg) translate(100vmax, 100vmax)'), blade * 14);
      }
    },
    waves(stage) {
      LAYERS.forEach((colour, i) => sweep(piece(stage, 'left:-50vw;width:200vw;height:200vh;top:0;border-radius:46% 46% 0 0 / 18% 18% 0 0;background:' + colour),
        move('translateY(110vh) rotate(-6deg)'), move('translateY(-30vh) rotate(0deg)'), move('translateY(-240vh) rotate(6deg)'), i * 75));
    },
    flash(stage) {
      sweep(piece(stage, 'inset:0;background:var(--ink)'), { opacity: 0 }, { opacity: 1 }, { opacity: 0 }, 0);
      sweep(piece(stage, 'inset:0;background:var(--deep)'), { opacity: 0 }, { opacity: 1 }, { opacity: 0 }, 90);
    }
  };

  let busyUntil = 0, lastKind = '';

  /** `choice` is a kind, or 'shuffle' for never the same twice running. */
  function transition(stage, mark, choice, pace, swap) {
    const wait = busyUntil - Date.now();
    if (wait > 0) { setTimeout(() => transition(stage, mark, choice, pace, swap), wait); return; }
    let kind = choice;
    if (!KINDS[kind]) {
      const others = Object.keys(KINDS).filter((name) => name !== lastKind);
      kind = others[Math.floor(Math.random() * others.length)];
    }
    lastKind = kind;
    busyUntil = Date.now() + TOTAL * pace;
    stage.replaceChildren();
    stage.style.visibility = 'visible';
    KINDS[kind](stage);
    stage.appendChild(mark);
    mark.animate([
      { opacity: 0, transform: 'translateX(-30vw) scale(.6)' },
      { opacity: 0, transform: 'translateX(-30vw) scale(.6)', offset: .26, easing: 'cubic-bezier(.34, 1.5, .5, 1)' },
      { opacity: 1, transform: 'translateX(0) scale(1)', offset: .48 },
      { opacity: 1, transform: 'translateX(1vw) scale(1.07)', offset: .66, easing: OUT },
      { opacity: 0, transform: 'translateX(60vw) scale(1)' }
    ], { duration: TOTAL, fill: 'both' });
    stage.getAnimations({ subtree: true }).forEach((animation) => { animation.playbackRate = 1 / pace; });
    setTimeout(swap, SWAP_AT * pace);
    setTimeout(() => { if (Date.now() >= busyUntil) { stage.style.visibility = 'hidden'; stage.replaceChildren(mark); } }, TOTAL * pace + 60);
  }

  // ---- title-card backdrops, drawn on a canvas. "stripes" is plain CSS. ----
  const random = (from, to) => from + Math.random() * (to - from);

  /* Each makes `count` items and draws one at time t (seconds). w/h are the canvas size. */
  const SCENES = {
    embers: { count: 90, make: (w, h) => ({ x: random(0, w), y: random(0, h), r: random(1, 4), v: random(20, 90), p: random(0, 6) }),
      draw(c, i, t, w, h, colour) { const y = ((i.y - i.v * t) % h + h) % h; c.globalAlpha = .25 + .5 * (y / h); c.fillStyle = colour(i.r > 2.5 ? 'accent2' : 'primary'); c.beginPath(); c.arc(i.x + Math.sin(t + i.p) * 18, y, i.r, 0, 7); c.fill(); } },
    snow: { count: 120, make: (w, h) => ({ x: random(0, w), y: random(0, h), r: random(1, 3), v: random(20, 55), p: random(0, 6) }),
      draw(c, i, t, w, h, colour) { c.globalAlpha = .55; c.fillStyle = colour('ink'); c.beginPath(); c.arc(i.x + Math.sin(t * .7 + i.p) * 24, (i.y + i.v * t) % h, i.r, 0, 7); c.fill(); } },
    speedlines: { count: 45, make: (w, h) => ({ x: random(0, w), y: random(0, h), l: random(80, 380), v: random(900, 2200), s: random(1, 4) }),
      draw(c, i, t, w, h, colour) { const x = (i.x + i.v * t) % (w + i.l) - i.l; c.globalAlpha = .4; c.fillStyle = colour(i.s > 2.6 ? 'primary' : 'ink'); c.fillRect(x, i.y, i.l, i.s); } },
    pixels: { count: 70, make: (w, h) => ({ x: Math.floor(random(0, w) / 24) * 24, y: random(0, h), v: random(15, 60), k: Math.floor(random(0, 3)), p: random(0, 6) }),
      draw(c, i, t, w, h, colour) { const y = Math.floor(((i.y - i.v * t) % h + h) % h / 24) * 24; c.globalAlpha = .2 + .25 * (1 + Math.sin(t * 2 + i.p)); c.fillStyle = colour(['primary', 'accent', 'accent2'][i.k]); c.fillRect(i.x, y, 20, 20); } },
    confetti: { count: 110, make: (w, h) => ({ x: random(0, w), y: random(0, h), v: random(50, 140), p: random(0, 6), k: Math.floor(random(0, 4)) }),
      draw(c, i, t, w, h, colour) { c.save(); c.translate(i.x + Math.sin(t * 2 + i.p) * 20, (i.y + i.v * t) % h); c.rotate(t * 3 + i.p); c.globalAlpha = .75; c.fillStyle = colour(['primary', 'accent', 'accent2', 'ink'][i.k]); c.fillRect(-6, -3, 12, 6 * Math.abs(Math.cos(t * 4 + i.p))); c.restore(); } },
    bokeh: { count: 26, make: (w, h) => ({ x: random(w * .3, w), y: random(0, h), r: random(20, 110), p: random(0, 6), k: Math.floor(random(0, 3)) }),
      draw(c, i, t, w, h, colour) { c.globalAlpha = .1 + .08 * Math.sin(t * .8 + i.p); c.fillStyle = colour(['primary', 'accent', 'accent2'][i.k]); c.beginPath(); c.arc(i.x + Math.sin(t * .2 + i.p) * 60, i.y + Math.cos(t * .25 + i.p) * 40, i.r, 0, 7); c.fill(); } },
    code: { count: 55, make: (w, h) => ({ x: Math.floor(random(0, w) / 22) * 22, y: random(0, h), v: random(60, 220), n: Math.floor(random(6, 18)) }),
      draw(c, i, t, w, h, colour) { c.font = '18px monospace'; c.fillStyle = colour('accent'); for (let k = 0; k < i.n; k++) { c.globalAlpha = .55 * (1 - k / i.n); c.fillText(String.fromCharCode(48 + ((i.x + k * 7 + Math.floor(t * 8)) % 42)), i.x, ((i.y + i.v * t - k * 20) % h + h) % h); } } },
    equaliser: { count: 48, make: () => ({ p: random(0, 6), v: random(2, 6), a: random(.3, 1) }),
      draw(c, i, t, w, h, colour, n, total) { const height = h * .34 * i.a * Math.abs(Math.sin(t * i.v + i.p)) + 8; c.globalAlpha = .55; c.fillStyle = colour(n % 3 === 0 ? 'accent' : n % 3 === 1 ? 'primary' : 'accent2'); c.fillRect(n * w / total, h - height, w / total - 4, height); } },
    radar: { count: 14, make: (w, h) => ({ a: random(0, 6.28), d: random(40, h * .42) }),
      draw(c, i, t, w, h, colour, n) { const x = w * .76, y = h * .46, sweepAt = (t * 1.4) % 6.283; c.strokeStyle = colour('accent'); if (n === 0) { c.globalAlpha = .3; for (let ring = 1; ring < 5; ring++) { c.beginPath(); c.arc(x, y, ring * h * .11, 0, 7); c.stroke(); } for (let k = 0; k < 24; k++) { c.globalAlpha = .3 * (1 - k / 24); c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(sweepAt - k * .03) * h * .44, y + Math.sin(sweepAt - k * .03) * h * .44); c.stroke(); } } c.globalAlpha = Math.max(0, 1 - ((sweepAt - i.a + 6.283) % 6.283) / 2.5); c.fillStyle = colour('accent'); c.beginPath(); c.arc(x + Math.cos(i.a) * i.d, y + Math.sin(i.a) * i.d, 6, 0, 7); c.fill(); } },
    ring: { count: 3, make: (w, h) => ({ r: h * .5 }),
      draw(c, i, t, w, h, colour, n) { const r = i.r * (1 - ((t * .16 + n / 3) % 1)); c.globalAlpha = .7 * (1 - r / i.r) + .15; c.lineWidth = 6; c.strokeStyle = colour(n ? 'primary' : 'accent'); c.beginPath(); c.arc(w * .74, h * .46, r, 0, 7); c.stroke(); c.lineWidth = 1; } },
    grid: { count: 1, make: () => ({}),
      draw(c, i, t, w, h, colour) { c.globalAlpha = .28; c.strokeStyle = colour('accent'); const horizon = h * .55; for (let k = -14; k <= 14; k++) { c.beginPath(); c.moveTo(w / 2 + k * 30, horizon); c.lineTo(w / 2 + k * 260, h); c.stroke(); } for (let k = 0; k < 11; k++) { const y = horizon + Math.pow(((k + t * .7) % 11) / 11, 2.2) * (h - horizon); c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); } } }
  };

  let frame = 0, sceneKey = '';
  /** Animates `kind` on the canvas; anything unknown ("stripes", "none") leaves it empty. */
  function backdrop(canvas, kind, density, pace) {
    const key = kind + '|' + density + '|' + pace;
    if (key === sceneKey) return;
    sceneKey = key;
    cancelAnimationFrame(frame);
    const context = canvas.getContext('2d');
    const scene = SCENES[kind];
    // A fixed drawing size, stretched to fit: the same picture at any output resolution, and cheap.
    const w = canvas.width = 1280, h = canvas.height = 720;
    if (!scene) return;
    const total = kind === 'grid' || kind === 'ring' ? scene.count : Math.max(3, Math.round(scene.count * density));
    const items = Array.from({ length: total }, () => scene.make(w, h));
    const css = getComputedStyle(document.documentElement);
    const colour = (name) => css.getPropertyValue('--' + name).trim();
    let last = 0;
    const paint = (now) => {
      frame = requestAnimationFrame(paint);
      if (now - last < 33) return;
      last = now;
      context.clearRect(0, 0, w, h);
      items.forEach((item, n) => scene.draw(context, item, now / 1000 / pace, w, h, colour, n, total));
      context.globalAlpha = 1;
    };
    frame = requestAnimationFrame(paint);
  }

  function stopBackdrop(canvas) {
    cancelAnimationFrame(frame);
    sceneKey = '';
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  }

  globalThis.OneEncodeLook = {
    FONTS: Object.keys(FONTS),
    EASINGS: Object.keys(EASINGS),
    TRANSITIONS: Object.keys(KINDS),
    BACKDROPS: Object.keys(SCENES),
    paletteFrom: paletteFrom,
    apply: apply,
    transition: transition,
    backdrop: backdrop,
    stopBackdrop: stopBackdrop,
    busy: () => Date.now() < busyUntil
  };
})();
