/* Reads a stretch of a progressive MP4's sound without playing it.
 *
 * Part of js/mediaaudio.js, which turns the bytes into speech levels. This file knows the MP4 family (mp4, m4v, mov, 3gp, f4v, ...): it
 * fetches the file's index (the "moov" box), works out where the audio samples of a time window are and fetches only those byte ranges.
 *
 * This does not depend on the page's own player, on playback, or on the page letting the app look into its frame, so the subtitles can be
 * aligned for the whole video as soon as they are turned on, wherever the viewer is in it. Nothing is stored: only the level numbers are kept.
 * AAC and MP3 audio are handled; any other audio (AC-3, E-AC-3, Opus, FLAC...) makes the read fail so another way is used.
 */
(function () {
  'use strict';

  var BIN = 0.1;
  var cache = {};            // url -> parsed index (or a failure)

  function u32(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
  function u64(b, o) { return u32(b, o) * 4294967296 + u32(b, o + 4); }
  function tag(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }

  function range(url, from, to) {
    return fetch(url, { headers: { Range: 'bytes=' + from + '-' + to } }).then(function (res) {
      if (!(res.status === 206 || (res.status === 200 && from === 0))) throw new Error('range ' + res.status);
      return res.arrayBuffer();
    }).then(function (buf) { return new Uint8Array(buf); });
  }

  // The children of a box region: [{ type, start, end, body }] (start..end is the whole box, body is after its header).
  function boxes(b, from, to) {
    var out = [];
    var p = from;
    while (p + 8 <= to) {
      var size = u32(b, p);
      var type = tag(b, p + 4);
      var head = 8;
      if (size === 1) { size = u64(b, p + 8); head = 16; } else if (size === 0) size = to - p;
      if (size < head || p + size > to + 0) { if (size < head) break; size = to - p; }
      out.push({ type: type, start: p, end: p + size, body: p + head });
      p += size;
    }
    return out;
  }
  function find(list, type) { for (var i = 0; i < list.length; i++) if (list[i].type === type) return list[i]; return null; }

  // Where the moov box is: walk the top-level boxes with small reads.
  function locateMoov(url) {
    var pos = 0;
    function step(guard) {
      if (guard > 40) return Promise.reject(new Error('no moov'));
      return range(url, pos, pos + 15).then(function (b) {
        if (b.length < 8) throw new Error('short');
        var size = u32(b, 0);
        var type = tag(b, 4);
        if (size === 1 && b.length >= 16) size = u64(b, 8);
        if (type === 'moov') return { start: pos, size: size };
        if (size < 8) throw new Error('bad box');
        pos += size;
        return step(guard + 1);
      });
    }
    return step(0);
  }

  function parseIndex(m, base) {
    // m is the whole moov box bytes (header included).
    var top = boxes(m, 8, m.length);
    var traks = top.filter(function (x) { return x.type === 'trak'; });
    var mvhd = find(top, 'mvhd');
    var movieDuration = 0;
    if (mvhd) {
      var ver = m[mvhd.body];
      var ts = u32(m, mvhd.body + (ver === 1 ? 20 : 12));
      var du = ver === 1 ? u64(m, mvhd.body + 24) : u32(m, mvhd.body + 16);
      movieDuration = ts ? du / ts : 0;
    }
    for (var i = 0; i < traks.length; i++) {
      var tr = boxes(m, traks[i].body, traks[i].end);
      var mdia = find(tr, 'mdia');
      if (!mdia) continue;
      var md = boxes(m, mdia.body, mdia.end);
      var hdlr = find(md, 'hdlr');
      if (!hdlr || tag(m, hdlr.body + 8) !== 'soun') continue;
      var mdhd = find(md, 'mdhd');
      var mv = m[mdhd.body];
      var timescale = u32(m, mdhd.body + (mv === 1 ? 20 : 12));
      var minf = find(md, 'minf');
      var stbl = find(boxes(m, minf.body, minf.end), 'stbl');
      var st = boxes(m, stbl.body, stbl.end);
      var info = { timescale: timescale, movieDuration: movieDuration, base: base };

      // Audio configuration (esds inside mp4a).
      var stsd = find(st, 'stsd');
      var entry = boxes(m, stsd.body + 8, stsd.end)[0];
      if (!entry || entry.type !== 'mp4a') throw new Error('audio ' + (entry ? entry.type.trim() : 'none'));
      var channels = (m[entry.body + 16] << 8) | m[entry.body + 17];
      // QuickTime files use sound description versions 1 and 2, which are longer, and keep the esds inside a wave box.
      var version = (m[entry.body + 8] << 8) | m[entry.body + 9];
      var inner = boxes(m, entry.body + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0), entry.end);
      var esds = find(inner, 'esds');
      var wave = find(inner, 'wave');
      if (!esds && wave) esds = find(boxes(m, wave.body, wave.end), 'esds');
      if (!esds) throw new Error('audio without esds');
      // Descriptors: ES (0x03) > DecoderConfig (0x04, first byte is the object type) > DecoderSpecificInfo (0x05, the AudioSpecificConfig).
      var p = esds.body + 4;
      var asc = null;
      var oti = 0x40;
      while (p < esds.end - 2) {
        var t = m[p];
        var len = 0;
        var q = p + 1;
        for (var k = 0; k < 4; k++) { var c = m[q++]; len = (len << 7) | (c & 0x7f); if (!(c & 0x80)) break; }
        if (t === 0x03) { p = q + 3; continue; }
        if (t === 0x04) { oti = m[q]; p = q + 13; continue; }
        if (t === 0x05) { asc = m.slice(q, q + len); break; }
        p = q + len;
      }
      if (oti === 0x6b || oti === 0x69) {
        info.codec = 'mp3';
      } else if (oti === 0x40 || oti === 0x66 || oti === 0x67 || oti === 0x68) {
        info.codec = 'aac';
        if (!asc || asc.length < 2) throw new Error('aac without config');
        info.objectType = asc[0] >> 3;
        info.freqIndex = ((asc[0] & 7) << 1) | (asc[1] >> 7);
        info.channelConfig = (asc[1] >> 3) & 15 || channels;
        // HE-AAC (types 5 and 29) is an AAC-LC core at half the sample rate plus a high-band extension. The speech band is all in the
        // core, and a decoder finds the extension by itself in an ADTS stream, so the core is described.
        if (info.objectType === 5 || info.objectType === 29) info.objectType = 2;
        if (info.objectType < 1 || info.objectType > 4) throw new Error('aac type ' + info.objectType);
      } else {
        throw new Error('audio type ' + oti);
      }

      // Sample tables.
      var stts = find(st, 'stts');
      var stsc = find(st, 'stsc');
      var stsz = find(st, 'stsz');
      var stco = find(st, 'stco') || find(st, 'co64');
      if (!stts || !stsc || !stsz || !stco) throw new Error('no sample tables');
      var n = u32(m, stts.body + 4);
      if (!n) throw new Error('fragmented');
      info.stts = [];
      for (var a = 0; a < n; a++) info.stts.push([u32(m, stts.body + 8 + a * 8), u32(m, stts.body + 12 + a * 8)]);
      n = u32(m, stsc.body + 4);
      info.stsc = [];
      for (a = 0; a < n; a++) info.stsc.push([u32(m, stsc.body + 8 + a * 12), u32(m, stsc.body + 12 + a * 12)]);
      var fixed = u32(m, stsz.body + 4);
      var count = u32(m, stsz.body + 8);
      info.sizes = new Uint32Array(count);
      for (a = 0; a < count; a++) info.sizes[a] = fixed || u32(m, stsz.body + 12 + a * 4);
      n = u32(m, stco.body + 4);
      info.chunks = new Float64Array(n);
      var wide = stco.type === 'co64';
      for (a = 0; a < n; a++) info.chunks[a] = wide ? u64(m, stco.body + 8 + a * 8) : u32(m, stco.body + 8 + a * 4);
      return info;
    }
    return null;
  }

  function index(url) {
    if (cache[url]) return cache[url];
    cache[url] = locateMoov(url).then(function (loc) {
      if (loc.size > 40 * 1024 * 1024) throw new Error('moov too big');
      return range(url, loc.start, loc.start + loc.size - 1);
    }).then(function (m) {
      var info = parseIndex(m, 0);
      if (!info) throw new Error('no usable audio');
      return info;
    });
    cache[url].catch(function () { /* kept as the answer, so it is not tried again */ });
    return cache[url];
  }

  // The samples between two times: [{ offset, size }], and the time of the first one.
  function samplesBetween(info, t0, t1) {
    var ts = info.timescale;
    var from = Math.floor(t0 * ts);
    var to = Math.ceil(t1 * ts);
    var idx = 0;
    var time = 0;
    var first = -1;
    var firstTime = 0;
    var last = -1;
    outer:
    for (var i = 0; i < info.stts.length; i++) {
      var cnt = info.stts[i][0];
      var delta = info.stts[i][1];
      // Skip whole runs that end before the window.
      if (time + cnt * delta <= from) { idx += cnt; time += cnt * delta; continue; }
      for (var j = 0; j < cnt; j++) {
        if (time + delta > from && first < 0) { first = idx; firstTime = time / ts; }
        if (time >= to) { last = idx - 1; break outer; }
        idx++;
        time += delta;
      }
    }
    if (first < 0) return null;
    if (last < 0) last = idx - 1;
    // Chunk of each sample: expand the sample-to-chunk table lazily.
    var out = [];
    var sample = 0;
    var s = info.stsc;
    for (var c = 0; c < info.chunks.length; c++) {
      var perChunk = 0;
      for (var k = s.length - 1; k >= 0; k--) { if (c + 1 >= s[k][0]) { perChunk = s[k][1]; break; } }
      if (sample + perChunk <= first) { sample += perChunk; continue; }
      var off = info.chunks[c];
      for (var q = 0; q < perChunk; q++) {
        if (sample >= first && sample <= last) out.push({ offset: off, size: info.sizes[sample] });
        off += info.sizes[sample];
        sample++;
        if (sample > last) break;
      }
      if (sample > last) break;
    }
    return { samples: out, startTime: firstTime };
  }

  // Several byte ranges in one request (a "multipart/byteranges" answer). The audio of a window is spread over thousands of tiny pieces
  // between the video frames, so one request per piece would be far too slow. Resolves { start: bytes } or rejects when the server
  // answers with the whole file or a single range.
  function multiRange(url, runs) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var spec = runs.map(function (r) { return r.start + '-' + (r.end - 1); }).join(',');
    return fetch(url, { headers: { Range: 'bytes=' + spec }, signal: ctl ? ctl.signal : undefined }).then(function (res) {
      var ct = res.headers.get('content-type') || '';
      var m = /boundary=("?)([^";]+)\1/i.exec(ct);
      if (res.status !== 206) { if (ctl) ctl.abort(); throw new Error('nomulti'); }
      return res.arrayBuffer().then(function (buf) {
        var b = new Uint8Array(buf);
        var out = {};
        if (!m) {
          var cr = /bytes\s+(\d+)-(\d+)/i.exec(res.headers.get('content-range') || '');
          if (!cr || runs.length > 1) throw new Error('nomulti');
          out[cr[1]] = b;
          return out;
        }
        var marker = '--' + m[2];
        var pos = 0;
        function indexOf(str, from) {
          var first = str.charCodeAt(0);
          for (var i = from; i <= b.length - str.length; i++) {
            if (b[i] !== first) continue;
            var ok = true;
            for (var k = 1; k < str.length; k++) if (b[i + k] !== str.charCodeAt(k)) { ok = false; break; }
            if (ok) return i;
          }
          return -1;
        }
        while (true) {
          var at = indexOf(marker, pos);
          if (at < 0) break;
          var headEnd = indexOf('\r\n\r\n', at);
          if (headEnd < 0) break;
          var head = '';
          for (var h = at; h < headEnd; h++) head += String.fromCharCode(b[h]);
          var r = /Content-Range:\s*bytes\s+(\d+)-(\d+)/i.exec(head);
          if (!r) break;
          var from = Number(r[1]);
          var len = Number(r[2]) - from + 1;
          out[from] = b.subarray(headEnd + 4, headEnd + 4 + len);
          pos = headEnd + 4 + len;
        }
        return out;
      });
    });
  }

  function fetchSamples(url, list) {
    // Merge neighbours into runs, then fetch the runs in batches of several ranges per request.
    var runs = [];
    var cur = null;
    list.forEach(function (x) {
      if (cur && x.offset === cur.end) { cur.end += x.size; cur.items.push(x); }
      else { cur = { start: x.offset, end: x.offset + x.size, items: [x] }; runs.push(cur); }
    });
    var data = {};
    var batches = [];
    for (var i = 0; i < runs.length; i += 40) batches.push(runs.slice(i, i + 40));
    var next = 0;
    var single = false;
    function worker() {
      if (next >= batches.length) return Promise.resolve();
      var batch = batches[next++];
      var job = single ? fetchEach(batch) : multiRange(url, batch).catch(function (e) {
        if (!e || e.message !== 'nomulti') throw e;
        single = true;
        return fetchEach(batch);
      });
      return job.then(function (got) { Object.keys(got).forEach(function (k) { data[k] = got[k]; }); return worker(); });
    }
    function fetchEach(batch) {
      var got = {};
      return Promise.all(batch.map(function (r) { return range(url, r.start, r.end - 1).then(function (b) { got[r.start] = b; }); })).then(function () { return got; });
    }
    var pool = [];
    for (var w = 0; w < 4; w++) pool.push(worker());
    return Promise.all(pool).then(function () {
      return { runs: runs, data: runs.map(function (r) { var d = data[r.start]; if (!d) throw new Error('missing bytes'); return d; }) };
    });
  }

  function adts(info, size) {
    var len = size + 7;
    var h = new Uint8Array(7);
    h[0] = 0xff;
    h[1] = 0xf1;
    h[2] = ((info.objectType - 1) << 6) | (info.freqIndex << 2) | (info.channelConfig >> 2);
    h[3] = ((info.channelConfig & 3) << 6) | (len >> 11);
    h[4] = (len >> 3) & 0xff;
    h[5] = ((len & 7) << 5) | 0x1f;
    h[6] = 0xfc;
    return h;
  }

  // The audio of a time window as a stream a decoder understands: ADTS frames (AAC) or raw MP3 frames. Resolves { data, startTime }.
  function read(url, t0, seconds) {
    return index(url).then(function (info) {
      var win = samplesBetween(info, t0, t0 + seconds);
      if (!win || !win.samples.length) return null;
      return fetchSamples(url, win.samples).then(function (got) {
        var parts = [];
        var total = 0;
        got.runs.forEach(function (run, i) {
          var data = got.data[i];
          var at = 0;
          run.items.forEach(function (it) {
            if (info.codec === 'aac') { var head = adts(info, it.size); parts.push(head); total += 7; }
            parts.push(data.subarray(at, at + it.size));
            total += it.size;
            at += it.size;
          });
        });
        var all = new Uint8Array(total);
        var o = 0;
        parts.forEach(function (p) { all.set(p, o); o += p.length; });
        return { data: all, startTime: win.startTime };
      });
    });
  }

  MF.mp4audio = {
    read: read,
    adts: adts,
    // Length of the video in seconds, from the file's index.
    duration: function (url) { return index(url).then(function (i) { return i.movieDuration; }); },
    // Is this a progressive MP4 address (not a stream or a blob)?
    forget: function () { cache = {}; },
    // for tests
    _index: index
  };
})();
