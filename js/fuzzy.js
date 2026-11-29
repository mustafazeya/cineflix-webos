// Forgiving search. TMDB only matches words that start exactly as typed, so a typo ("avangers"), a swapped letter
// ("inceptoin") or a half-remembered word finds nothing. This builds a few likely corrections of the typed text, which are
// searched too, and ranks every candidate by how close its title is to what was typed.
(function () {
  'use strict';

  var MF = window.MF = window.MF || {};

  var VOWELS = 'aeiou';
  var MAX_VARIANTS = 24;

  function norm(s) {
    var t = String(s || '').toLowerCase().replace(/&/g, ' and ');
    if (t.normalize) t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return t.replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function lev(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    var prev = [];
    var i;
    var j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      var cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function ratio(a, b) {
    var n = Math.max(a.length, b.length);
    return n ? 1 - lev(a, b) / n : 1;
  }

  // 0..1: how well a title matches the typed text. A title that starts with the text, or has the text as a word, is a full match.
  function similarity(query, title) {
    var q = norm(query);
    var t = norm(title);
    if (!q || !t) return 0;
    if (t === q || t.indexOf(q) === 0) return 1;
    if ((' ' + t + ' ').indexOf(' ' + q) >= 0) return 0.95;
    var best = ratio(q, t);
    // Someone typing the beginning of a title with a slip in it.
    if (t.length > q.length) best = Math.max(best, 0.95 * ratio(q, t.slice(0, q.length)));
    // Each typed word against the closest word of the title.
    var qw = q.split(' ');
    var tw = t.split(' ');
    var sum = 0;
    qw.forEach(function (w) {
      var top = 0;
      tw.forEach(function (x) { top = Math.max(top, ratio(w, x), x.length > w.length ? 0.95 * ratio(w, x.slice(0, w.length)) : 0); });
      sum += top;
    });
    return Math.max(best, 0.9 * (sum / qw.length));
  }

  // Likely corrections of one word, as lists: swapped neighbours, another vowel, a letter fewer, a doubled or an added letter, a shorter start.
  function wordVariants(word) {
    var swaps = [];
    var vowels = [];
    var fewer = [];
    var doubles = [];
    var adds = [];
    var starts = [];
    var i;
    for (i = 0; i < word.length - 1; i++) {
      if (word.charAt(i) !== word.charAt(i + 1)) swaps.push(word.slice(0, i) + word.charAt(i + 1) + word.charAt(i) + word.slice(i + 2));
    }
    // The first letter is rarely the slip.
    for (i = 1; i < word.length; i++) {
      if (VOWELS.indexOf(word.charAt(i)) < 0) continue;
      for (var v = 0; v < VOWELS.length; v++) if (VOWELS.charAt(v) !== word.charAt(i)) vowels.push(word.slice(0, i) + VOWELS.charAt(v) + word.slice(i + 1));
    }
    for (i = 1; i < word.length; i++) fewer.push(word.slice(0, i) + word.slice(i + 1));
    // A doubled letter ("wal" for "wall") and a missing vowel or common consonant ("hest" for "heist", "jon" for "john").
    for (i = 1; i <= word.length; i++) doubles.push(word.slice(0, i) + word.charAt(i - 1) + word.slice(i));
    // One letter at a time at every place, the likeliest missing letters first.
    'hcieaorlkn'.split('').forEach(function (c) {
      for (i = 1; i <= word.length; i++) adds.push(word.slice(0, i) + c + word.slice(i));
    });
    for (var keep = word.length - 1; keep >= Math.max(word.length <= 3 ? 2 : 3, word.length - 3); keep--) starts.push(word.slice(0, keep));
    // One of each kind in turn, so a small budget still tries every kind of slip.
    var out = [];
    var lists = [swaps, vowels, fewer, doubles, adds, starts];
    for (var n = 0; lists.some(function (l) { return n < l.length; }); n++) {
      lists.forEach(function (l) { if (n < l.length) out.push(l[n]); });
    }
    return out;
  }

  // Other texts worth searching for the typed one, best guesses first.
  function variants(query) {
    var q = norm(query);
    var words = q ? q.split(' ') : [];
    var out = [];
    var seen = {};
    seen[q] = true;
    function add(s) {
      s = s.trim();
      if (s && s.length >= 2 && !seen[s]) { seen[s] = true; out.push(s); }
    }
    // The word being typed (the last) first, then the longest of the others: any of them may hold the slip.
    var order = words.map(function (w, i) { return i; }).filter(function (i) { return words[i].length >= 3; })
      .sort(function (a, b) { return ((b === words.length - 1) - (a === words.length - 1)) || (words[b].length - words[a].length); });
    var perWord = order.map(function (i) {
      return wordVariants(words[i]).map(function (w) { return words.slice(0, i).concat(w, words.slice(i + 1)).join(' '); });
    });
    // A long word on its own often finds the title ("money" for "money hest"); the ranking then sorts out the rest.
    if (words.length > 1) {
      words.slice().sort(function (a, b) { return b.length - a.length; }).forEach(function (w) { if (w.length >= 4) add(w); });
      add(words.slice(0, -1).join(' '));
    }
    // Share the rest of the budget between words: one guess for each in turn.
    for (var n = 0; perWord.some(function (l) { return n < l.length; }); n++) {
      perWord.forEach(function (l) { if (n < l.length) add(l[n]); });
    }
    return out.slice(0, MAX_VARIANTS);
  }

  MF.fuzzy = { norm: norm, lev: lev, similarity: similarity, variants: variants, MAX_VARIANTS: MAX_VARIANTS };
})();
