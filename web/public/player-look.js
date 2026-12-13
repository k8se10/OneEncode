/* Themes and transitions for the channel player. A plain script, so it also loads in OBS's browser. */
(function () {
  // deep/deep2: backgrounds. violet/pink: the main pair. cyan: highlights behind dark text.
  const THEMES = {
    violet: { deep: '#17062f', deep2: '#2c0b5e', violet: '#7c3aed', cyan: '#19e3ff', pink: '#ff2e88', dim: '#c3b4e6' },
    matchday: { deep: '#2a0033', deep2: '#3d0a52', violet: '#963cff', cyan: '#00ff87', pink: '#ff2882', dim: '#d6b8e0' },
    sunset: { deep: '#2a0a12', deep2: '#57152a', violet: '#ff5a36', cyan: '#ffd23f', pink: '#ff2e63', dim: '#f0c2b8' },
    ice: { deep: '#031a2c', deep2: '#08365a', violet: '#1f7aff', cyan: '#8ff4ff', pink: '#27c3d9', dim: '#b5d4ea' },
    mono: { deep: '#0c0d10', deep2: '#23262d', violet: '#5b616e', cyan: '#f4f5f7', pink: '#9aa1ad', dim: '#b9bec7' }
  };

  const hsl = (h, s, l) => 'hsl(' + Math.round((h + 360) % 360) + ' ' + s + '% ' + l + '%)';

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
      buckets[Math.floor((((sector * 60) + 360) % 360) / 15)] += saturation;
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
      deep: hsl(main, 75, 10), deep2: hsl(main, 72, 20), violet: hsl(main, 75, 55),
      cyan: hsl(second, 95, 62), pink: hsl(main + 45, 90, 58), dim: hsl(main, 40, 80)
    };
  }

  function apply(palette) {
    Object.keys(THEMES.violet).forEach((key) => document.documentElement.style.setProperty('--' + key, palette[key]));
  }

  /** 'auto' takes its colours from the logo, falling back to the house violet. */
  function theme(name, logoUrl) {
    apply(THEMES[name] || THEMES.violet);
    if (name !== 'auto' || !logoUrl) return;
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 48;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, 48, 48);
      const palette = paletteFrom(context.getImageData(0, 0, 48, 48).data);
      if (palette) apply(palette);
    };
    image.src = logoUrl;
  }

  // ---- transitions: each covers the screen, lets `swap` happen underneath, then clears it ----
  const IN = 'cubic-bezier(.7, 0, .2, 1)', OUT = 'cubic-bezier(.8, 0, .3, 1)';
  const COLOURS = ['var(--pink)', 'var(--cyan)', 'var(--violet)', 'linear-gradient(120deg, var(--deep2), var(--deep))'];
  const SWAP_AT = 760, TOTAL = 1500;

  function piece(parent, style) {
    const element = document.createElement('div');
    element.style.cssText = 'position:absolute;' + style;
    parent.appendChild(element);
    return element;
  }

  const sweep = (element, from, hold, to, delay) => element.animate([
    { transform: from, easing: IN }, { transform: hold, offset: .42 }, { transform: hold, offset: .62, easing: OUT }, { transform: to }
  ], { duration: 1300, delay: delay, fill: 'both' });

  const KINDS = {
    slats(stage) {
      COLOURS.forEach((colour, i) => sweep(piece(stage, 'top:0;bottom:0;left:-22vw;width:144vw;background:' + colour),
        'translateX(-160vw) skewX(-16deg)', 'translateX(0) skewX(-16deg)', 'translateX(165vw) skewX(-16deg)', i * 70));
    },
    blades(stage) {
      for (let row = 0; row < 7; row++) {
        const side = row % 2 ? 1 : -1;
        const blade = piece(stage, 'left:-5vw;width:110vw;top:' + row * 100 / 7 + 'vh;height:' + (100 / 7 + .3) + 'vh;background:'
          + (row % 3 === 0 ? 'var(--violet)' : row % 3 === 1 ? 'var(--deep2)' : 'var(--deep)'));
        sweep(blade, 'translateX(' + side * 120 + 'vw)', 'translateX(0)', 'translateX(' + -side * 120 + 'vw)', row * 30);
      }
    },
    iris(stage) {
      COLOURS.forEach((colour, i) => piece(stage, 'inset:0;background:' + colour).animate([
        { clipPath: 'circle(0% at 50% 50%)', easing: IN }, { clipPath: 'circle(80% at 50% 50%)', offset: .42 },
        { clipPath: 'circle(80% at 50% 50%)', offset: .62, easing: OUT }, { clipPath: 'circle(0% at 100% 0%)' }
      ], { duration: 1300, delay: i * 65, fill: 'both' }));
    },
    tiles(stage) {
      const columns = 8, rows = 5;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const colour = (x + y) % 3 === 0 ? 'var(--violet)' : (x + y) % 3 === 1 ? 'var(--deep2)' : 'var(--deep)';
          piece(stage, 'left:' + x * 100 / columns + 'vw;top:' + y * 100 / rows + 'vh;width:' + (100 / columns + .2) + 'vw;height:'
            + (100 / rows + .2) + 'vh;background:' + colour).animate([
            { transform: 'scale(0) rotate(-45deg)', easing: IN }, { transform: 'scale(1)', offset: .36 },
            { transform: 'scale(1)', offset: .66, easing: OUT }, { transform: 'scale(0) rotate(45deg)' }
          ], { duration: 1100, delay: (x + y) * 36, fill: 'both' });
        }
      }
    }
  };

  let busyUntil = 0, lastKind = '';

  /**
   * Plays a transition. `choice` is a kind, or 'shuffle' for never the same twice
   * running. `calm` slows it down for the small hours.
   */
  function transition(stage, mark, choice, calm, swap) {
    const wait = busyUntil - Date.now();
    if (wait > 0) { setTimeout(() => transition(stage, mark, choice, calm, swap), wait); return; }
    let kind = choice;
    if (!KINDS[kind]) {
      const others = Object.keys(KINDS).filter((name) => name !== lastKind);
      kind = others[Math.floor(Math.random() * others.length)];
    }
    lastKind = kind;
    const slow = calm ? 1.45 : 1;
    busyUntil = Date.now() + TOTAL * slow;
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
    if (slow !== 1) stage.getAnimations({ subtree: true }).forEach((animation) => { animation.playbackRate = 1 / slow; });
    setTimeout(swap, SWAP_AT * slow);
    setTimeout(() => { if (Date.now() >= busyUntil) { stage.style.visibility = 'hidden'; stage.replaceChildren(mark); } }, TOTAL * slow + 60);
  }

  globalThis.OneEncodeLook = {
    THEMES: THEMES,
    TRANSITIONS: Object.keys(KINDS),
    paletteFrom: paletteFrom,
    theme: theme,
    transition: transition,
    busy: () => Date.now() < busyUntil
  };
})();
