/* Reads a stretch of a video's sound without playing it, for any of the usual ways a server hands out video.
 *
 * Used by the subtitle auto sync (js/autosync.js). The address is looked at (its first bytes, not its name) and the right reader is used:
 *
 *   MP4 family  mp4, m4v, mov, 3gp, f4v (AAC or MP3 audio)       js/mp4audio.js: index, then only the audio bytes
 *   HLS         m3u8 playlists of TS or fMP4 segments (AAC/MP3)  an audio-only playlist when there is one, else the smallest picture
 *   WebM/MKV    webm, mkv (AAC, MP3, Opus, Vorbis, FLAC)         the clusters of the window, found through the file's index (Cues)
 *   MPEG-TS     ts, m2ts, mts (AAC or MP3 audio)                 the bytes of the window, found by their time stamps
 *   FLV         flv, f4v-as-flv (AAC or MP3 audio)               the tags around the window, found from the file size and time stamps
 *   AVI         avi (MP3 or AAC audio)                           the chunks of the window, found through the file's index (idx1)
 *
 * Not readable here: AC-3, E-AC-3, DTS and similar audio (a browser cannot decode them), and WMV/ASF and MPEG-PS files. Those, and
 * anything encrypted, make the read fail, and the auto sync then falls back to listening while the video plays.
 *
 * The bytes of a window are turned into the loudness of the speech band (300 to 3400 Hz) ten times a second. Nothing is kept except those
 * numbers, and nothing is played.
 */
