// Skip intro and skip recap. The start and end of the opening credits and of the "previously on" recap come from TheIntroDB
// (public timestamps for TMDB titles). Nothing is sent but the title's TMDB number and the season and episode.
(function () {
  'use strict';

  var MF = window.MF;
  var BASE = 'https://api.theintrodb.org/v4/media';
  var TIMEOUT = 6000;
  var EMPTY = { intro: [], recap: [] };
  var cache = {};

  // Segments in seconds. A missing start means the segment begins at the very start. Empty or tiny ones are noise.
  function segments(list) {
    return (list || []).map(function (s) {
      return { start: s.start_ms == null ? 0 : s.start_ms / 1000, end: s.end_ms == null ? null : s.end_ms / 1000 };
    }).filter(function (s) { return s.end != null && s.end - s.start >= 3; });
  }

  MF.intro = {
    // Resolves to { intro: [{start, end}], recap: [...] }, empty when nothing is known (or the request fails).
    get: function (type, id, season, episode) {
      if (!id || (type !== 'movie' && !(season && episode))) return Promise.resolve(EMPTY);
      var key = type + ':' + id + ':' + (season || 0) + ':' + (episode || 0);
      if (cache[key]) return cache[key];
      var url = BASE + '?tmdb_id=' + encodeURIComponent(id) + '&type=' + (type === 'movie' ? 'movie' : 'tv') + (type === 'movie' ? '' : '&season=' + season + '&episode=' + episode);
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT);
      var p = fetch(url, { signal: ctrl ? ctrl.signal : undefined }).then(function (res) {
        clearTimeout(timer);
        return res.ok ? res.json() : null;
      }).then(function (d) {
        return d ? { intro: segments(d.intro), recap: segments(d.recap) } : EMPTY;
      }, function () { clearTimeout(timer); delete cache[key]; return EMPTY; });
      cache[key] = p;
      return p;
    }
  };
})();
