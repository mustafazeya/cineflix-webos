// Short muted preview clips (the title's trailer) behind the Home hero and the details page.
//
// One YouTube player is kept loaded in a frame behind the screens and is handed the next video, so a clip starts about a second
// after you stop on a title instead of waiting for a player to load every time. While a clip plays, the still picture is hidden
// so the clip shows through the same shade and text. A clip is only ever shown once the hosted trailer page has said it is
// version 3 and the clip is playing muted; with an older copy of the page the previous way is used (a new frame per title).
(function () {
  'use strict';

  var MF = window.MF;
  var LENGTH = 24;          // seconds of clip
  var START_TRAILER = 6;    // a trailer opens with logos: skip a little
  var GIVE_UP_MS = 10000;   // no playing clip by then: remove it

  var token = 0;
  var timers = [];
  var engine = null;        // the one player: { box, frame, state: 'loading' | 'ready' | 'legacy', pending }
  var want = null;          // what is being waited for or played: { id (YouTube key), kind }
  var legacy = null;        // the previous way: { box, frame, host }

  function enabled() { return MF.settings.previews !== false && !!MF.settings.trailerPage; }

  function later(fn, ms) { var t = setTimeout(fn, ms); timers.push(t); return t; }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }

  function pick(list) {
    var vids = (list || []).filter(function (v) { return v.site === 'YouTube' && v.key; });
    return vids.filter(function (v) { return v.type === 'Trailer' && v.official; })[0] ||
      vids.filter(function (v) { return v.type === 'Trailer'; })[0] ||
      vids.filter(function (v) { return v.type === 'Teaser'; })[0] || null;
  }

  function findVideo(item) {
    if (item.videos && item.videos.results) return Promise.resolve(pick(item.videos.results));
    return MF.tmdb.videos(item.media_type, item.id).then(function (d) { return pick(d.results); }, function () { return null; });
  }

  function pageUrl(extra) {
    var page = MF.settings.trailerPage;
    return page + (page.indexOf('?') < 0 ? '?' : '&') + extra;
  }

  function startAt(video) { return video.type === 'Trailer' ? START_TRAILER : 0; }

  // ---- The one player ----

  function ensureEngine() {
    if (engine || !enabled()) return engine;
    var box = document.createElement('div');
    box.className = 'preview-box preview-engine';
    var frame = document.createElement('iframe');
    frame.tabIndex = -1;
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.src = pageUrl('preview=1&idle=1');
    box.appendChild(frame);
    // First in the page, so every screen (and its shade and text) is drawn over it.
    document.body.insertBefore(box, document.body.firstChild);
    engine = { box: box, frame: frame, state: 'loading', pending: null };
    return engine;
  }

  function post(msg) {
    msg.source = 'mf-app';
    try { engine.frame.contentWindow.postMessage(msg, '*'); } catch (e) { /* the frame is gone */ }
  }

  function dropEngine() {
    if (!engine) return;
    engine.frame.src = 'about:blank';
    if (engine.box.parentNode) engine.box.parentNode.removeChild(engine.box);
    engine = null;
  }

  function hideClip() {
    document.body.classList.remove('previewing');
    if (engine) engine.box.classList.remove('on');
  }

  function stopEngine() {
    // Only a clip that was really asked for is stopped: stopping an idle player leaves YouTube's pause symbol over the picture.
    var busy = !!want;
    want = null;
    hideClip();
    if (engine && engine.state === 'ready' && busy) post({ cmd: 'stop' });
    if (engine) engine.pending = null;
  }

  function send(video, kind) {
    var req = { cmd: 'load', key: video.key, start: startAt(video), len: LENGTH };
    want = { id: video.key, kind: kind };
    engine.box.className = 'preview-box preview-engine ' + (kind === 'details' ? 'details-preview' : 'hero-preview');
    if (engine.state === 'ready') post(req); else engine.pending = req;
    later(function () { if (want && !document.body.classList.contains('previewing')) stopEngine(); }, GIVE_UP_MS);
  }

  function finish() {
    hideClip();
    want = null;
    if (engine && engine.state === 'ready') post({ cmd: 'stop' });
  }

  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.source !== 'mf-trailer') return;
    if (engine && e.source === engine.frame.contentWindow) {
      if (d.type === 'ready') {
        if (d.version >= 3) {
          engine.state = 'ready';
          if (engine.pending) { var req = engine.pending; engine.pending = null; post(req); }
        } else {
          becomeLegacy();
        }
      } else if (d.type === 'error') {
        // An older page cannot start without a video and says so; a newer one only reports a video it could not play.
        if (engine.state !== 'ready') becomeLegacy(); else if (want && d.id === want.id) finish();
      } else if (d.type === 'state' && want && d.id === want.id) {
        if (d.state === 1 && d.muted && !document.body.classList.contains('previewing')) {
          engine.box.classList.add('on');
          document.body.classList.add('previewing');
          later(finish, LENGTH * 1000);
        }
        if (d.state === 0) finish();
      }
      return;
    }
    if (legacy && e.source === legacy.frame.contentWindow) legacyMessage(d);
  });

  // ---- The previous way, for a hosted page that is not version 3: a new frame in the host for every title ----

  var pendingLegacy = null;

  function becomeLegacy() {
    if (engine) engine.state = 'legacy';
    var again = pendingLegacy;
    pendingLegacy = null;
    if (again) legacyShow(again.host, again.video, again.opts);
  }

  function legacyRemove() {
    if (!legacy) return;
    legacy.frame.onload = null;
    legacy.frame.src = 'about:blank';
    if (legacy.box.parentNode) legacy.box.parentNode.removeChild(legacy.box);
    legacy.host.classList.remove('previewing-legacy');
    legacy = null;
  }

  function legacyShow(host, video, opts) {
    legacyRemove();
    var box = document.createElement('div');
    box.className = 'preview-box' + (opts.className ? ' ' + opts.className : '');
    var frame = document.createElement('iframe');
    frame.tabIndex = -1;
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.src = pageUrl('v=' + encodeURIComponent(video.key) + '&preview=1&start=' + startAt(video) + '&len=' + LENGTH);
    box.appendChild(frame);
    host.insertBefore(box, opts.before && opts.before.parentNode === host ? opts.before : host.firstChild);
    legacy = { box: box, frame: frame, host: host };
    later(function () { if (legacy && !legacy.box.classList.contains('on')) legacyRemove(); }, GIVE_UP_MS + 2000);
  }

  function legacyMessage(d) {
    if (d.type === 'error') { legacyRemove(); return; }
    if ((d.type === 'ready' || d.type === 'state') && !(d.version >= 2)) { legacyRemove(); return; }
    if (d.type === 'state' && d.state === 1 && d.muted && !legacy.box.classList.contains('on')) {
      legacy.box.classList.add('on');
      legacy.host.classList.add('previewing-legacy');
      later(function () { legacyRemove(); }, LENGTH * 1000);
    }
    if (d.type === 'state' && d.state === 0) legacyRemove();
  }

  MF.preview = {
    enabled: enabled,

    // Loads the player in the background, so the first clip starts at once.
    warm: function () { ensureEngine(); },

    // kind: 'hero' or 'details'. host: the screen part the clip belongs to (used by the fallback only).
    show: function (host, item, opts) {
      MF.preview.stop();
      var screen = host && host.closest && host.closest('.screen');
      if (!enabled() || !host || !item || !item.id || !item.media_type || (screen && !screen.classList.contains('active'))) return;
      opts = opts || {};
      var mine = token;
      later(function () {
        findVideo(item).then(function (video) {
          if (mine !== token || !video) return;
          var eng = ensureEngine();
          if (eng && eng.state !== 'legacy') { send(video, opts.kind || 'hero'); return; }
          legacyShow(host, video, opts);
        });
      }, opts.delay == null ? 500 : opts.delay);
    },

    // The player page is not needed while a video plays: it is removed (a TV with little memory feels it) and loads again when needed.
    release: function () {
      MF.preview.stop();
      dropEngine();
    },

    stop: function () {
      clearTimers();
      token++;
      pendingLegacy = null;
      stopEngine();
      legacyRemove();
    }
  };
})();