(function () {
  'use strict';

  var BIN = 0.1;
  var BUDGET = 28 * 1024 * 1024;        // most bytes fetched for one window of a file that mixes picture and sound
  var sources = {};                     // url -> Promise of a source { duration, read(t0, seconds) -> { data, startTime, ext? } }

  function u32(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
  function ascii(b, from, to) { var s = ''; for (var i = from; i < to && i < b.length; i++) s += String.fromCharCode(b[i]); return s; }

  function range(url, from, to) {
    return fetch(url, { headers: { Range: 'bytes=' + from + '-' + to } }).then(function (res) {
      if (!(res.status === 206 || (res.status === 200 && from === 0))) throw new Error('range ' + res.status);
      var total = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
      return res.arrayBuffer().then(function (buf) { var b = new Uint8Array(buf); b.total = total ? Number(total[1]) : 0; return b; });
    });
  }

  function join(list) {
    var n = 0;
    list.forEach(function (x) { n += x.length; });
    var out = new Uint8Array(n);
    var o = 0;
    list.forEach(function (x) { out.set(x, o); o += x.length; });
    return out;
  }

  // ---------- decoding ----------

  // bytes: a stream the browser can decode (ADTS, MP3, or a small WebM/MP4 file). Resolves the speech-band level per 0.1 s.
  function levelsOf(bytes) {
    var AC = window.AudioContext || window.webkitAudioContext;
    var ctx = new AC();
    return new Promise(function (resolve, reject) {
      var p = ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), resolve, reject);
      if (p && p.catch) p.catch(reject);
    }).then(function (buf) {
      try { ctx.close(); } catch (e) { /* ignore */ }
      var off = new OfflineAudioContext(1, buf.length, buf.sampleRate);
      var src = off.createBufferSource();
      src.buffer = buf;
      var hp = off.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 300;
      var lp = off.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3400;
      src.connect(hp);
      hp.connect(lp);
      lp.connect(off.destination);
      src.start();
      return off.startRendering().then(function (rendered) {
        var d = rendered.getChannelData(0);
        var step = Math.round(rendered.sampleRate * BIN);
        var out = [];
        for (var i = 0; i + step <= d.length; i += step) {
          var s = 0;
          for (var k = i; k < i + step; k++) s += d[k] * d[k];
          out.push(Math.sqrt(s / step));
        }
        return out;
      });
    });
  }

  // ---------- MPEG-TS ----------

  // Splits transport-stream bytes into the audio elementary stream. Resolves { es, firstPts, kind } (kind: 'aac' or 'mp3'); throws for
  // audio a browser cannot decode.
  function demuxTs(b) {
    var start = 0;
    while (start < 188 && !(b[start] === 0x47 && b[start + 188] === 0x47)) start++;
    var pmtPid = -1;
    var audioPid = -1;
    var kind = '';
    var chunks = [];
    var firstPts = null;
    var open = false;
    var other = '';
    for (var p = start; p + 188 <= b.length; p += 188) {
      if (b[p] !== 0x47) continue;
      var pusi = !!(b[p + 1] & 0x40);
      var pid = ((b[p + 1] & 0x1f) << 8) | b[p + 2];
      var afc = (b[p + 3] >> 4) & 3;
      var at = p + 4;
      if (afc === 2) continue;
      if (afc === 3) at += 1 + b[at];
      if (at >= p + 188) continue;
      if (pid === 0 && pusi && pmtPid < 0) {
        var t = at + 1 + b[at];
        var secLen = ((b[t + 1] & 0x0f) << 8) | b[t + 2];
        for (var q = t + 8; q + 4 <= t + 3 + secLen - 4; q += 4) {
          var prog = (b[q] << 8) | b[q + 1];
          if (prog !== 0) { pmtPid = ((b[q + 2] & 0x1f) << 8) | b[q + 3]; break; }
        }
      } else if (pid === pmtPid && pusi && audioPid < 0) {
        var s0 = at + 1 + b[at];
        var len = ((b[s0 + 1] & 0x0f) << 8) | b[s0 + 2];
        var info = ((b[s0 + 10] & 0x0f) << 8) | b[s0 + 11];
        var e = s0 + 12 + info;
        var end = s0 + 3 + len - 4;
        while (e + 5 <= end) {
          var type = b[e];
          var epid = ((b[e + 1] & 0x1f) << 8) | b[e + 2];
          var esLen = ((b[e + 3] & 0x0f) << 8) | b[e + 4];
          if (type === 0x0f) { audioPid = epid; kind = 'aac'; break; }
          if (type === 0x03 || type === 0x04) { audioPid = epid; kind = 'mp3'; break; }
          if (type === 0x81 || type === 0x87 || type === 0x82 || type === 0x8a || type === 0x06 || type === 0x11 || type === 0x1c) other = other || ('0x' + type.toString(16));
          e += 5 + esLen;
        }
      } else if (pid === audioPid) {
        if (pusi) {
          // A PES packet starts here: skip its header (and read the time stamp).
          if (!(b[at] === 0 && b[at + 1] === 0 && b[at + 2] === 1)) { open = false; continue; }
          var flags = b[at + 7];
          var hdr = b[at + 8];
          if (firstPts === null && (flags & 0x80)) {
            firstPts = ((b[at + 9] & 0x0e) * 536870912) + (b[at + 10] * 4194304) + ((b[at + 11] & 0xfe) * 16384) + (b[at + 12] * 128) + (b[at + 13] >> 1);
            firstPts /= 90000;
          }
          at += 9 + hdr;
          open = true;
        }
        if (open && at < p + 188) chunks.push(b.subarray(at, p + 188));
      }
    }
    if (audioPid < 0) throw new Error(other ? 'audio ' + other : 'no audio');
    return { es: join(chunks), firstPts: firstPts, kind: kind };
  }

  // ---------- HLS ----------

  function text(url) {
    return fetch(url).then(function (res) { if (!res.ok) throw new Error('http ' + res.status); return res.text(); });
  }
  function absolute(base, ref) { try { return new URL(ref, base).href; } catch (e) { return ref; } }

  function attrs(line) {
    var out = {};
    var re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
    var m;
    while ((m = re.exec(line))) out[m[1]] = m[3] !== undefined ? m[3] : m[2];
    return out;
  }

  function hlsSource(url) {
    return text(url).then(function (body) {
      if (body.indexOf('#EXT-X-STREAM-INF') >= 0) {
        var lines = body.split(/\r?\n/);
        var audios = [];
        var variants = [];
        for (var i = 0; i < lines.length; i++) {
          var l = lines[i];
          if (l.indexOf('#EXT-X-MEDIA:') === 0) {
            var a = attrs(l.slice(13));
            if (a.TYPE === 'AUDIO' && a.URI) audios.push({ uri: absolute(url, a.URI), def: a.DEFAULT === 'YES' });
          } else if (l.indexOf('#EXT-X-STREAM-INF:') === 0) {
            var v = attrs(l.slice(18));
            var next = lines[i + 1];
            if (next && next.charAt(0) !== '#') variants.push({ uri: absolute(url, next.trim()), bw: Number(v.BANDWIDTH) || 1e12 });
          }
        }
        var pick;
        if (audios.length) pick = (audios.filter(function (x) { return x.def; })[0] || audios[0]).uri;
        else if (variants.length) pick = variants.sort(function (x, y) { return x.bw - y.bw; })[0].uri;
        else throw new Error('empty master');
        return hlsSource(pick);
      }
      var segs = [];
      var map = null;
      var key = null;
      var dur = 0;
      var lines2 = body.split(/\r?\n/);
      var t = 0;
      var pending = 0;
      var range2 = null;
      var lastEnd = {};
      for (var j = 0; j < lines2.length; j++) {
        var ln = lines2[j].trim();
        if (ln.indexOf('#EXT-X-KEY:') === 0) { var k = attrs(ln.slice(11)); if (k.METHOD && k.METHOD !== 'NONE') key = k; }
        else if (ln.indexOf('#EXT-X-MAP:') === 0) { var mp = attrs(ln.slice(11)); map = { uri: absolute(url, mp.URI), range: mp.BYTERANGE || null }; }
        else if (ln.indexOf('#EXTINF:') === 0) pending = parseFloat(ln.slice(8)) || 0;
        else if (ln.indexOf('#EXT-X-BYTERANGE:') === 0) range2 = ln.slice(17);
        else if (ln && ln.charAt(0) !== '#') {
          var segUrl = absolute(url, ln);
          var br = null;
          if (range2) {
            var rp = range2.split('@');
            var len = Number(rp[0]);
            var from = rp[1] !== undefined ? Number(rp[1]) : (lastEnd[segUrl] || 0);
            br = [from, from + len - 1];
            lastEnd[segUrl] = from + len;
            range2 = null;
          }
          segs.push({ uri: segUrl, start: t, dur: pending, range: br });
          t += pending;
          pending = 0;
        }
      }
      if (!segs.length) throw new Error('no segments');
      if (key) throw new Error('encrypted');
      dur = t;
      var fmp4 = !!map || /\.(m4s|mp4|m4a|cmfa|cmfv)(\?|$)/i.test(segs[0].uri);
      function fetchSeg(seg) {
        if (seg.range) return range(seg.uri, seg.range[0], seg.range[1]);
        return fetch(seg.uri).then(function (res) { if (!res.ok) throw new Error('segment ' + res.status); return res.arrayBuffer(); }).then(function (b) { return new Uint8Array(b); });
      }
      return {
        duration: dur,
        read: function (t0, seconds) {
          var chosen = segs.filter(function (s) { return s.start + s.dur > t0 && s.start < t0 + seconds; });
          if (!chosen.length) return Promise.resolve(null);
          var results = new Array(chosen.length);
          var next = 0;
          function worker() {
            if (next >= chosen.length) return Promise.resolve();
            var i = next++;
            return fetchSeg(chosen[i]).then(function (b) { results[i] = b; return worker(); });
          }
          var pool = [];
          for (var w = 0; w < 4; w++) pool.push(worker());
          return Promise.all(pool).then(function () {
            var startTime = chosen[0].start;
            if (fmp4) {
              var initP = map ? (map.range ? (function () { var r = map.range.split('@'); var f = Number(r[1] || 0); return range(map.uri, f, f + Number(r[0]) - 1); })() : fetchSeg({ uri: map.uri })) : Promise.resolve(new Uint8Array(0));
              return initP.then(function (init) { return { data: join([init].concat(results)), startTime: startTime }; });
            }
            // Transport stream segments: the audio of each is cut out and joined.
            var parts = [];
            var kind = '';
            for (var r = 0; r < results.length; r++) {
              var d = demuxTs(results[r]);
              kind = d.kind;
              parts.push(d.es);
            }
            return { data: join(parts), startTime: startTime, kind: kind };
          });
        }
      };
    });
  }

  // ---------- WebM / Matroska ----------

  function vintId(b, p) {
    var first = b[p];
    var len = 1;
    while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++;
    if (len > 4) return null;
    var id = 0;
    for (var i = 0; i < len; i++) id = id * 256 + b[p + i];
    return { id: id, len: len };
  }
  function vintSize(b, p) {
    var first = b[p];
    var len = 1;
    while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
    if (len > 8) return null;
    var v = first & (0xff >> len);
    var allOnes = v === (0xff >> len);
    for (var i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xff) allOnes = false; }
    return { size: allOnes ? -1 : v, len: len };
  }
  function elements(b, from, to) {
    var out = [];
    var p = from;
    while (p + 2 <= to) {
      var id = vintId(b, p);
      if (!id) break;
      var sz = vintSize(b, p + id.len);
      if (!sz) break;
      var body = p + id.len + sz.len;
      var end = sz.size < 0 ? to : Math.min(to, body + sz.size);
      out.push({ id: id.id, start: p, body: body, end: end, size: sz.size });
      if (sz.size < 0) break;
      p = end;
    }
    return out;
  }
  function uintOf(b, from, to) { var v = 0; for (var i = from; i < to; i++) v = v * 256 + b[i]; return v; }
  function floatOf(b, from, to) { var dv = new DataView(b.buffer, b.byteOffset + from, to - from); return to - from === 8 ? dv.getFloat64(0) : dv.getFloat32(0); }
  var MKV_AUDIO = { A_AAC: 1, A_MPEG: 1, A_OPUS: 1, A_VORBIS: 1, A_FLAC: 1 };

  function matroskaSource(url, head) {
    var top = elements(head, 0, head.length);
    var seg = top.filter(function (e) { return e.id === 0x18538067; })[0];
    if (!seg) throw new Error('no segment');
    var kids = elements(head, seg.body, head.length);
    var firstCluster = kids.filter(function (e) { return e.id === 0x1F43B675; })[0];
    var info = kids.filter(function (e) { return e.id === 0x1549A966; })[0];
    var tracks = kids.filter(function (e) { return e.id === 0x1654AE6B; })[0];
    var seek = kids.filter(function (e) { return e.id === 0x114D9B74; })[0];
    if (!info || !tracks || (tracks.size >= 0 && tracks.end > head.length) || (info.end > head.length)) throw new Error('header too large');
    var scale = 1000000;
    var duration = 0;
    elements(head, info.body, info.end).forEach(function (e) {
      if (e.id === 0x2AD7B1) scale = uintOf(head, e.body, e.end);
      if (e.id === 0x4489) duration = floatOf(head, e.body, e.end);
    });
    var audio = null;
    elements(head, tracks.body, tracks.end).forEach(function (te) {
      if (te.id !== 0xAE || audio) return;
      var num = 0;
      var type = 0;
      var codec = '';
      elements(head, te.body, te.end).forEach(function (e) {
        if (e.id === 0xD7) num = uintOf(head, e.body, e.end);
        if (e.id === 0x83) type = uintOf(head, e.body, e.end);
        if (e.id === 0x86) codec = ascii(head, e.body, e.end);
      });
      if (type === 2) audio = { num: num, codec: codec };
    });
    if (!audio) throw new Error('no audio');
    var family = audio.codec.split('/')[0];
    if (!MKV_AUDIO[family]) throw new Error('audio ' + audio.codec);
    var seconds = duration * scale / 1e9;
    var segStart = seg.body;
    var headEnd = firstCluster ? firstCluster.start : head.length;

    // Where the Cues (the file's time index) are, from the SeekHead.
    var cuesPos = -1;
    if (seek) {
      elements(head, seek.body, seek.end).forEach(function (e) {
        if (e.id !== 0x4DBB) return;
        var id = 0;
        var pos = -1;
        elements(head, e.body, e.end).forEach(function (x) {
          if (x.id === 0x53AB) id = uintOf(head, x.body, x.end);
          if (x.id === 0x53AC) pos = uintOf(head, x.body, x.end);
        });
        if (id === 0x1C53BB6B) cuesPos = pos;
      });
    }
    var cuesP;
    var inHead = kids.filter(function (e) { return e.id === 0x1C53BB6B && e.end <= head.length; })[0];
    if (inHead) cuesP = Promise.resolve({ b: head, el: inHead });
    else if (cuesPos >= 0) {
      cuesP = range(url, segStart + cuesPos, segStart + cuesPos + 15).then(function (h) {
        var id = vintId(h, 0);
        var sz = vintSize(h, id.len);
        var total = id.len + sz.len + sz.size;
        if (total > 16 * 1024 * 1024) throw new Error('cues too big');
        return range(url, segStart + cuesPos, segStart + cuesPos + total - 1).then(function (b) { return { b: b, el: elements(b, 0, b.length)[0] }; });
      });
    } else return Promise.reject(new Error('no cues'));
    return cuesP.then(function (c) {
      var points = [];
      elements(c.b, c.el.body, c.el.end).forEach(function (cp) {
        if (cp.id !== 0xBB) return;
        var time = 0;
        var pos = -1;
        elements(c.b, cp.body, cp.end).forEach(function (e) {
          if (e.id === 0xB3) time = uintOf(c.b, e.body, e.end);
          if (e.id === 0xB7) {
            var track = 0;
            var cpos = -1;
            elements(c.b, e.body, e.end).forEach(function (x) {
              if (x.id === 0xF7) track = uintOf(c.b, x.body, x.end);
              if (x.id === 0xF1) cpos = uintOf(c.b, x.body, x.end);
            });
            if (cpos >= 0 && (track === audio.num || pos < 0)) pos = cpos;
          }
        });
        if (pos >= 0) points.push({ t: time * scale / 1e9, pos: segStart + pos });
      });
      points.sort(function (a, b) { return a.t - b.t; });
      // One cluster per distinct position.
      var uniq = [];
      points.forEach(function (p) { if (!uniq.length || uniq[uniq.length - 1].pos !== p.pos) uniq.push(p); });
      if (uniq.length < 2) throw new Error('few cues');
      var header = range(url, 0, headEnd - 1);
      return {
        duration: seconds || (uniq[uniq.length - 1].t + 5),
        read: function (t0, secs) {
          var a = -1;
          for (var i = 0; i < uniq.length; i++) if (uniq[i].t <= t0) a = i;
          if (a < 0) a = 0;
          var z = a;
          while (z + 1 < uniq.length && uniq[z + 1].t < t0 + secs && uniq[z + 1].pos - uniq[a].pos < BUDGET) z++;
          var from = uniq[a].pos;
          var to = z + 1 < uniq.length ? uniq[z + 1].pos : from + BUDGET;
          if (to - from > BUDGET + 4 * 1024 * 1024) return Promise.resolve(null);
          var got = uniq[z].t + 1 - uniq[a].t;           // the time covered is at least this
          if (uniq[Math.min(z + 1, uniq.length - 1)].t - uniq[a].t < 40) return Promise.resolve(null);
          return Promise.all([header, range(url, from, to - 1)]).then(function (r) {
            return { data: join([r[0], r[1]]), startTime: uniq[a].t, got: got };
          });
        }
      };
    });
  }

  // ---------- progressive MPEG-TS ----------

  function ptsOf(b, from) {
    // Presentation time (seconds) of the first PES with a time stamp in the transport stream bytes, or null.
    var start = from || 0;
    while (start < 188 && !(b[start] === 0x47 && b[start + 188] === 0x47)) start++;
    for (var p = start; p + 188 <= b.length; p += 188) {
      if (b[p] !== 0x47 || !(b[p + 1] & 0x40)) continue;
      var afc = (b[p + 3] >> 4) & 3;
      var at = p + 4;
      if (afc === 2) continue;
      if (afc === 3) at += 1 + b[at];
      if (b[at] === 0 && b[at + 1] === 0 && b[at + 2] === 1 && (b[at + 7] & 0x80)) {
        var v = ((b[at + 9] & 0x0e) * 536870912) + (b[at + 10] * 4194304) + ((b[at + 11] & 0xfe) * 16384) + (b[at + 12] * 128) + (b[at + 13] >> 1);
        return v / 90000;
      }
    }
    return null;
  }
  function lastPts(b) {
    var start = 0;
    while (start < 188 && !(b[start] === 0x47 && b[start + 188] === 0x47)) start++;
    var best = null;
    for (var p = start; p + 188 <= b.length; p += 188) {
      if (b[p] !== 0x47 || !(b[p + 1] & 0x40)) continue;
      var afc = (b[p + 3] >> 4) & 3;
      var at = p + 4;
      if (afc === 2) continue;
      if (afc === 3) at += 1 + b[at];
      if (b[at] === 0 && b[at + 1] === 0 && b[at + 2] === 1 && (b[at + 7] & 0x80)) {
        best = ((b[at + 9] & 0x0e) * 536870912) + (b[at + 10] * 4194304) + ((b[at + 11] & 0xfe) * 16384) + (b[at + 12] * 128) + (b[at + 13] >> 1);
      }
    }
    return best === null ? null : best / 90000;
  }

  function tsSource(url, head) {
    return range(url, 0, 0).then(function (z) {
      var size = z.total;
      if (!size) throw new Error('no size');
      var first = ptsOf(head, 0);
      return range(url, Math.max(0, size - 700000), size - 1).then(function (tail) {
        var last = lastPts(tail);
        if (first === null || last === null || last <= first) throw new Error('no times');
        var duration = last - first;
        var rate = size / duration;                // bytes per second
        return {
          duration: duration,
          read: function (t0, secs) {
            var seconds = Math.min(secs, Math.floor(BUDGET / rate));
            if (seconds < 40) return Promise.resolve(null);
            var from = Math.floor(rate * t0 / 188) * 188;
            var to = Math.min(size - 1, from + Math.ceil(rate * seconds / 188) * 188 + 187);
            return range(url, from, to).then(function (b) {
              var firstHere = ptsOf(b, 0);
              var d = demuxTs(b);
              var at = d.firstPts !== null ? d.firstPts : firstHere;
              if (at === null) return null;
              return { data: d.es, startTime: at - first, kind: d.kind };
            });
          }
        };
      });
    });
  }

  // ---------- FLV and AVI (AAC or MP3 audio) ----------

  function u16le(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32le(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] * 16777216)) >>> 0; }

  // AudioSpecificConfig -> the fields an ADTS header needs (HE-AAC is described by its AAC-LC core).
  function ascInfo(asc) {
    if (!asc || asc.length < 2) throw new Error('aac without config');
    var type = asc[0] >> 3;
    if (type === 5 || type === 29) type = 2;
    if (type < 1 || type > 4) throw new Error('aac type ' + type);
    return { objectType: type, freqIndex: ((asc[0] & 7) << 1) | (asc[1] >> 7), channelConfig: (asc[1] >> 3) & 15 || 2 };
  }

  function flvTag(b, i) {
    var type = b[i];
    if (type !== 8 && type !== 9 && type !== 18) return null;
    if (b[i + 8] || b[i + 9] || b[i + 10]) return null;
    var size = (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
    if (i + 15 + size > b.length) return null;
    if (u32(b, i + 11 + size) !== 11 + size) return null;
    return { type: type, size: size, ts: ((b[i + 7] << 24) | (b[i + 4] << 16) | (b[i + 5] << 8) | b[i + 6]) / 1000, body: i + 11, next: i + 15 + size };
  }

  function flvSource(url, head) {
    return range(url, 0, 0).then(function (z) {
      var size = z.total;
      if (!size) throw new Error('no size');
      // First timestamps and the AAC configuration from the start of the file.
      var firstTs = null;
      var asc = null;
      var kind = null;
      var i = u32(head, 5) + 4;
      for (var guard = 0; guard < 400; guard++) {
        var t = flvTag(head, i);
        if (!t) break;
        if (firstTs === null) firstTs = t.ts;
        if (t.type === 8) {
          var fmt = head[t.body] >> 4;
          if (fmt === 10) { kind = 'aac'; if (head[t.body + 1] === 0) asc = head.slice(t.body + 2, t.body + t.size); }
          else if (fmt === 2) kind = 'mp3';
          else if (!kind) kind = 'other:' + fmt;
        }
        i = t.next;
      }
      if (kind !== 'aac' && kind !== 'mp3') throw new Error('flv audio ' + kind);
      var info = kind === 'aac' ? ascInfo(asc) : null;
      return range(url, Math.max(0, size - 4), size - 1).then(function (end) {
        var back = u32(end, 0);
        return range(url, size - 4 - back, size - 1).then(function (lastTag) {
          var lt = flvTag(lastTag, 0);
          if (!lt || firstTs === null) throw new Error('no times');
          var duration = lt.ts - firstTs;
          if (duration < 60) throw new Error('short');
          var rate = size / duration;
          return {
            duration: duration,
            read: function (t0, secs) {
              var seconds = Math.min(secs, Math.floor(BUDGET / rate));
              if (seconds < 40) return Promise.resolve(null);
              var from = Math.floor(rate * t0);
              var to = Math.min(size - 1, from + Math.ceil(rate * seconds * 1.05));
              return range(url, from, to).then(function (b) {
                var at = 0;
                var start = -1;
                for (; at < Math.min(b.length - 15, 400000); at++) {
                  var a = flvTag(b, at);
                  if (a && (a.next >= b.length || (b[a.next] === 8 || b[a.next] === 9 || b[a.next] === 18))) { start = at; break; }
                }
                if (start < 0) return null;
                var parts = [];
                var first = null;
                var pos = start;
                for (;;) {
                  var tag = flvTag(b, pos);
                  if (!tag) break;
                  if (tag.type === 8) {
                    var f = b[tag.body] >> 4;
                    var data = null;
                    if (f === 2 && kind === 'mp3') data = b.subarray(tag.body + 1, tag.body + tag.size);
                    else if (f === 10 && kind === 'aac' && b[tag.body + 1] === 1) {
                      var raw = b.subarray(tag.body + 2, tag.body + tag.size);
                      parts.push(MF.mp4audio.adts(info, raw.length));
                      data = raw;
                    }
                    if (data && data.length) {
                      if (first === null) first = tag.ts;
                      parts.push(data);
                    }
                  }
                  pos = tag.next;
                }
                if (first === null) return null;
                return { data: join(parts), startTime: first - firstTs };
              });
            }
          };
        });
      });
    });
  }

  // AVI: the index at the end lists every chunk, so the audio chunks of a window are picked out of the bytes around them.
  function aviSource(url, head) {
    var streams = [];
    var moviAt = -1;
    var moviSize = 0;
    var cur = null;
    // Walk the header lists.
    (function walk(from, to) {
      var p = from;
      while (p + 8 <= to) {
        var id = ascii(head, p, p + 4);
        var sz = u32le(head, p + 4);
        if (id === 'LIST') {
          var kindId = ascii(head, p + 8, p + 12);
          if (kindId === 'movi') { moviAt = p + 8; moviSize = sz; return; }
          if (kindId === 'strl') cur = { index: streams.length };
          if (kindId === 'strl') streams.push(cur);
          walk(p + 12, Math.min(to, p + 8 + sz));
        } else if (id === 'strh' && cur) {
          cur.type = ascii(head, p + 8, p + 12);
          cur.scale = u32le(head, p + 28);
          cur.rate = u32le(head, p + 32);
          cur.sampleSize = u32le(head, p + 52);
        } else if (id === 'strf' && cur && cur.type === 'auds') {
          cur.tag = u16le(head, p + 8);
          var extra = u16le(head, p + 24);
          cur.extra = head.slice(p + 26, p + 26 + extra);
        }
        p += 8 + sz + (sz & 1);
      }
    })(12, head.length);
    var audio = streams.filter(function (s) { return s.type === 'auds'; })[0];
    if (!audio || moviAt < 0) throw new Error('avi without audio');
    var kind = audio.tag === 0x55 ? 'mp3' : (audio.tag === 0xFF || audio.tag === 0x1601 || audio.tag === 0x00FF) ? 'aac' : null;
    if (!kind) throw new Error('avi audio 0x' + audio.tag.toString(16));
    var info = kind === 'aac' ? ascInfo(audio.extra) : null;
    var tagId = ('0' + audio.index).slice(-2) + 'wb';
    var idxAt = moviAt - 8 + 8 + moviSize + (moviSize & 1);
    return range(url, idxAt, idxAt + 7).then(function (h) {
      if (ascii(h, 0, 4) !== 'idx1') throw new Error('avi without index');
      var n = u32le(h, 4);
      if (n > 1500000) throw new Error('index too large');
      return range(url, idxAt + 8, idxAt + 8 + n - 1).then(function (ix) {
        var chunks = [];
        var bytes = 0;
        var count = 0;
        var relative = null;
        for (var k = 0; k + 16 <= ix.length; k += 16) {
          if (ascii(ix, k, k + 4) !== tagId) continue;
          var off = u32le(ix, k + 8);
          var len = u32le(ix, k + 12);
          chunks.push({ off: off, len: len, time: audio.sampleSize ? bytes / audio.sampleSize * audio.scale / audio.rate : count * audio.scale / audio.rate });
          bytes += len;
          count++;
        }
        if (!chunks.length) throw new Error('no audio chunks');
        var duration = chunks[chunks.length - 1].time;
        function absolute(c) { return relative ? moviAt + c.off : c.off; }
        // Offsets are normally counted from the 'movi' tag; some files use the start of the file.
        return range(url, moviAt + chunks[0].off, moviAt + chunks[0].off + 3).then(function (probe) {
          relative = ascii(probe, 0, 4) === tagId;
          return {
            duration: duration,
            read: function (t0, secs) {
              var list = chunks.filter(function (c) { return c.time >= t0 && c.time < t0 + secs; });
              if (list.length < 2) return Promise.resolve(null);
              var from = absolute(list[0]);
              var to = absolute(list[list.length - 1]) + 8 + list[list.length - 1].len;
              if (to - from > BUDGET) {
                var cut = Math.floor(list.length * BUDGET / (to - from));
                if (cut < 400) return Promise.resolve(null);
                list = list.slice(0, cut);
                to = absolute(list[list.length - 1]) + 8 + list[list.length - 1].len;
              }
              return range(url, from, to - 1).then(function (b) {
                var parts = [];
                list.forEach(function (c) {
                  var o = absolute(c) - from + 8;
                  var d = b.subarray(o, o + c.len);
                  if (!d.length) return;
                  if (kind === 'aac') parts.push(MF.mp4audio.adts(info, d.length));
                  parts.push(d);
                });
                return { data: join(parts), startTime: list[0].time };
              });
            }
          };
        });
      });
    });
  }

  // ---------- choosing the reader ----------

  function open(url) {
    if (sources[url]) return sources[url];
    sources[url] = (/\.m3u8(\?|#|$)/i.test(url) ? Promise.resolve(null) : range(url, 0, 262143)).then(function (head) {
      if (!head) return hlsSource(url);
      var sig4 = ascii(head, 0, 4);
      if (head.length > 8 && /^(ftyp|moov|mdat|free|wide|skip)$/.test(ascii(head, 4, 8))) {
        return MF.mp4audio.duration(url).then(function (d) {
          return { duration: d, read: function (t0, secs) { return MF.mp4audio.read(url, t0, secs); } };
        });
      }
      if (head[0] === 0x1A && head[1] === 0x45 && head[2] === 0xDF && head[3] === 0xA3) return matroskaSource(url, head);
      if (head[0] === 0x47 && head[188] === 0x47 && head[376] === 0x47) return tsSource(url, head);
      if (sig4 === '#EXT') return hlsSource(url);
      if (sig4.slice(0, 3) === 'FLV') return flvSource(url, head);
      if (sig4 === 'RIFF' && ascii(head, 8, 12) === 'AVI ') return aviSource(url, head);
      if (sig4 === 'RIFF') throw new Error('wav');
      if (head[0] === 0x30 && head[1] === 0x26 && head[2] === 0xB2 && head[3] === 0x75) throw new Error('wmv');
      throw new Error('unknown format');
    });
    sources[url].catch(function () { /* kept as the answer, so it is not tried again */ });
    return sources[url];
  }

  MF.mediaaudio = {
    // Seconds of video, or rejects when this address cannot be read.
    duration: function (url) { return open(url).then(function (s) { return s.duration; }); },
    // { levels, t0 } for `seconds` of sound from t0 (t0 is where the first level really starts), or null.
    levels: function (url, t0, seconds) {
      return open(url).then(function (s) {
        return s.read(t0, seconds).then(function (r) {
          if (!r || !r.data || !r.data.length) return null;
          return levelsOf(r.data).then(function (levels) { return { levels: levels, t0: r.startTime }; });
        });
      });
    },
    plausible: function (url) { return /^https?:/i.test(url || '') && !/^blob:/i.test(url); },
    forget: function () { sources = {}; },
    // for tests
    _demuxTs: demuxTs
  };
})();
