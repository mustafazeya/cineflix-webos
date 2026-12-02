/* Aligns the subtitle lines with the speech in the video's own sound.
 *
 * While a title plays with subtitles on, the loudness of the speech band (300 to 3400 Hz) is measured ten times a second for a window of
 * about 2.5 minutes. When people speak is compared with when the subtitle lines are shown, at every delay from -2 min to +2 min (and, if
 * the lines do not fit at their own speed, at the usual frame-rate ratios), and the
 * delay with the clearest match is taken. A second window, at least 10 minutes later, gives a second point, and the two points fix a
 * different cut or frame rate (the same maths as "Fix drift"). Nothing is recorded or sent anywhere: only the level numbers are kept,
 * and only while the player is open.
 *
 * It only acts when the match is clear. Where the sound cannot be read (the page's video is in a frame the app may not look into, or
 * the stream is protected) it does nothing, and the delay buttons, Sync to this line and Fix drift stay as they were.
 */
(function () {
  'use strict';

  var BIN = 0.1;            // seconds per level sample
  var FILE_WINDOW = 100;    // seconds read from the file (decoded sound is large, so this is kept shorter than WINDOW)
  var WINDOW = 150;         // seconds of sound per window
  var MAX_LAG = 120;        // look this far either side for the match
  var RATIOS = [1.0427, 1.0417, 0.96, 0.95904, 1.001, 0.999];   // frame-rate ratios tried when the lines do not fit at their own speed
  var MIN_GAP = 600;        // seconds of video between two windows (for the second point)
  var MAX_WINDOWS = 3;
  var SILENT_AFTER = 8;     // seconds of exact silence while playing: the sound cannot be read

  var timer = null;
  var sampleTimer = null;
  var rig = null;           // { video, ctx, analyser, buf, silentSince }
  var win = null;           // the window being filled: { t0, levels: [], lastT }
  var done = [];            // finished windows: { t, offset }
  var attempts = 0;
  var busy = false;
  var gaveUpOn = null;      // a video the sound could not be read from
  var lastKey = '';
  var fetchDone = {};      // subtitle + media address already handled by reading the file
  var fetching = false;
  var result = '';         // what the last window found, for the panel

  function enabled() { return !MF.settings || MF.settings.autoSync !== false; }

  // ---------- the match (pure, tested without a browser) ----------

  function fft(re, im, inverse) {
    var n = re.length;
    var i;
    var j = 0;
    for (i = 1; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var tr = re[i]; re[i] = re[j]; re[j] = tr; var ti = im[i]; im[i] = im[j]; im[j] = ti; }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = 2 * Math.PI / len * (inverse ? -1 : 1);
      var wr = Math.cos(ang);
      var wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        var cr = 1;
        var ci = 0;
        for (var k = 0; k < len / 2; k++) {
          var ur = re[i + k];
          var ui = im[i + k];
          var vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
          var vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
          re[i + k] = ur + vr;
          im[i + k] = ui + vi;
          re[i + k + len / 2] = ur - vr;
          im[i + k + len / 2] = ui - vi;
          var nr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = nr;
        }
      }
    }
    if (inverse) for (i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  // dots[lag] = sum over i of b[i] * a[i + lag], for lag 0 .. m - n.
  function correlate(a, b, m, n) {
    var size = 1;
    while (size < m + n) size <<= 1;
    var ar = new Float64Array(size);
    var ai = new Float64Array(size);
    var br = new Float64Array(size);
    var bi = new Float64Array(size);
    var i;
    for (i = 0; i < m; i++) ar[i] = a[i];
    for (i = 0; i < n; i++) br[i] = b[i];
    fft(ar, ai, false);
    fft(br, bi, false);
    for (i = 0; i < size; i++) {
      var re = ar[i] * br[i] + ai[i] * bi[i];      // a * conj(b)
      var im = ai[i] * br[i] - ar[i] * bi[i];
      ar[i] = re;
      ai[i] = im;
    }
    fft(ar, ai, true);
    return ar;
  }

  // The best match at the lines' own speed, else at the usual frame-rate ratios. Returns { delta, ratio, r, z, second, ok } or null.
  function align(levels, cues, offset, t0) {
    var plain = estimate(levels, cues, offset, t0, 1);
    if (plain && plain.ok) { plain.ratio = 1; return plain; }
    var best = null;
    for (var q = 0; q < RATIOS.length; q++) {
      var e = estimate(levels, cues, offset, t0, RATIOS[q]);
      // More candidates give more chances of a chance match, so a match at another speed has to be clearer.
      if (e && e.r >= 0.3 && e.z >= 6 && e.r >= e.second * 1.3 + 0.01 && (!best || e.r > best.r)) { e.ratio = RATIOS[q]; e.ok = true; best = e; }
    }
    return best || plain;
  }

  // levels: loudness per bin starting at video time t0. cues: the subtitle lines as shown now (scaled), offset: the delay now.
  // Returns { delta, r, z } where delta is the change to make to the delay, or null when there is no clear match.
  function estimate(levels, cues, offset, t0, ratio) {
    ratio = ratio || 1;
    var n = levels.length;
    if (n < 600) return null;
    var missing = 0;
    var i;
    var x = new Array(n);
    var last = 0;
    for (i = 0; i < n; i++) {
      var v = levels[i];
      if (v === undefined || v === null || isNaN(v)) { missing++; x[i] = last; } else { x[i] = Math.log(v + 1e-4); last = x[i]; }
    }
    if (missing > n * 0.25) return null;
    // Speech or not: louder than the middle between the quiet and the loud parts of this window.
    var sorted = x.slice().sort(function (a, b) { return a - b; });
    var lo = sorted[Math.floor(n * 0.3)];
    var hi = sorted[Math.floor(n * 0.85)];
    if (hi - lo < 0.4) return null;                      // flat sound: nothing to match
    var thr = (lo + hi) / 2;
    var sp = new Array(n);
    for (i = 0; i < n; i++) sp[i] = x[i] > thr ? 1 : 0;
    // Close short gaps (a breath between words) so a sentence is one stretch.
    var sm = new Array(n);
    for (i = 0; i < n; i++) {
      var s = 0;
      for (var j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) s += sp[j];
      sm[i] = s >= 2 ? 1 : 0;
    }
    var L = Math.round(MAX_LAG / BIN);
    // Where the lines are shown now, on the same grid, with MAX_LAG of room either side.
    var m = n + 2 * L;
    var act = new Uint8Array(m);
    var base = t0 - MAX_LAG;
    for (var c = 0; c < cues.length; c++) {
      var a = Math.floor((cues[c].start * ratio - offset - base) / BIN);
      var b = Math.ceil((cues[c].end * ratio - offset - base) / BIN);
      if (b < 0 || a >= m) continue;
      for (var k = Math.max(0, a); k <= Math.min(m - 1, b); k++) act[k] = 1;
    }
    var sumV = 0;
    for (i = 0; i < n; i++) sumV += sm[i];
    var meanV = sumV / n;
    var varV = meanV - meanV * meanV;      // the speech signal is 0 or 1
    if (varV <= 0.01) return null;
    // Prefix sums of the line signal for its mean and spread under each shift.
    var pre = new Float64Array(m + 1);
    for (i = 0; i < m; i++) pre[i + 1] = pre[i] + act[i];
    var dots = correlate(act, sm, m, n);
    var r = new Float64Array(2 * L + 1);
    for (var lag = 0; lag <= 2 * L; lag++) {
      var sumA = pre[lag + n] - pre[lag];
      var meanA = sumA / n;
      var varA = meanA - meanA * meanA;
      r[lag] = varA > 0.0004 ? (dots[lag] / n - meanV * meanA) / Math.sqrt(varV * varA) : 0;
    }
    var best = 0;
    var mean = 0;
    for (i = 0; i < r.length; i++) { mean += r[i]; if (r[i] > r[best]) best = i; }
    mean /= r.length;
    var sd = 0;
    for (i = 0; i < r.length; i++) sd += (r[i] - mean) * (r[i] - mean);
    sd = Math.sqrt(sd / r.length);
    var second = -1;
    var guard = Math.round(2 / BIN);
    for (i = 0; i < r.length; i++) if (Math.abs(i - best) > guard && r[i] > second) second = r[i];
    var z = sd > 0 ? (r[best] - mean) / sd : 0;
    var res = { delta: (best - L) * BIN, r: r[best], z: z, second: second };
    // A parabola through the peak and its neighbours gives the delay to a fraction of a bin.
    if (best > 0 && best < r.length - 1) {
      var d = r[best - 1] - 2 * r[best] + r[best + 1];
      if (d < 0) res.delta += (0.5 * (r[best - 1] - r[best + 1]) / d) * BIN;
    }
    res.delta = Math.round(res.delta * 10) / 10;
    res.ok = res.r >= 0.12 && res.z >= 5 && res.r >= second * 1.2 + 0.01;
    return res;
  }

  // ---------- reading the sound ----------

  function tearDown() {
    if (sampleTimer) { clearInterval(sampleTimer); sampleTimer = null; }
    if (rig) { try { rig.ctx.close(); } catch (e) { /* ignore */ } rig = null; }
    win = null;
  }

  function attach(video) {
    var w = video.ownerDocument && video.ownerDocument.defaultView;
    if (!w || !(w.AudioContext || w.webkitAudioContext) || typeof video.captureStream !== 'function') return null;
    var stream;
    try { stream = video.captureStream(); } catch (e) { return null; }   // protected or cross-origin: refused
    var tracks = stream.getAudioTracks();
    if (!tracks.length) return null;
    var AC = w.AudioContext || w.webkitAudioContext;
    var ctx = new AC();
    var src = ctx.createMediaStreamSource(new w.MediaStream(tracks));
    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 300;
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3400;
    var analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    // Nothing is connected to the speakers: the viewer's sound is not touched.
    src.connect(hp);
    hp.connect(lp);
    lp.connect(analyser);
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return { video: video, ctx: ctx, analyser: analyser, buf: new Float32Array(analyser.fftSize), silentSince: 0 };
  }

  function sample() {
    if (!rig) return;
    var v = rig.video;
    var playing = !v.paused && !v.ended && !v.seeking && v.readyState >= 3 && !isNaN(v.currentTime);
    if (!playing) { rig.silentSince = 0; return; }
    var t = v.currentTime;
    rig.analyser.getFloatTimeDomainData(rig.buf);
    var sum = 0;
    for (var i = 0; i < rig.buf.length; i++) sum += rig.buf[i] * rig.buf[i];
    var rms = Math.sqrt(sum / rig.buf.length);
    // Exact silence for long means the sound is not readable (the picture can play on regardless).
    if (rms === 0 && !v.muted) {
      if (!rig.silentSince) rig.silentSince = Date.now();
      else if (Date.now() - rig.silentSince > SILENT_AFTER * 1000) { gaveUpOn = v; tearDown(); return; }
    } else rig.silentSince = 0;

    // A jump (seek) breaks the window: start again from here.
    if (win && (t < win.lastT - 0.5 || t - win.lastT > 2)) win = null;
    var info = MF.subs && MF.subs.info && MF.subs.info();
    if (!info || !info.active) { win = null; return; }
    if (!win) {
      if (done.length && t - done[done.length - 1].start < MIN_GAP) return;   // wait for a second point far from the first
      win = { t0: t, levels: [], lastT: t, offset: info.offset, scale: info.scale, next: 60 };
    }
    // The delay or scale changed while listening (the viewer adjusted it): this window no longer fits.
    if (info.offset !== win.offset || info.scale !== win.scale) { win = null; return; }
    win.lastT = t;
    var bin = Math.floor((t - win.t0) / BIN);
    if (bin >= 0) win.levels[bin] = Math.max(win.levels[bin] || 0, rms);
    var elapsed = t - win.t0;
    if (elapsed >= WINDOW) finish(info, false);
    // A very clear match is acted on after a minute; otherwise the window runs on to its full length.
    else if (elapsed >= win.next) { win.next += 40; finish(info, true); }
  }

  function finish(info, early) {
    var w = early ? { t0: win.t0, levels: win.levels.slice(), offset: win.offset, scale: win.scale } : win;
    if (!early) win = null;
    if (busy) return;
    busy = true;
    if (!early) attempts++;
    // The search takes a moment on a TV: do it after the picture has been drawn.
    setTimeout(function () {
      var est = null;
      try { est = align(w.levels, info.cues, info.offset, w.t0); } catch (e) { est = null; }
      busy = false;
      if (!est || !est.ok) { if (!early) result = 'no clear match in the last window'; return; }
      if (early && (est.r < 0.4 || est.z < 7)) return;
      var mid = w.t0 + (early ? w.levels.length * BIN / 2 : WINDOW / 2);
      var now = MF.subs.info();
      if (!now.active || now.manual || now.offset !== w.offset || now.scale !== w.scale) return;
      var needed = Math.round((now.offset + est.delta) * 10) / 10;
      var count = done.length;
      done.push({ t: mid, start: w.t0, offset: needed, delta: est.delta });
      // The lines only fit at a different speed (another frame rate): one window is enough to see that.
      if (est.ratio && est.ratio !== 1) {
        MF.subs.applyAuto(now.scale * est.ratio, needed, 'Subtitles aligned');
        done = [{ t: mid, start: w.t0, offset: needed, delta: 0 }];
        return;
      }
      if (count === 0) {
        result = Math.abs(est.delta) < 0.3 ? 'checked, the timing already fits' : 'aligned ' + (est.delta > 0 ? '+' : '') + est.delta.toFixed(1) + 's';
        if (Math.abs(est.delta) >= 0.3) MF.subs.applyAuto(now.scale, needed, 'Subtitles aligned (' + (est.delta > 0 ? '+' : '') + est.delta.toFixed(1) + 's)');
        return;
      }
      // Second point: the first was fixed at its own time, so the delay then was done[0].offset.
      var a = done[0];
      var b = done[count];
      var fix = MF.subs.driftFix(a.t, a.offset, b.t, needed, now.scale);
      if (fix && Math.abs(fix.scale - 1) <= 0.06 && Math.abs(fix.scale / now.scale - 1) >= 0.0003) {
        MF.subs.applyAuto(fix.scale, fix.offset, 'Subtitles aligned');
        done = [{ t: b.t, start: b.start, offset: fix.offset, delta: 0 }];
      } else if (Math.abs(est.delta) >= 0.3) {
        MF.subs.applyAuto(now.scale, needed, 'Subtitles aligned (' + (est.delta > 0 ? '+' : '') + est.delta.toFixed(1) + 's)');
      }
    }, 50);
  }

  // ---------- reading the audio from the media file ----------
  // For a plain file or an HLS address the sound is read straight from the media (see js/mediaaudio.js): no playback, no access to the page's
  // player, and the subtitles are aligned for the whole video as soon as they are on, wherever the viewer is in it.

  function mediaUrl() {
    var u = MF.player && MF.player.mediaUrl && MF.player.mediaUrl();
    return u && MF.mediaaudio && MF.mediaaudio.plausible(u) ? u : null;
  }

  function stillCurrent(k) { var i = MF.subs.info(); return i.active && !i.manual && key() === k; }

  // ---- Several windows against one subtitle file (used when the sound is read from the file) ----
  // Dense dialogue makes one window ambiguous (speech is nearly always on), but the right delay is the same in every window: summing the
  // match of three windows spread over the video at each delay gives a clear peak, and a file that does not belong to this video (another
  // cut) never gives one. Real check: for an episode with three subtitle files, only one showed the same delay (+12.5 s) in all windows.

  function speechOf(levels) {
    var n = levels.length;
    if (n < 400) return null;
    var x = new Array(n);
    var last = 0;
    var missing = 0;
    var i;
    for (i = 0; i < n; i++) {
      var v = levels[i];
      if (v === undefined || v === null || isNaN(v)) { missing++; x[i] = last; } else { x[i] = Math.log(v + 1e-4); last = x[i]; }
    }
    if (missing > n * 0.25) return null;
    var sorted = x.slice().sort(function (a, b) { return a - b; });
    var lo = sorted[Math.floor(n * 0.3)];
    var hi = sorted[Math.floor(n * 0.85)];
    if (hi - lo < 0.4) return null;
    var thr = (lo + hi) / 2;
    var sp = new Array(n);
    for (i = 0; i < n; i++) sp[i] = x[i] > thr ? 1 : 0;
    var sm = new Array(n);
    for (i = 0; i < n; i++) {
      var c = 0;
      for (var j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) c += sp[j];
      sm[i] = c >= 2 ? 1 : 0;
    }
    return sm;
  }

  // Match of the speech signal with the lines (start/end in seconds on the video's clock, scaled by ratio), at every delay -MAX_LAG..+MAX_LAG.
  function curveOf(sp, cues, t0, ratio) {
    var n = sp.length;
    var L = Math.round(MAX_LAG / BIN);
    var m = n + 2 * L;
    var act = new Uint8Array(m);
    var base = t0 - MAX_LAG;
    var i;
    for (var c = 0; c < cues.length; c++) {
      var a = Math.floor((cues[c].start * ratio - base) / BIN);
      var b = Math.ceil((cues[c].end * ratio - base) / BIN);
      if (b < 0 || a >= m) continue;
      for (var k = Math.max(0, a); k <= Math.min(m - 1, b); k++) act[k] = 1;
    }
    var sv = 0;
    for (i = 0; i < n; i++) sv += sp[i];
    var mv = sv / n;
    var vv = mv - mv * mv;
    var r = new Float64Array(2 * L + 1);
    if (vv <= 0.01) return r;
    var pre = new Float64Array(m + 1);
    for (i = 0; i < m; i++) pre[i + 1] = pre[i] + act[i];
    var dots = correlate(act, sp, m, n);
    for (var lag = 0; lag <= 2 * L; lag++) {
      var ma = (pre[lag + n] - pre[lag]) / n;
      var va = ma - ma * ma;
      r[lag] = va > 0.0004 ? (dots[lag] / n - mv * ma) / Math.sqrt(vv * va) : 0;
    }
    return r;
  }

  var SOLVE_RATIOS = [1, 1.001, 0.999, 1.0427, 1.0417, 0.96, 0.95904];

  // wins: [{ sp, t0 }]; cues: a subtitle file's lines as downloaded. Returns the best { ratio, offset, S, z, per, ok } or null.
  function solve(wins, cues, extraRatio) {
    wins = wins.filter(function (w) { return w && w.sp; });
    if (!wins.length || !cues.length) return null;
    var ratios = SOLVE_RATIOS.slice();
    if (extraRatio && extraRatio > 0.9 && extraRatio < 1.1 && Math.abs(extraRatio - 1) > 0.003) ratios.push(extraRatio);
    var L = Math.round(MAX_LAG / BIN);
    var best = null;
    var plain = null;
    ratios.forEach(function (ratio) {
      var sum = new Float64Array(2 * L + 1);
      var curves = wins.map(function (w) { return curveOf(w.sp, cues, w.t0, ratio); });
      curves.forEach(function (cv) { for (var k = 0; k < cv.length; k++) sum[k] += cv[k] / curves.length; });
      var peak = 0;
      var mean = 0;
      var k2;
      for (k2 = 0; k2 < sum.length; k2++) { mean += sum[k2]; if (sum[k2] > sum[peak]) peak = k2; }
      mean /= sum.length;
      var sd = 0;
      for (k2 = 0; k2 < sum.length; k2++) sd += (sum[k2] - mean) * (sum[k2] - mean);
      sd = Math.sqrt(sd / sum.length);
      var z = sd > 0 ? (sum[peak] - mean) / sd : 0;
      var delta = (peak - L) * BIN;
      if (peak > 0 && peak < sum.length - 1) {
        var d = sum[peak - 1] - 2 * sum[peak] + sum[peak + 1];
        if (d < 0) delta += (0.5 * (sum[peak - 1] - sum[peak + 1]) / d) * BIN;
      }
      var per = curves.map(function (cv) { return cv[peak]; });
      var strong = per.filter(function (x) { return x >= 0.2; }).length;
      var res = { ratio: ratio, offset: Math.round(delta * 10) / 10, S: sum[peak], z: z, per: per,
        ok: sum[peak] >= 0.3 && z >= 5 && strong >= Math.min(wins.length, Math.max(2, Math.ceil(wins.length * 0.66))) };
      if (ratio === 1) plain = res;
      if (!best || res.S > best.S) best = res;
    });
    // A different speed has to be clearly better than the file's own, or the plain match stays.
    if (plain && plain.ok && best !== plain && best.S < plain.S + 0.08) best = plain;
    return best;
  }

  var winCache = {};

  // Three windows of speech levels spread over the video, read from the file. Resolves [{ sp, t0 }] or null.
  function windowsFromFile(url) {
    if (winCache[url]) return winCache[url];
    winCache[url] = MF.mediaaudio.duration(url).then(function (dur) {
      if (!dur || dur < 600) return null;
      var starts = [Math.max(60, dur * 0.12), dur * 0.4, dur * 0.68];
      var out = [];
      function next(i) {
        if (i >= starts.length) return out.length >= 2 ? out : null;
        return MF.mediaaudio.levels(url, starts[i], FILE_WINDOW).then(function (res) {
          var sp = res && speechOf(res.levels);
          if (sp) out.push({ sp: sp, t0: res.t0 });
          return next(i + 1);
        }, function () { return next(i + 1); });
      }
      return next(0);
    }).catch(function () { return null; });
    return winCache[url];
  }

  // The file route for the subtitle in use: its own lines (as downloaded) against the sound, for the whole video.
  function runFromFile(url, k) {
    fetching = true;
    return windowsFromFile(url).then(function (wins) {
      if (!wins) throw new Error('no windows');
      if (!stillCurrent(k)) return;
      var info = MF.subs.info();
      var res = solve(wins, info.base, null);
      if (!res || !res.ok) { result = 'no clear match'; return; }
      var scale = res.ratio;
      if (Math.abs(res.offset - info.offset) >= 0.3 || Math.abs(scale - info.scale) > 0.0004) MF.subs.applyAuto(scale, res.offset, 'Subtitles aligned');
      result = 'aligned ' + (res.offset > 0 ? '+' : '') + res.offset.toFixed(1) + 's';
    }).then(function () { fetching = false; return true; }, function () { fetching = false; return false; });
  }

  function key() {
    var info = MF.subs && MF.subs.info && MF.subs.info();
    return info && info.active ? info.name + '|' + info.lang : '';
  }

  function tick() {
    var info = MF.subs && MF.subs.info && MF.subs.info();
    var k = key();
    // A different subtitle file starts over.
    if (k !== lastKey) { lastKey = k; done = []; attempts = 0; win = null; result = ''; }
    if (!enabled() || !info || !info.active || info.manual || attempts >= MAX_WINDOWS + 1) { if (rig && !info) tearDown(); return; }
    var url = mediaUrl();
    var tag = k + '|' + url;
    if (url && fetchDone[tag] !== 'failed') {
      if (!fetchDone[tag] && !fetching) {
        fetchDone[tag] = 'running';
        result = 'checking the sound';
        runFromFile(url, k).then(function (ok) { fetchDone[tag] = ok ? 'done' : 'failed'; if (!ok) result = ''; });
      }
      if (fetchDone[tag] !== 'failed') return;
    }
    var v = MF.player && MF.player.activeVideo && MF.player.activeVideo();
    if (!v || v === gaveUpOn) { if (rig && rig.video !== v) tearDown(); return; }
    if (rig && rig.video !== v) tearDown();
    if (!rig) {
      rig = attach(v);
      if (!rig) { gaveUpOn = v; return; }
      sampleTimer = setInterval(sample, 40);
    }
  }

  MF.autosync = {
    start: function () {
      if (timer) return;
      lastKey = '';
      result = '';
      fetchDone = {};
      fetching = false;
      done = [];
      attempts = 0;
      gaveUpOn = null;
      timer = setInterval(tick, 1000);
    },
    stop: function () {
      if (timer) { clearInterval(timer); timer = null; }
      tearDown();
      done = [];
      attempts = 0;
      gaveUpOn = null;
      lastKey = '';
      fetchDone = {};
      fetching = false;
      winCache = {};
    },
    // for tests
    // One line for the subtitle panel.
    status: function () {
      if (!enabled()) return 'off';
      if (gaveUpOn && !result) return 'the sound of this video cannot be read here';
      if (result) return result;
      if (rig) return 'listening' + (win ? ' (' + Math.round(win.lastT - win.t0) + ' s)' : '');
      return 'waiting for the video';
    },
    // For choosing among subtitle files by the sound (js/subs.js): the speech windows of the video, and the best fit of a file's lines.
    windows: function () { var u = mediaUrl(); return u ? windowsFromFile(u) : Promise.resolve(null); },
    solve: solve,
    _windowsFor: windowsFromFile,
    _speechOf: speechOf,
    _estimate: estimate,
    _align: align,
    _state: function () { return { rig: !!rig, windows: done.length, attempts: attempts, gaveUp: !!gaveUpOn }; }
  };
})();
