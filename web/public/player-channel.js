/* What the channel player does: follow the server, run the YouTube embed, and decide which graphics are up. */
(function () {
  const BAR_AFTER_START_MS = 1500, STRAP_GAP_MS = 900, ENDING_PROMO_MS = 60000;
  const $ = (id) => document.getElementById(id);
  const Look = window.OneEncodeLook;
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo'), overlay = params.has('overlay');
  let player = null, ready = false, playing = false;
  let seq = -1, videoId = null, paused = false, latest = null, pending = null;
  let durationSentFor = null, barUntil = 0, barDueAt = 0, lastBar = Date.now(), strapUntil = 0, strapFree = 0;
  let cardUp = true, card = null, cardShownAt = Date.now(), revealTimer = 0, logoVersion = null, promoFor = null, muted = false;
  const seenNotices = new Set(), notices = [];

  const calm = () => latest && latest.look.style.calmNights && new Date().getHours() < 6;
  const setting = (key) => latest.look.style[key];

  function post(type, value) {
    if (demo) return;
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

  /** Wipe from the card to the video, once YouTube's own opening controls have gone. */
  function revealVideo() {
    if (!cardUp || revealTimer) return;
    revealTimer = setTimeout(() => {
      revealTimer = 0;
      hideCard(() => {
        barDueAt = Date.now() + BAR_AFTER_START_MS;
        if (muted) { muted = false; player.unMute(); }
      });
    }, Math.max(5500, cardShownAt + (latest ? setting('cardSeconds') * 1000 : 0) - Date.now()));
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
      const seconds = Math.ceil(left / 1000);
      $('countdownTime').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
  }

  // ---- the video ----
  window.onYouTubeIframeAPIReady = function () {
    player = new YT.Player('player', {
      width: '100%', height: '100%',
      playerVars: { autoplay: 1, controls: 0, rel: 0, iv_load_policy: 3, disablekb: 1, fs: 0, playsinline: 1, origin: location.origin },
      events: {
        onReady: () => { ready = true; if (pending) { load(pending); pending = null; } },
        onStateChange: (e) => {
          playing = e.data === YT.PlayerState.PLAYING;
          if (playing) { revealVideo(); post('playing', 0); }
          else if (e.data === YT.PlayerState.ENDED) {
            const next = latest && latest.next;
            showCard('comingUp', next ? nameOf(next) : '', next ? artistOf(next) : '', next && next.videoId);
            post('ended', 0);
          }
        },
        onError: (e) => { showCard('standBy', 'We’ll be right back'); post('error', e.data); }
      }
    });
  };

  /** The marked stretch covering this moment, if any. */
  const skipAt = (seconds) => ((latest && latest.skips) || []).find((s) => seconds >= s.from - 1 && seconds < s.to - 2);
  let jumpedTo = null;

  function load(state) {
    muted = true;
    player.mute();
    const start = state.startSeconds || 0;
    const skip = skipAt(start);
    jumpedTo = null;
    player.loadVideoById({ videoId: state.videoId, startSeconds: skip ? skip.to : start });
  }

  /** Called each second of playback: get past a "starting soon" or break screen. */
  function skipWaiting() {
    if (cardUp) return;
    const skip = skipAt(player.getCurrentTime());
    if (!skip || jumpedTo === skip.to) return;
    jumpedTo = skip.to;
    if (player.getDuration() && skip.to >= player.getDuration() - 8) { post('ended', 0); return; }
    showCard('continuing', nameOf(latest), artistOf(latest), videoId);
    setTimeout(() => {
      muted = true;
      player.mute();
      player.loadVideoById({ videoId: videoId, startSeconds: skip.to });
    }, 900);
  }

  async function poll() {
    try {
      const res = await fetch('/player-api/state', { signal: AbortSignal.timeout(4000) });
      const state = await res.json();
      latest = state;
      dress();
      for (const notice of state.notices) {
        if (!seenNotices.has(notice.id)) { seenNotices.add(notice.id); notices.push(notice.text); }
      }
      if (!state.videoId) {
        if (videoId && ready) player.stopVideo();
        videoId = null; seq = state.seq; playing = false;
        if (state.hold && state.hold.kind === 'live') showCard('liveWord', state.hold.title, '');
        else if (state.hold) showCard('liveShortly', state.hold.title, 'Stay with us');
        else showCard('standBy', 'Programmes will continue shortly');
        return;
      }
      // A new sequence number always means (re)load, even when it's the same video again.
      if (state.seq !== seq || state.videoId !== videoId) {
        seq = state.seq; videoId = state.videoId; durationSentFor = null;
        showCard(state.startSeconds > 30 ? 'continuing' : 'comingUp', nameOf(state), artistOf(state) || state.publishedText, state.videoId);
        if (ready) load(state); else pending = state;
      }
      if (!ready) return;
      if (state.paused && !paused) { paused = true; player.pauseVideo(); }
      else if (!state.paused && paused) { paused = false; player.playVideo(); }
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

  if (demo) {
    runDemo();
  } else if (overlay) {
    cardUp = false;
    document.documentElement.classList.add('overlay');
    document.body.classList.add('overlay');
    setInterval(pollOverlay, 1000);
    pollOverlay();
  } else {
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(script);
    setInterval(poll, 1000);
    poll();
    // Heartbeat: the stall watchdog relies on this to know the video is really advancing.
    setInterval(() => {
      if (!ready || !player.getPlayerState || player.getPlayerState() !== 1) return;
      revealVideo(); // covers a video that carried on playing underneath a card
      post('progress', Math.floor(player.getCurrentTime()));
      skipWaiting();
      const duration = Math.floor(player.getDuration() || 0);
      if (duration && durationSentFor !== videoId) { durationSentFor = videoId; post('duration', duration); }
    }, 1000);
  }
  setInterval(paint, 200);
})();
