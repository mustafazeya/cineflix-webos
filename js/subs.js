(function () {
  'use strict';

  // Subtitle search for the title being played (SubDL). Subtitles are drawn by CineFlix on top of the
  // player and only ever follow the REAL video clock: the native player's, or the page player's when
  // the page uses makeflix-page-bridge.js. With no clock they stay hidden instead of guessing, so they
  // can never keep running while the video is paused, stopped or somewhere else.
  var MF = window.MF;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { return MF.ui.el(tag, cls, text); }

  // ---------- settings ----------

  function apiBase() { return (MF.settings.subsApiBase || 'https://api.subdl.com').replace(/\/+$/, ''); }
  function dlBase() { return (MF.settings.subsDlBase || 'https://dl.subdl.com').replace(/\/+$/, ''); }
  function enabled() { return !!(MF.settings.subdlKey && MF.settings.subdlKey.trim()); }
  function langList() {
    var list = String(MF.settings.subLangs || 'EN').toUpperCase().split(/[,\s]+/).filter(Boolean);
    return list.length ? list : ['EN'];
  }

  // ---------- parsing ----------

  // Most subtitle files are UTF-8; older ones use a legacy code page that depends on the language.
  var LEGACY = { AR: 'windows-1256', FA: 'windows-1256', UR: 'windows-1256', TR: 'windows-1254', RU: 'windows-1251',
    UK: 'windows-1251', BG: 'windows-1251', EL: 'windows-1253', HE: 'windows-1255', PL: 'windows-1250', CS: 'windows-1250',
    SK: 'windows-1250', HU: 'windows-1250', RO: 'windows-1250', HR: 'windows-1250', SL: 'windows-1250' };

  function decode(bytes, lang) {
    var text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) {
      try { text = new TextDecoder(LEGACY[lang] || 'windows-1252').decode(bytes); } catch (e2) {
        var s = '';
        for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        text = s;
      }
    }
    return text.replace(/^\uFEFF/, '');
  }

  function parseTime(s) {
    var m = String(s).trim().match(/^(?:(\d+):)?(\d+):(\d+)[,.](\d+)/);
    if (!m) return null;
    var ms = (m[4] + '00').slice(0, 3);
    return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]) + Number(ms) / 1000;
  }

  // Advanced SubStation Alpha (.ass / .ssa). Bilingual files carry Chinese, Japanese or Korean lines next to the English ones in the
  // same event, so for any other language the lines with such characters are dropped.
  var CJK = /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/;

  function parseAss(text, lang) {
    var keepCjk = /^(ZH|JA|KO)/i.test(String(lang || ''));
    var fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    var inEvents = false;
    var cues = [];
    var seen = {};
    text.replace(/\r/g, '').split('\n').forEach(function (line) {
      var head = /^\s*\[([^\]]+)\]/.exec(line);
      if (head) { inEvents = /^events$/i.test(head[1]); return; }
      if (!inEvents) return;
      var f = /^\s*Format\s*:\s*(.*)$/i.exec(line);
      if (f) { fields = f[1].split(',').map(function (x) { return x.trim().toLowerCase(); }); return; }
      var d = /^\s*Dialogue\s*:\s*(.*)$/i.exec(line);
      if (!d) return;
      var parts = d[1].split(',');
      var n = fields.length;
      if (parts.length < n) return;
      var row = {};
      for (var i = 0; i < n - 1; i++) row[fields[i]] = parts[i];
      row[fields[n - 1]] = parts.slice(n - 1).join(',');
      var start = parseTime(row.start);
      var end = parseTime(row.end);
      var body = row.text || '';
      if (start === null || end === null || end <= start || /\{[^}]*\\p[1-9][^}]*\}/.test(body)) return;
      var lines = body.replace(/\{[^}]*\}/g, '').replace(/\\h/g, ' ').split(/\\N|\\n/i)
        .map(function (l) { return l.trim(); })
        .filter(function (l) { return l && (keepCjk || !CJK.test(l)); });
      if (!lines.length) return;
      var clean = lines.join('\n');
      var key = start + '|' + end + '|' + clean;
      if (seen[key]) return;
      seen[key] = true;
      cues.push({ start: start, end: end, text: clean });
    });
    cues.sort(function (a, b) { return a.start - b.start; });
    return cues;
  }

  // Works for SRT, WebVTT and ASS. Keeps italics, drops every other tag and ASS-style {...} codes.
  function parseCues(text, lang) {
    if (/\[events\]/i.test(text)) return parseAss(text, lang);
    var cues = [];
    var blocks = text.replace(/\r/g, '').split(/\n{2,}/);
    blocks.forEach(function (block) {
      var lines = block.split('\n');
      var i = 0;
      while (i < lines.length && lines[i].indexOf('-->') < 0) i++;
      if (i >= lines.length) return;
      var parts = lines[i].split('-->');
      var start = parseTime(parts[0]);
      var end = parseTime(parts[1]);
      if (start === null || end === null || end <= start) return;
      var body = lines.slice(i + 1).join('\n')
        .replace(/\{[^}]*\}/g, '')
        .replace(/<(?!\/?i>)[^>]*>/gi, '')
        .trim();
      if (body) cues.push({ start: start, end: end, text: body });
    });
    cues.sort(function (a, b) { return a.start - b.start; });
    return cues;
  }

  function findCue(cues, t) {
    var lo = 0;
    var hi = cues.length - 1;
    var idx = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    for (var k = idx; k >= 0 && k > idx - 4; k--) if (cues[k].end > t) return cues[k];
    return null;
  }

  // ---------- SubDL ----------

  function qs(params) {
    return Object.keys(params).filter(function (k) { return params[k] !== undefined && params[k] !== ''; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
  }

  // Saved links and MEGA files have no TMDB id: they are searched by a name taken from the file name, which the user can edit.
  function isTv(ctx) { return ctx.custom ? ctx.kind === 'tv' : ctx.type === 'tv'; }

  var JUNK = /\b(?:480p|576p|720p|1080p|2160p|4k|uhd|bluray|blu-ray|brrip|bdrip|webrip|web-dl|webdl|hdtv|dvdrip|hdrip|x264|x265|h264|h265|hevc|aac|ac3|dts|remux|proper|repack)\b/i;

  // "Show.Name.S02E05.1080p.WEB-DL.mkv" -> { query: 'Show Name', kind: 'tv', season: 2, episode: 5 }
  function guess(name) {
    var text = String(name || '').replace(/\.[A-Za-z0-9]{2,4}$/, '').replace(/[._]+/g, ' ');
    var kind = 'movie', season = 0, episode = 0, cuts = [], m;
    var patterns = [/\bs(\d{1,2})\s*[ -]?\s*e(?:p)?\s*(\d{1,3})\b/i, /\b(\d{1,2})x(\d{2,3})\b/i, /season\s*(\d{1,2})\D{1,14}?episode\s*(\d{1,3})/i];
    for (var i = 0; i < patterns.length && kind === 'movie'; i++) {
      if ((m = patterns[i].exec(text))) { season = Number(m[1]); episode = Number(m[2]); kind = 'tv'; cuts.push(m.index); }
    }
    if (kind === 'movie' && (m = /\bep(?:isode)?\s*(\d{1,3})\b/i.exec(text))) { season = 1; episode = Number(m[1]); kind = 'tv'; cuts.push(m.index); }
    if ((m = /\b(?:19|20)\d{2}\b/.exec(text)) && m.index > 2) cuts.push(m.index);
    if ((m = JUNK.exec(text))) cuts.push(m.index);
    var end = cuts.length ? Math.min.apply(null, cuts) : text.length;
    var query = text.slice(0, end).replace(/[\[(][^\])]*[\])]/g, ' ').replace(/[\s\-\u2013:|]+$/, '').replace(/\s+S\d{1,2}$/i, '').replace(/\s+/g, ' ').trim();
    if (!query) query = text.replace(/\s+/g, ' ').trim().slice(0, 60);
    return { query: query, kind: kind, season: season, episode: episode };
  }

  // A result is a season pack when SubDL says so, or when it is not for a range that includes this episode.
  function isPack(s, ctx) {
    if (s.full_season) return true;
    var from = Number(s.episode_from);
    var to = Number(s.episode_end);
    if (from > 0 && to >= from) return !(ctx.episode >= from && ctx.episode <= to);
    return s.episode == null;
  }

  // Finds the file for one episode inside a zip, trying the common naming styles. Null when none matches.
  function episodeFile(names, files, season, episode) {
    var S = '0*' + season;
    var E = '0*' + episode;
    var patterns = [
      new RegExp('s' + S + '[ ._-]*e(?:p|pisode)?[ ._-]*' + E + '(?!\\d)', 'i'),
      new RegExp('(?:^|[^\\d])' + S + '[x.]' + E + '(?!\\d)', 'i'),
      new RegExp('season[ ._-]*' + S + '\\D.*episode[ ._-]*' + E + '(?!\\d)', 'i'),
      new RegExp('(?:^|[^a-z0-9])e(?:p|pisode)?[ ._-]*' + E + '(?!\\d)', 'i'),
      new RegExp('^[^a-z0-9]*' + E + '(?!\\d)', 'i')
    ];
    for (var i = 0; i < patterns.length; i++) {
      var hits = names.filter(function (n) { return patterns[i].test(n.replace(/^.*[\\/]/, '').replace(/(\.(srt|vtt|ass|ssa))+$/i, '')); });
      if (hits.length) {
        hits.sort(function (a, b) { return files[b].length - files[a].length; });
        return hits[0];
      }
    }
    return null;
  }

  function searchOnce(ctx, languages, byName) {
    var q = { api_key: MF.settings.subdlKey.trim(), languages: languages.join(','), subs_per_page: 30 };
    if (ctx.custom) { q.film_name = ctx.query; q.type = ctx.kind; }
    else if (byName) { q.film_name = ctx.title; q.type = ctx.type; }
    else { q.tmdb_id = ctx.id; q.type = ctx.type; }
    // No full_season filter: most episodes only exist inside season packs, which are picked apart on download.
    if (isTv(ctx)) { q.season_number = ctx.season; q.episode_number = ctx.episode; }
    return fetch(apiBase() + '/api/v1/subtitles?' + qs(q), { headers: { Accept: 'application/json' } }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (json) {
        if (json && json.status === false) {
          var msg = json.error || '';
          if (res.status === 401 || res.status === 403 || /api.?key|unauthor|invalid|forbidden/i.test(msg)) {
            throw new Error('SubDL did not accept your API key. Check it in Settings.');
          }
          return { subtitles: [] };
        }
        if (!res.ok || !json) throw new Error('Subtitle search failed (' + res.status + ')');
        return json;
      });
    }).then(function (json) {
      var seen = {};
      var out = [];
      (json.subtitles || []).forEach(function (s) {
        if (!s.url || seen[s.url]) return;
        seen[s.url] = true;
        out.push({
          name: s.release_name || s.name || 'Subtitle',
          lang: String(s.language || s.lang || '').toUpperCase(),
          hi: !!s.hi,
          // SubDL appends the API key to download links; downloads work without it, so drop it.
          url: String(s.url).replace(/([?&])api_key=[^&]*&?/, '$1').replace(/[?&]$/, ''),
          author: s.author || '',
          pack: isTv(ctx) && isPack(s, ctx)
        });
      });
      return out;
    });
  }

  // Preferred language first; regular subtitles before hearing-impaired ones.
  // Subtitles made for this exact episode come before season packs.
  function rank(out) {
    var order = langList();
    out.forEach(function (o, i) { o._i = i; o._l = order.indexOf(o.lang) < 0 ? 99 : order.indexOf(o.lang); });
    out.sort(function (a, b) { return a._l - b._l || (a.pack ? 1 : 0) - (b.pack ? 1 : 0) || (a.hi ? 1 : 0) - (b.hi ? 1 : 0) || a._i - b._i; });
    return out;
  }

  // The TMDB number finds nothing for some series (SubDL files them under another id), so when it gives no subtitle made for this
  // exact episode, the show's name is searched as well and the results are merged.
  function search(ctx, languages) {
    return searchOnce(ctx, languages, false).then(function (first) {
      var exact = first.filter(function (o) { return !o.pack; });
      if (!isTv(ctx) || ctx.custom || !ctx.title || exact.length) return rank(first);
      return searchOnce(ctx, languages, true).then(function (second) {
        var seen = {};
        var merged = [];
        first.concat(second).forEach(function (o) { if (!seen[o.url]) { seen[o.url] = true; merged.push(o); } });
        return rank(merged);
      }, function () { return rank(first); });
    });
  }

  // ---------- checking a file against the video ----------
  // Different releases of one episode differ in length (another cut, or a frame rate of 23.976 against 25), so a file can be
  // several percent off however it is nudged. When the video's real length is known the file's last line is compared with it.
  var FPS_SCALES = [0.999, 0.96, 0.95904];

  function lastEnd(cues) { return cues.reduce(function (m, c) { return c.end > m ? c.end : m; }, 0); }

  // { kind: 'ok' } | { kind: 'stretch', k } | { kind: 'long', excess } | { kind: 'short' }
  function verdict(cues, duration) {
    var last = lastEnd(cues);
    var D = Number(duration) || 0;
    if (D < 600 || !cues.length) return { kind: 'ok' };
    // A small excess is another cut or the end credits, not a frame-rate change: squashing the timing by 4% for it would make things worse.
    if (last <= D * 1.015 + 3) return (D >= 1200 && last < 0.45 * D) ? { kind: 'short' } : { kind: 'ok' };
    for (var i = 0; i < FPS_SCALES.length; i++) {
      var k = FPS_SCALES[i];
      if (last * k <= D + 3 && last * k >= 0.95 * D) return { kind: 'stretch', k: k };
    }
    return { kind: 'long', excess: last - D };
  }

  function scaleCues(cues, k) {
    if (k === 1) return cues;
    return cues.map(function (c) { return { start: c.start * k, end: c.end * k, text: c.text }; });
  }

  // Two points of the episode where the delay was set (position, delay). A line that is early at the start and late near the end
  // (a different cut or frame rate) needs a scale as well as a delay: the delay is taken to change in a straight line between them.
  // Returns { scale, offset } for the new timing, or null when the points are too close, too alike or too far apart.
  function driftFix(t1, o1, t2, o2, scale) {
    var m = (o2 - o1) / (t2 - t1);
    if (t2 - t1 < 300 || Math.abs(o2 - o1) < 0.3 || Math.abs(m) > 0.1) return null;
    return { scale: scale / (1 + m), offset: Math.round(((o1 - m * t1) / (1 + m)) * 10) / 10 };
  }

  function download(item, ctx) {
    return fetch(dlBase() + item.url).then(function (res) {
      if (!res.ok) throw new Error(res.status === 429 ? 'SubDL download limit reached for today' : 'Download failed (' + res.status + ')');
      return res.arrayBuffer();
    }).then(function (buf) {
      var u8 = new Uint8Array(buf);
      var text;
      if (u8[0] === 0x50 && u8[1] === 0x4B) {
        if (!window.fflate) throw new Error('Zip support is missing');
        var files = window.fflate.unzipSync(u8);
        var names = Object.keys(files).filter(function (n) { return /\.(srt|vtt|ass|ssa)$/i.test(n); });
        if (!names.length) throw new Error('No subtitle file inside the download');
        names.sort(function (a, b) { return files[b].length - files[a].length; });
        var pick = names[0];
        if (isTv(ctx) && names.length > 1) {
          // Packs hold several episodes: take the file for this one, never a different episode.
          pick = episodeFile(names, files, ctx.season, ctx.episode);
          if (!pick) {
            if (item.pack) throw new Error('This pack has no file for episode ' + ctx.episode + '. Try another result.');
            pick = names[0];
          }
        }
        text = decode(files[pick], item.lang);
      } else {
        text = decode(u8, item.lang);
      }
      var cues = parseCues(text, item.lang);
      if (!cues.length) throw new Error('This subtitle file is empty or not supported');
      return { text: text, cues: cues };
    });
  }

  // ---------- remembered choice per title ----------

  var STORE = 'mfc.subs';

  function titleKey(ctx) {
    return ctx.type + ':' + ctx.id + (isTv(ctx) ? ':' + ctx.season + ':' + ctx.episode : '');
  }
  function readAll() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } }
  function writeAll(all) {
    try { localStorage.setItem(STORE, JSON.stringify(all)); } catch (e) { /* storage full */ }
  }
  function remember(ctx, entry) {
    var all = readAll();
    all[titleKey(ctx)] = Object.assign({ at: Date.now() }, entry);
    var keys = Object.keys(all).sort(function (a, b) { return all[b].at - all[a].at; });
    keys.slice(12).forEach(function (k) { delete all[k]; });
    writeAll(all);
  }
  // Subtitles come on by themselves for every movie and series (until turned off for that title; for a series, off covers all its episodes).
  var SHOW_STORE = 'mfc.subs.shows';
  function showKey(ctx) { return !ctx.custom ? ctx.type + ':' + ctx.id : ''; }
  function showWanted(ctx) {
    var k = showKey(ctx);
    if (!k) return false;
    var all = {};
    try { all = JSON.parse(localStorage.getItem(SHOW_STORE)) || {}; } catch (e) { all = {}; }
    // On unless the viewer turned subtitles off for this movie or series.
    return all[k] === undefined || all[k] > 0;
  }
  function setShowWanted(ctx, on) {
    var k = showKey(ctx);
    if (!k) return;
    var all = {};
    try { all = JSON.parse(localStorage.getItem(SHOW_STORE)) || {}; } catch (e) { all = {}; }
    all[k] = on ? Date.now() : -Date.now();
    var keys = Object.keys(all).sort(function (a, b) { return Math.abs(all[b]) - Math.abs(all[a]); });
    keys.slice(200).forEach(function (x) { delete all[x]; });
    try { localStorage.setItem(SHOW_STORE, JSON.stringify(all)); } catch (e) { /* storage full */ }
  }
  function forget(ctx) {
    var all = readAll();
    delete all[titleKey(ctx)];
    writeAll(all);
  }

  // ---------- state and clock ----------

  var cur = null;                       // context of the open player
  var track = { cues: [], base: [], name: '', lang: '', text: '', offset: 0, scale: 1, manual: false };
  var bridge = { seen: false, pos: 0, at: 0, paused: true };
  var panelOpen = false;
  var quiet = false;                    // choosing a file with the panel closed (subtitles carried over to the next episode)
  var autoTimer = null;
  function live() { return panelOpen || quiet; }
  var searchLang = 'ALL';
  var searchToken = 0;
  var autoFocusResult = false;
  var tickTimer = null;
  var lastShown = null;

  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }

  // How long after the last report the clock may keep advancing on its own. The page reports a few times
  // a second while playing, so silence means paused, stalled, buffering or closed: stop right there.
  var MAX_COAST = 1.0;

  // Returns the video position in seconds, or null when the real position is unknown.
  function clockTime(ctx) {
    if (ctx.mode === 'native') return ctx.currentTime;
    if (!bridge.seen) return null;
    var elapsed = (now() - bridge.at) / 1000;
    return bridge.pos + (bridge.paused ? 0 : Math.min(elapsed, MAX_COAST));
  }

  // Builds the subtitle rows (same markup as the CSS in css/app.css expects) in any document.
  function fillLayer(layer, cue) {
    var doc = layer.ownerDocument;
    layer.innerHTML = '';
    if (!cue) return;
    cue.text.split('\n').forEach(function (line) {
      var row = doc.createElement('div');
      row.className = 'subs-line';
      var italic = false;
      line.split(/(<\/?i>)/i).forEach(function (part) {
        if (/^<i>$/i.test(part)) { italic = true; return; }
        if (/^<\/i>$/i.test(part)) { italic = false; return; }
        if (!part) return;
        var span = doc.createElement('span');
        if (italic) span.className = 'subs-i';
        span.textContent = part;
        row.appendChild(span);
      });
      layer.appendChild(row);
    });
  }

  function renderCue(cue) {
    var key = cue ? cue.text : null;
    if (key === lastShown) return;
    lastShown = key;
    fillLayer($('subs-layer'), cue);
    if (pageLayer) fillLayer(pageLayer.el, cue);
  }

  function tick() {
    var ctx = MF.player && MF.player.context && MF.player.context();
    if (!ctx || !track.cues.length) { renderCue(null); return; }
    var t = clockTime(ctx);
    renderCue(t === null ? null : findCue(track.cues, t + track.offset));
  }

  function startTicking() {
    if (!tickTimer) tickTimer = setInterval(tick, 100);
  }

  // ---------- applying / clearing ----------

  function apply(ctx, parsed, name, lang, offset, scale) {
    track = { cues: scaleCues(parsed.cues, scale || 1), base: parsed.cues, name: name, lang: lang, text: parsed.text, offset: offset || 0, scale: scale || 1, manual: false };
    lastShown = undefined;
    startTicking();
    tick();
  }

  // ---------- fullscreen ----------
  // The overlay lives in the app, and a fullscreen video is drawn over it. While the page is fullscreen, the same overlay (same CSS, same
  // font, same text) is built inside the page's fullscreen element, so it looks exactly like normal mode. If the fullscreen element
  // is the <video> itself it cannot hold children; then the cues go on the video's own text track, styled to match as far as a
  // text track allows.

  var pageLayer = null;                 // { el, host }
  var pageTT = null;                    // { video, tt, key }

  // The same rules as .subs-layer / .subs-line in css/app.css, plus Inter as a data URL, since the page cannot load the app's font files.
  function ensurePageStyle(doc) {
    if (doc.getElementById('cf-sub-style')) return;
    var face = window.MF_CUE_FONT
      ? "@font-face { font-family: 'CineFlix Inter'; font-weight: 600; src: url(" + window.MF_CUE_FONT + ") format('woff2'); } "
      : '';
    var font = "'CineFlix Inter', Inter, 'LG Smart UI', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
    var st = doc.createElement('style');
    st.id = 'cf-sub-style';
    st.textContent = face +
      '#cf-sub-layer { position: absolute; left: 160px; right: 160px; bottom: 110px; z-index: 2147483647; text-align: center; pointer-events: none; ' +
        'font-family: ' + font + '; font-size: 24px; font-weight: 400; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; } ' +
      '#cf-sub-layer .subs-line { margin-top: 6px; } ' +
      '#cf-sub-layer .subs-line span { display: inline; padding: 3px 14px; border-radius: 6px; background: rgba(0, 0, 0, .72); color: #fff; ' +
        'font-size: 46px; font-weight: 600; line-height: 1.5; -webkit-box-decoration-break: clone; box-decoration-break: clone; text-shadow: 0 2px 6px rgba(0, 0, 0, .8); } ' +
      '#cf-sub-layer .subs-i { font-style: italic; } ' +
      'video::cue { color: #fff; background-color: rgba(0, 0, 0, .72); font-family: ' + font + '; font-weight: 600; font-size: 4.26vh; line-height: 1.5; text-shadow: 0 2px 6px rgba(0, 0, 0, .8); }';
    (doc.head || doc.documentElement).appendChild(st);
  }

  function removePageLayer() {
    if (!pageLayer) return;
    try { if (pageLayer.el.parentNode) pageLayer.el.parentNode.removeChild(pageLayer.el); } catch (e) { /* page gone */ }
    pageLayer = null;
  }

  function removePageTrack() {
    if (!pageTT) return;
    try { pageTT.tt.mode = 'disabled'; } catch (e) { /* page gone */ }
    pageTT = null;
  }

  function cueMarkup(text) {
    return text.replace(/&/g, '&amp;').replace(/<(?!\/?i>)/gi, '&lt;');
  }

  function useTextTrack(video, key) {
    if (pageTT && pageTT.video === video && pageTT.key === key) {
      if (pageTT.tt.mode !== 'showing') pageTT.tt.mode = 'showing';
      return;
    }
    removePageTrack();
    try {
      var doc = video.ownerDocument;
      // A video cannot lose a text track once added, so each video keeps one CineFlix track that is refilled when needed.
      var tt = video.__cfTrack;
      if (!tt) {
        tt = video.addTextTrack('subtitles', 'CineFlix', (track.lang || 'en').toLowerCase());
        video.__cfTrack = tt;
      }
      if (video.__cfTrackKey !== key) {
        var Cue = (doc.defaultView && doc.defaultView.VTTCue) || window.VTTCue;
        tt.mode = 'hidden';
        while (tt.cues && tt.cues.length) tt.removeCue(tt.cues[0]);
        track.cues.forEach(function (c) {
          // The overlay shows a cue when videoTime + offset is inside it, so the cue sits at start - offset.
          var start = c.start - track.offset;
          var end = c.end - track.offset;
          if (end <= 0) return;
          var cue = new Cue(Math.max(0, start), end, cueMarkup(c.text));
          cue.align = 'center';
          cue.size = 83;                // the overlay leaves 160px on each side of 1920px
          cue.line = -2;                // sits a little above the bottom edge, like the overlay
          tt.addCue(cue);
        });
        video.__cfTrackKey = key;
      }
      tt.mode = 'showing';
      ensurePageStyle(doc);
      pageTT = { video: video, tt: tt, key: key };
    } catch (e) { pageTT = null; }
  }

  // host: { doc, el } for the page's fullscreen element, or null when the page is not fullscreen.
  function pageFullscreenSync(video, host) {
    if (!host || !track.cues.length) { removePageLayer(); removePageTrack(); return; }
    if (host.el.tagName === 'VIDEO') {
      removePageLayer();
      if (video) useTextTrack(video, [track.name, track.lang, track.offset, track.cues.length].join('|'));
      return;
    }
    removePageTrack();
    if (pageLayer && pageLayer.host === host.el && pageLayer.el.parentNode === host.el) return;
    removePageLayer();
    ensurePageStyle(host.doc);
    var layer = host.doc.createElement('div');
    layer.id = 'cf-sub-layer';
    host.el.appendChild(layer);
    pageLayer = { el: layer, host: host.el };
    lastShown = undefined;
    tick();
  }

  function clearTrack() {
    removePageLayer();
    removePageTrack();
    track = { cues: [], base: [], name: '', lang: '', text: '', offset: 0, scale: 1, manual: false };
    lastShown = undefined;
    renderCue(null);
  }

  function setOffset(delta) {
    track.offset = Math.round((track.offset + delta) * 10) / 10;
    track.manual = true;
    if (cur && track.cues.length) remember(cur, { name: track.name, lang: track.lang, text: track.text, offset: track.offset, scale: track.scale });
    lastShown = undefined;
    tick();
  }

  // ---------- panel ----------

  function fmtOffset(o) { return (o > 0 ? '+' : '') + o.toFixed(1) + 's'; }

  function chip(label, onClick, active) {
    var b = el('button', 'chip focusable' + (active ? ' active' : ''), label);
    b.addEventListener('click', onClick);
    return b;
  }

  function focusIn(box, selector) {
    var target = box.querySelector(selector) || box.querySelector('.focusable');
    if (target) MF.nav.focus(target);
  }

  function renderPanel(keepFocus) {
    var box = $('subs-box');
    var ctx = MF.player.context();
    var focusedKey = keepFocus && MF.nav.current() && MF.nav.current().getAttribute('data-k');
    box.innerHTML = '';
    box.classList.toggle('has-query', !!(cur && cur.custom));
    box.appendChild(el('div', 'modal-title', 'Subtitles'));
    box.appendChild(el('div', 'modal-sub', ctx ? ctx.title : ''));

    if (cur && cur.custom) {
      var qrow = el('div', 'subs-query');
      qrow.appendChild(el('span', 'subs-query-label', 'Search for'));
      var qin = el('input', 'focusable subs-query-input');
      qin.id = 'subs-query';
      qin.type = 'text';
      qin.value = cur.query || '';
      qin.setAttribute('autocomplete', 'off');
      qin.setAttribute('spellcheck', 'false');
      qrow.appendChild(qin);
      box.appendChild(qrow);
    }

    var controls = el('div', 'subs-controls');
    var langs = ['ALL'].concat(langList());
    var langChip = chip('Language: ' + (searchLang === 'ALL' ? langList().join(', ') : searchLang), function () {
      searchLang = langs[(langs.indexOf(searchLang) + 1) % langs.length];
      runSearch(true);
    });
    langChip.setAttribute('data-k', 'lang');
    controls.appendChild(langChip);
    if (track.cues.length) {
      var off = chip('Turn off', function () {
        clearTrack();
        if (cur) { forget(cur); setShowWanted(cur, false); }
        MF.ui.toast('Subtitles off');
        closePanel(true);
      });
      off.setAttribute('data-k', 'off');
      controls.appendChild(off);
      [[-0.5, '-0.5s'], [0.5, '+0.5s']].forEach(function (d) {
        var c = chip(d[1], function () { setOffset(d[0]); renderPanel(true); });
        c.setAttribute('data-k', 'd' + d[0]);
        controls.appendChild(c);
      });
    }
    box.appendChild(controls);
    if (track.cues.length) {
      box.appendChild(el('div', 'subs-now', track.lang + ' \u00B7 ' + track.name + (track.offset ? ' \u00B7 ' + fmtOffset(track.offset) : '')));
    }

    var list = el('div', 'subs-list scroller');
    list.id = 'subs-list';
    box.appendChild(list);
    focusIn(box, focusedKey ? '[data-k="' + focusedKey + '"]' : '.subs-item');
  }

  function fillResults(items, message) {
    var list = $('subs-list');
    if (!list) return;
    list.innerHTML = '';
    if (message) list.appendChild(el('div', 'subs-msg', message));
    // The one in use is not offered again.
    var others = items.filter(function (it) { return !(track.cues.length && it.name === track.name && it.lang === track.lang); });
    if (others.length && track.cues.length && !message) list.appendChild(el('div', 'subs-head', 'Other subtitles'));
    others.forEach(function (it) {
      var b = el('button', 'picker-item subs-item focusable');
      b.appendChild(el('span', 'subs-lang', it.lang));
      var text = el('span', 'picker-text');
      text.appendChild(el('span', 'picker-label', it.name + (it.hi ? '  (HI)' : '')));
      b.appendChild(text);
      b.addEventListener('click', function () { choose(it); });
      list.appendChild(b);
    });
    // On first open, land on the first result; afterwards leave focus on the control being used.
    var first = list.querySelector('.subs-item');
    if (first && autoFocusResult) {
      autoFocusResult = false;
      MF.nav.focus(first);
    }
  }

  // auto: pick the best file by itself (what happens when subtitles are turned on); otherwise just list the choices.
  function runSearch(auto) {
    var token = ++searchToken;
    renderPanel(true);
    fillResults([], auto ? 'Finding subtitles...' : 'Searching...');
    var ctx = cur;
    var languages = searchLang === 'ALL' ? langList() : [searchLang];
    search(ctx, languages).then(function (items) {
      if (token !== searchToken || !panelOpen) return;
      if (!items.length) { fillResults([], 'No subtitles found.'); return; }
      if (auto) bestMatch(items); else fillResults(items, '');
    }, function (err) {
      if (token !== searchToken || !panelOpen) return;
      fillResults([], err.message || 'Search failed');
    });
  }

  // Turns subtitles on by itself for an episode of a series that has them on: waits until the video's length is known (and the sound can be
  // read), then picks the file like the Yellow key does, with the panel closed.
  function autoStart(ctx) {
    clearInterval(autoTimer);
    var waited = 0;
    autoTimer = setInterval(function () {
      waited++;
      if (cur !== ctx || track.cues.length || panelOpen || waited > 60) { clearInterval(autoTimer); return; }
      var ready = (videoLength() > 0 && waited >= 3) || waited >= 15;
      if (!ready) return;
      clearInterval(autoTimer);
      quiet = true;
      var token = ++searchToken;
      search(ctx, langList()).then(function (items) {
        if (token !== searchToken || cur !== ctx || track.cues.length) return;
        if (items.length) bestMatch(items);
      }, function () { /* the Yellow key can still be used */ });
    }, 1000);
  }

  function videoLength() {
    var c = MF.player && MF.player.context && MF.player.context();
    return c ? Number(c.duration) || 0 : 0;
  }

  function useFile(ctx, it, parsed, v) {
    var scale = v.kind === 'stretch' ? v.k : 1;
    apply(ctx, parsed, it.name, it.lang, 0, scale);
    remember(ctx, { name: it.name, lang: it.lang, text: parsed.text, offset: 0, scale: scale });
    MF.ui.toast('Subtitles on: ' + it.lang);
    setShowWanted(ctx, true);
    closePanel(true);
  }

  function choose(it) {
    var ctx = cur;
    if (!ctx) return;
    fillResults([], 'Downloading...');
    download(it, ctx).then(function (parsed) {
      if (cur !== ctx) return;
      useFile(ctx, it, parsed, verdict(parsed.cues, videoLength()));
    }, function (err) {
      fillResults([], err.message || 'Download failed');
    });
  }

  // Picks the subtitle file for the video. Up to four files are downloaded in order (SubDL limits downloads per day). When the video's sound
  // can be read, each file is matched against it in three windows spread over the video and the one that fits best is used, with its own
  // delay and speed: files of one episode often come from different cuts, and only one of them fits the video in front of the viewer.
  // Otherwise (or when no file matches clearly) the first file whose length fits the video is used, else the first readable one.
  function bestMatch(items) {
    var ctx = cur;
    if (!ctx || !items.length) return;
    var token = ++searchToken;
    var tries = items.slice(0, 4);
    var D = videoLength();
    var spare = null;
    var seen = [];
    var winsP = MF.autosync && MF.autosync.windows ? MF.autosync.windows() : Promise.resolve(null);
    fillResults([], 'Finding subtitles...');

    function useSolved(c) {
      apply(ctx, c.parsed, c.it.name, c.it.lang, c.res.offset, c.res.ratio);
      remember(ctx, { name: c.it.name, lang: c.it.lang, text: c.parsed.text, offset: c.res.offset, scale: c.res.ratio });
      MF.ui.toast('Subtitles on: ' + c.it.lang);
      setShowWanted(ctx, true);
      closePanel(true);
    }
    function finish(wins) {
      if (token !== searchToken || cur !== ctx || !live()) return;
      var ok = seen.filter(function (c) { return c.res && c.res.ok; }).sort(function (a, b) { return b.res.S - a.res.S; });
      if (ok.length) return useSolved(ok[0]);
      var fits = seen.filter(function (c) { return c.verdict.kind === 'ok' || c.verdict.kind === 'stretch'; })[0];
      if (fits) return useFile(ctx, fits.it, fits.parsed, fits.verdict);
      if (spare) return useFile(ctx, spare.it, spare.parsed, { kind: 'ok' });
      fillResults(items, 'Could not load subtitles. Pick one.');
    }
    function attempt(n) {
      if (token !== searchToken || cur !== ctx || !live()) return;
      if (n >= tries.length) { winsP.then(finish); return; }
      download(tries[n], ctx).then(function (parsed) {
        if (token !== searchToken || cur !== ctx) return;
        var v = verdict(parsed.cues, D);
        var cand = { it: tries[n], parsed: parsed, verdict: v, res: null };
        seen.push(cand);
        if (!spare && v.kind !== 'short') spare = { it: tries[n], parsed: parsed };
        winsP.then(function (wins) {
          if (token !== searchToken || cur !== ctx) return;
          if (wins) {
            cand.res = MF.autosync.solve(wins, parsed.cues, D > 0 && parsed.cues.length ? D / parsed.cues[parsed.cues.length - 1].end : null);
            // A very clear match is taken at once, so the other files are not downloaded.
            if (cand.res && cand.res.ok && cand.res.S >= 0.45 && cand.res.z >= 6) return useSolved(cand);
          }
          attempt(n + 1);
        });
      }, function () { attempt(n + 1); });
    }
    attempt(0);
  }

  // The sound-based alignment (js/autosync.js) sets the timing here. It does not count as an adjustment by hand.
  function applyAuto(scale, offset, note) {
    if (!track.base.length || track.manual) return;
    track.scale = scale;
    track.cues = scaleCues(track.base, scale);
    track.offset = Math.round(offset * 10) / 10;
        if (cur) remember(cur, { name: track.name, lang: track.lang, text: track.text, offset: track.offset, scale: track.scale });
    lastShown = undefined;
    tick();
    MF.ui.toast(note);
  }


  // ---------- panel / menu open & close ----------

  function setBody() {
    document.body.classList.toggle('subs-open', panelOpen);
  }

  function openPanel() {
    if (!enabled() || !cur) { MF.ui.toast('Add your SubDL API key in Settings'); return; }
    panelOpen = true;
    $('subs-panel').classList.remove('hidden');
    setBody();
    if (MF.player.blurPage) MF.player.blurPage();
    searchLang = 'ALL';
    autoFocusResult = true;
    // Subtitles off: turning them on picks the best file by itself. With subtitles on, the other files are listed.
    runSearch(!track.cues.length);
  }

  function togglePanel() {
    if (panelOpen) closePanel(true); else openPanel();
  }

  function closePanel(refocus) {
    if (!panelOpen) return;
    panelOpen = false;
    searchToken++;
    $('subs-panel').classList.add('hidden');
    setBody();
    if (refocus !== false && MF.player.focusPage) MF.player.focusPage();
  }

  // ---------- hooks used by the player and the router ----------

  MF.subs = {
    enabled: enabled,
    uiOpen: function () { return panelOpen; },
    guess: guess,

    // A saved link or MEGA file is searched by a name the viewer can correct.
    setQuery: function (text) {
      var q = String(text || '').trim();
      if (!cur || !q) return;
      cur.query = q;
      var g = guess(q);
      if (g.kind === 'tv' && cur.kind !== 'tv') { cur.kind = 'tv'; cur.season = g.season; cur.episode = g.episode; cur.query = g.query; }
      autoFocusResult = true;
      runSearch(false);
    },

    openPanel: openPanel,
    togglePanel: togglePanel,

    handleBack: function () {
      if (!panelOpen) return false;
      closePanel(true);
      return true;
    },

    onPlayerOpen: function (ctx) {
      if (MF.autosync) MF.autosync.start();
      if (ctx.custom) Object.assign(ctx, guess(ctx.title));
      var carried = !!(cur && track.cues.length && showKey(cur) && showKey(cur) === showKey(ctx));
      clearInterval(autoTimer);
      quiet = false;
      cur = ctx;
      bridge = { seen: false, pos: 0, at: 0, paused: true };
      clearTrack();
      if (!enabled()) return;
      var saved = readAll()[titleKey(ctx)];
      if (saved && saved.text) {
        var cues = parseCues(saved.text, saved.lang);
        if (cues.length) { apply(ctx, { text: saved.text, cues: cues }, saved.name, saved.lang, saved.offset || 0, saved.scale || 1); return; }
      }
      if (carried || showWanted(ctx)) autoStart(ctx);
    },

    onPageMessage: function (d) {
      // Only the bridge's frequent "time" messages are precise enough to sync subtitles.
      if (d.type === 'time') {
        var pos = Number(d.position);
        if (isFinite(pos)) {
          bridge.seen = true;
          bridge.pos = pos;
          bridge.at = now();
          bridge.paused = !!d.paused;
        }
      }
    },

    onPlayerClose: function () {
      if (MF.autosync) MF.autosync.stop();
      clearInterval(autoTimer);
      quiet = false;
      cur = null;
      panelOpen = false;
      searchToken++;
      $('subs-panel').classList.add('hidden');
      setBody();
      clearTrack();
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    },

    pageFullscreenSync: pageFullscreenSync,

    // for the sound-based alignment
    info: function () { return { active: track.cues.length > 0, base: track.base, cues: track.cues, offset: track.offset, scale: track.scale, manual: track.manual, name: track.name, lang: track.lang }; },
    applyAuto: applyAuto,
    driftFix: driftFix,

    // for tests
    _parse: parseCues,
    _verdict: verdict,
    _driftFix: driftFix,
    _find: findCue
  };
})();
