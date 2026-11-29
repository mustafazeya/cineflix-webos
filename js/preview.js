// Short muted preview clips (the title's trailer) that play behind the Home hero and the details page.
// The clip runs in the hosted trailer page's preview mode. A preview is only ever shown once that page has said it is
// version 2 and is playing muted, so an older copy of the page, an error or a slow connection simply shows nothing.
(function () {
  'use strict';

  var MF = window.MF;
  var LENGTH = 20;          // seconds of clip
  var START_TRAILER = 8;    // a trailer opens with logos: skip a little
  var GIVE_UP_MS = 12000;   // no playing clip by then: remove it

  var token = 0;
  var box = null;
  var frame = null;
  var timers = [];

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

  function pageUrl(video) {
    var page = MF.settings.trailerPage;
    var start = video.type === 'Trailer' ? START_TRAILER : 0;
    return page + (page.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(video.key) + '&preview=1&start=' + start + '&len=' + LENGTH;
  }

  function remove() {
    clearTimers();
    token++;
    if (frame) { frame.onload = null; frame.src = 'about:blank'; }
    if (box && box.parentNode) box.parentNode.removeChild(box);
    if (box) box.host.classList.remove('previewing');
    box = null;
    frame = null;
  }

  // Fades the clip out, then removes it.
  function finish() {
    if (!box) return;
    var gone = box;
    gone.classList.remove('on');
    gone.host.classList.remove('previewing');
    later(function () { if (box === gone) remove(); }, 700);
  }

  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.source !== 'mf-trailer' || !frame || e.source !== frame.contentWindow) return;
    if (d.type === 'error') { remove(); return; }
    // A page without preview mode would play with sound: it never gets to show.
    if ((d.type === 'ready' || d.type === 'state') && !(d.version >= 2)) { remove(); return; }
    if (d.type === 'state' && d.state === 1 && d.muted && box && !box.classList.contains('on')) {
      box.classList.add('on');
      box.host.classList.add('previewing');
      later(finish, LENGTH * 1000);
    }
    if (d.type === 'state' && d.state === 0) finish();
  });

  MF.preview = {
    enabled: enabled,

    // host: the element the clip is drawn in (it must be positioned). item: a TMDB title with media_type and id.
    show: function (host, item, opts) {
      remove();
      var screen = host && host.closest && host.closest('.screen');
      if (!enabled() || !host || !item || !item.id || !item.media_type || (screen && !screen.classList.contains('active'))) return;
      opts = opts || {};
      var mine = token;
      later(function () {
        findVideo(item).then(function (video) {
          if (mine !== token || !video) return;
          box = document.createElement('div');
          box.className = 'preview-box' + (opts.className ? ' ' + opts.className : '');
          box.host = host;
          frame = document.createElement('iframe');
          frame.tabIndex = -1;
          // No autoplay permission is handed over, so even a page that ignored preview mode could not start with sound.
          frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
          frame.src = pageUrl(video);
          box.appendChild(frame);
          // Above the still picture, below the shade that keeps the text readable.
          host.insertBefore(box, opts.before && opts.before.parentNode === host ? opts.before : host.firstChild);
          later(function () { if (box && !box.classList.contains('on')) remove(); }, GIVE_UP_MS);
        });
      }, opts.delay == null ? 1800 : opts.delay);
    },

    stop: remove
  };
})();
