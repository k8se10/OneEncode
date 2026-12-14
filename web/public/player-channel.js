/* What the channel player does: follow the server, play the downloaded file, and decide which graphics are up. */
(function () {
  const BAR_AFTER_START_MS = 1500, STRAP_GAP_MS = 900, ENDING_PROMO_MS = 60000;
  const $ = (id) => document.getElementById(id);
  const Look = window.OneEncodeLook;
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo'), overlay = params.has('overlay'), preview = params.has('preview');
  const player = $('player');
  let playing = false, startAt = 0;
  /** The last jump acted on, and whether the streamer has paused this monitor. */
  let seekId = null, held = false;
  let seq = -1, videoId = null, paused = false, latest = null;
  let durationSentFor = null, barUntil = 0, barDueAt = 0, lastBar = Date.now(), strapUntil = 0, strapFree = 0;
  let cardUp = true, card = null, cardShownAt = Date.now(), revealTimer = 0, logoVersion = null, promoFor = null;
  const seenNotices = new Set(), notices = [];

  const calm = () => latest && latest.look.style.calmNights && new Date().getHours() < 6;
  const setting = (key) => latest.look.style[key];

  function post(type, value) {
    if (demo || preview) return;
    fetch('/player-api/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-OneEncode-Player': '1' },
      body: JSON.stringify({ seq: seq, type: type, value: value | 0 })
    }).catch(() => {});
  }

  const hhmm = (time) => time ? new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  const thumbnail = (id) => 'https://i.ytimg.com/vi/' + encodeURIComponent(id) + '/mqdefault.jpg';

  function sting(swap) {
    const pace = latest ? (calm() ? 1.45 : 1) / setting('speed') : 1;
    Look.transition($('sting'), $('mark'), latest ? setting('transition') : 'shuffle', pace, swap);
  }

  function restart(element, name) { element.classList.remove(name); void element.offsetWidth; element.classList.add(name); }

  /** The logo, the channel's name, the theme and its words. */
  function dress() {
    const logoUrl = latest.logo ? '/player-api/logo?v=' + latest.logo : null;
    Look.apply(latest.look, logoUrl, calm());
    document.querySelectorAll('.name').forEach((element) => { element.textContent = latest.channelName; });
    document.querySelectorAll('[data-word]').forEach((element) => { element.textContent = setting(element.dataset.word === 'live' ? 'liveWord' : element.dataset.word); });
    if (latest.logo !== logoVersion) {
      logoVersion = latest.logo;
      document.body.classList.toggle('has-logo', !!logoVersion);
      if (logoVersion) document.querySelectorAll('img.logo').forEach((image) => { image.src = logoUrl; });
    }
    tag();
    if (cardUp && !overlay) scenery();
  }

  /** What a programme is called on screen: a music video by its song and artist. */
  const nameOf = (programme) => (programme.track ? programme.track.song : programme.title);
  const artistOf = (programme) => (programme.track && programme.track.artist) || '';
  const tagOf = (label) => (label === 'music' ? '♪ Music' : label === 'none' ? '' : setting('repeat'));

  /** The line under the corner logo: live only when the streamer really is. */
  function tag() {
    const live = !!latest.hold && latest.hold.kind === 'live';
    const text = overlay ? (live ? setting('liveWord') : '') : tagOf(latest.label);
    $('tag').textContent = text;
    $('tag').style.display = text ? '' : 'none';
    $('tag').classList.toggle('live', overlay && live);
  }

  function scenery() {
    if (!latest) return;
    $('card').classList.toggle('stripes', setting('backdrop') === 'stripes');
    Look.backdrop($('fx'), setting('backdrop'), setting('density'), (calm() ? 1.45 : 1) / setting('speed'));
  }

  // ---- the title card ----
  /** `tag` names a word from the style, so each theme says it its own way. */
  function writeCard() {
    $('card').classList.toggle('live', card.tag === 'liveWord');
    $('cardTag').textContent = latest ? setting(card.tag) : '';
    const picture = $('cardArt');
    picture.classList.remove('on');
    if (card.art && latest && setting('artwork')) {
      // The sharpest picture YouTube has, or the one every video has.
      picture.onload = () => { if (picture.naturalWidth <= 120) picture.src = thumbnail(card.art); else restart(picture, 'on'); };
      picture.src = 'https://i.ytimg.com/vi/' + encodeURIComponent(card.art) + '/maxresdefault.jpg';
    }
    $('cardTitle').replaceChildren(...String(card.title || '').split(/\s+/).filter(Boolean).map((word, i) => {
      const outer = document.createElement('span'), inner = document.createElement('span');
      outer.className = 'word'; inner.textContent = word; inner.style.animationDelay = (.15 + i * .07) + 's';
      outer.append(inner);
      return outer;
    }));
    $('cardSub').textContent = card.sub || '';
    restart($('cardTag'), 'in'); restart($('cardSub'), 'in');
    scenery();
  }

  function showCard(tag, title, sub, art) {
    clearTimeout(revealTimer); revealTimer = 0;
    const next = { tag: tag, title: title, sub: sub, art: art, key: [tag, title, sub].join('|') };
    if (cardUp && card && card.key === next.key) return;
    card = next;
    if (cardUp) { writeCard(); return; }
    cardUp = true; cardShownAt = Date.now();
    sting(() => { $('card').classList.remove('hidden'); writeCard(); });
  }

  function hideCard(after) {
    cardUp = false; card = null;
    sting(() => {
      $('card').classList.add('hidden');
      Look.stopBackdrop($('fx'));
      if (after) after();
    });
  }

  function play() {
    // OBS plays with sound; an ordinary browser tab refuses until it has been clicked.
    player.play().catch(() => { player.muted = true; player.play().catch(() => {}); });
  }

  /** Wipe from the card to the video, which starts as it is uncovered so nothing is missed. */
  function revealVideo() {
    if (!cardUp || revealTimer) return;
    revealTimer = setTimeout(() => {
      revealTimer = 0;
      hideCard(() => {
        barDueAt = Date.now() + BAR_AFTER_START_MS;
        if (!paused && !held) play();
      });
    }, Math.max(0, cardShownAt + (latest ? setting('cardSeconds') * 1000 : 0) - Date.now()));
  }

  // ---- the bar ----
  function fillBar() {
    const next = latest.next;
    $('nowName').textContent = nameOf(latest);
    $('nowTime').textContent = artistOf(latest) || (latest.startedAt && latest.endsAt ? hhmm(latest.startedAt) + ' – ' + hhmm(latest.endsAt) : tagOf(latest.label));
    $('progress').style.visibility = latest.endsAt ? '' : 'hidden';
    if (latest.endsAt) $('progressFill').style.width = Math.min(100, Math.max(0, (Date.now() - latest.startedAt) / (latest.endsAt - latest.startedAt) * 100)) + '%';
    $('nextTime').textContent = next ? hhmm(next.at) : '';
    $('nextName').textContent = next ? [nameOf(next), artistOf(next)].filter(Boolean).join(' · ') : 'No stream planned';
    const nextTag = !next ? '' : next.kind === 'live' ? setting('liveWord') : tagOf(next.label);
    $('nextTag').style.display = nextTag ? '' : 'none';
    $('nextTag').textContent = nextTag;
    $('nextTag').classList.toggle('live', !!next && next.kind === 'live');
    const art = next && next.videoId ? thumbnail(next.videoId) : '';
    $('thumb').style.display = art ? '' : 'none';
    if (art && $('thumb').getAttribute('src') !== art) $('thumb').src = art;
    $('clock').textContent = hhmm(Date.now());
  }

  function showBar(now) {
    barDueAt = 0; lastBar = now; barUntil = now + setting('barSeconds') * 1000;
    $('progressFill').style.width = '0';
    void $('progressFill').offsetWidth;
  }

  /** Decides which graphics are on screen. Runs a few times a second. */
  function paint() {
    if (!latest) return;
    const now = Date.now();

    // The opening countdown ticks down on its own card.
    if (cardUp && card && card.tag === 'startingSoon' && latest.opening) {
      const seconds = Math.max(0, Math.ceil((latest.opening.at - now) / 1000));
      $('cardSub').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }

    if (strapUntil && now >= strapUntil) { strapUntil = 0; strapFree = now + STRAP_GAP_MS; }
    if (!strapUntil && now >= strapFree && notices.length && !Look.busy()) {
      $('strapText').textContent = notices.shift();
      strapUntil = now + setting('noticeSeconds') * 1000;
    }
    const strap = !!strapUntil;
    $('strap').classList.toggle('on', strap);

    const every = latest.overlayEveryMinutes * 60000;
    const free = playing && !cardUp && !strap;
    if (every && free && ((barDueAt && now >= barDueAt) || now - lastBar >= every)) showBar(now);
    // Once, as a programme nears its end, say what follows it.
    const ending = latest.endsAt ? latest.endsAt - now : Infinity;
    if (setting('endingPromo') && free && ending > 15000 && ending < ENDING_PROMO_MS && promoFor !== seq) { promoFor = seq; showBar(now); }
    const bar = now < barUntil && !strap && !cardUp && !!latest.videoId;
    if (bar) fillBar();
    $('bar').classList.toggle('on', bar);
    $('bug').classList.toggle('on', latest.channelBug && (overlay || !cardUp));

    const left = latest.countdown ? latest.countdown.at - now : 0;
    $('countdown').classList.toggle('on', left > 0);
    $('countdown').classList.toggle('last', left > 0 && left <= 10000);
    if (left > 0) {
      const change = latest.countdown.kind === 'switch';
      $('countdown').classList.toggle('switch', change);
      $('countdownLabel').textContent = setting(change ? 'switchIn' : 'liveIn');
      const seconds = Math.ceil(left / 1000);
      $('countdownTime').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
  }

  // ---- the video ----
  /** The marked stretch covering this moment, if any. */
  const skipAt = (seconds) => ((latest && latest.skips) || []).find((s) => seconds >= s.from - 1 && seconds < s.to - 2);
  let jumpedTo = null;

  function load(state) {
    const start = state.startSeconds || 0;
    const skip = skipAt(start);
    startAt = skip ? skip.to : start;
    jumpedTo = null;
    seekId = state.seek ? state.seek.id : null;
    player.muted = preview && !heard;
    player.src = '/player-api/media/' + encodeURIComponent(state.videoId);
  }

  function unload() {
    player.pause();
    player.removeAttribute('src');
    player.load();
  }

  const previewDone = [];
  /** The channel moves on when the server hears a video finished; a preview reports nothing, so it moves itself on. */
  function finished() {
    if (!preview) { post('ended', 0); return; }
    if (videoId) previewDone.push(videoId);
    videoId = null;
  }

  /** Called each second of playback: jump past a "starting soon" or break screen. */
  function skipWaiting() {
    if (cardUp) return;
    const skip = skipAt(player.currentTime);
    if (!skip || jumpedTo === skip.to) return;
    jumpedTo = skip.to;
    if (player.duration && skip.to >= player.duration - 8) { finished(); return; }
    sting(() => { player.currentTime = skip.to; });
  }

  /** A jump the streamer asked for. Landing inside a marked stretch is then their choice. */
  function jumpTo(seconds) {
    const inside = skipAt(seconds);
    jumpedTo = inside ? inside.to : null;
    startAt = seconds;
    if (cardUp) { if (player.readyState >= 1) player.currentTime = seconds; return; }
    sting(() => { player.currentTime = seconds; });
  }

  player.addEventListener('loadedmetadata', () => { if (startAt) player.currentTime = startAt; });
  player.addEventListener('canplay', revealVideo);
  player.addEventListener('playing', () => { playing = true; post('playing', 0); });
  player.addEventListener('pause', () => { playing = false; });
  player.addEventListener('ended', () => {
    playing = false;
    const next = latest && latest.next;
    if (next) showCard('comingUp', nameOf(next), artistOf(next), next.videoId);
    finished();
  });
  player.addEventListener('error', () => {
    if (!player.getAttribute('src')) return;
    showCard('standBy', 'We’ll be right back');
    if (preview) finished(); else post('error', player.error ? player.error.code : 0);
  });

  async function poll() {
    try {
      const res = await fetch(preview ? '/player-api/peek' + location.search + '&done=' + previewDone.slice(-60).join(',') : '/player-api/state', { signal: AbortSignal.timeout(4000) });
      const state = await res.json();
      latest = state;
      dress();
      for (const notice of state.notices) {
        if (!seenNotices.has(notice.id)) { seenNotices.add(notice.id); notices.push(notice.text); }
      }
      // Everything has had a turn: start round again.
      if (preview && !state.videoId && previewDone.length) { previewDone.length = 0; return; }
      if (!state.videoId) {
        if (videoId) unload();
        videoId = null; seq = state.seq; playing = false;
        if (state.signOff || state.ended) showCard('standBy', 'That’s all for now', 'Thanks for watching');
        else if (state.opening) showCard('startingSoon', state.channelName, '');
        else if (state.hold && state.hold.kind === 'live') showCard('liveWord', state.hold.title, '');
        else if (state.hold) showCard('liveShortly', state.hold.title, 'Stay with us');
        else showCard('standBy', 'Programmes will continue shortly');
        return;
      }
      // A new sequence number always means (re)load, even when it's the same video again.
      if (state.seq !== seq || state.videoId !== videoId) {
        seq = state.seq; videoId = state.videoId; durationSentFor = null;
        showCard(state.startSeconds > 30 ? 'continuing' : 'comingUp', nameOf(state), artistOf(state) || state.publishedText, state.videoId);
        paused = state.paused;
        load(state);
      } else if (state.seek && state.seek.id !== seekId) {
        seekId = state.seek.id;
        jumpTo(state.seek.to);
      }
      // A preview of what's on stays roughly in step with it.
      if (preview && state.follows && !player.paused && !cardUp && Math.abs(player.currentTime - state.startSeconds) > 8) player.currentTime = state.startSeconds;
      if (state.paused && !paused) { paused = true; player.pause(); }
      else if (!state.paused && paused) { paused = false; if (!cardUp && !held) play(); }
    } catch (e) { /* server briefly unreachable: keep playing what we have */ }
  }

  // ---- the preview in the app: every graphic in turn, over a blank picture, touching nothing ----
  async function runDemo() {
    document.body.classList.add('demo');
    let data;
    try { data = await (await fetch('/player-api/look' + location.search)).json(); } catch (e) { return; }
    const art = data.sample;
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    // Matching by genre: show a few of the kinds in turn.
    for (let round = 0; ; round++) {
      const look = data.looks[round % data.looks.length];
      latest = Object.assign({ overlayEveryMinutes: 0, notices: [], videoId: art || 'demo', countdown: null }, data, {
        look: look, title: data.sampleTitle || 'Your last stream', startedAt: Date.now() - 1800000, endsAt: Date.now() + 2400000,
        next: { kind: 'live', videoId: art, title: 'Friday night live', at: Date.now() + 2400000 }
      });
      showCard('comingUp', latest.title, look.name, art);
      dress();
      await wait(4200);
      hideCard(); await wait(2000);
      showBar(Date.now()); barUntil = Date.now() + 5000; await wait(5600);
      notices.push('Friday night live is now at 20:00'); await wait(4500); strapUntil = Date.now(); await wait(1200);
      latest.countdown = { at: Date.now() + 8000 }; await wait(4500); latest.countdown = null;
      showCard('liveWord', 'Friday night live', ''); await wait(3800);
    }
  }

  async function pollOverlay() {
    try {
      const state = await (await fetch('/player-api/overlay', { signal: AbortSignal.timeout(4000) })).json();
      latest = Object.assign({ overlayEveryMinutes: 0, videoId: null }, state);
      dress();
      for (const notice of state.notices) {
        if (!seenNotices.has(notice.id)) { seenNotices.add(notice.id); notices.push(notice.text); }
      }
    } catch (e) { /* server briefly unreachable */ }
  }

  // Sound starts off in the app's preview (so it never doubles up with OBS), and in a browser tab that
  // refuses to play it unasked. A click switches it on and off; OBS itself needs no click.
  let heard = false;
  if (preview) document.body.classList.add('preview');
  if (!demo && !overlay) {
    document.body.addEventListener('click', () => {
      player.muted = !player.muted;
      heard = !player.muted;
    });
  }

  // Inside the app, the monitor says where it is and takes the app's controls. It only ever moves
  // itself: the channel is changed by the app talking to the server.
  if (preview && window.parent !== window) {
    const allowed = ['localhost', '127.0.0.1'].map((name) => location.protocol + '//' + name + ':' + location.port);
    let host = null;
    const report = () => {
      if (!host) return;
      window.parent.postMessage({ from: 'monitor', videoId: videoId, title: latest ? latest.title : '', time: player.currentTime || 0,
        duration: player.duration || 0, paused: held, sound: heard, skips: (latest && latest.skips) || [] }, host);
    };
    window.addEventListener('message', (event) => {
      if (event.source !== window.parent || !allowed.includes(event.origin)) return;
      host = event.origin;
      const data = event.data || {};
      if (data.cmd === 'seek' && videoId) jumpTo(data.to);
      else if (data.cmd === 'pause') { held = true; player.pause(); }
      else if (data.cmd === 'play') { held = false; if (!cardUp) play(); }
      else if (data.cmd === 'next') { held = false; finished(); }
      else if (data.cmd === 'sound') { heard = !!data.on; player.muted = !heard; }
      report();
    });
    setInterval(report, 500);
  }

  if (demo) {
    runDemo();
  } else if (overlay) {
    cardUp = false;
    document.documentElement.classList.add('overlay');
    document.body.classList.add('overlay');
    setInterval(pollOverlay, 1000);
    pollOverlay();
  } else {
    setInterval(poll, 1000);
    poll();
    // Heartbeat: the stall watchdog relies on this to know the video is really advancing.
    setInterval(() => {
      if (!videoId || player.paused || player.ended || player.readyState < 3) return;
      post('progress', Math.floor(player.currentTime));
      skipWaiting();
      const duration = Math.floor(player.duration || 0);
      if (duration && durationSentFor !== videoId) { durationSentFor = videoId; post('duration', duration); }
    }, 1000);
  }
  setInterval(paint, 200);
})();
