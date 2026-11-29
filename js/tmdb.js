(function () {
  'use strict';

  var MF = window.MF;
  var cache = {};

  function ttl() {
    return Math.max(5, Number(MF.settings.refreshMinutes) || 60) * 60 * 1000;
  }

  function request(path, params) {
    var s = MF.settings;
    if (!s.tmdbKey) return Promise.reject(new Error('Add your TMDB key in Settings'));

    params = Object.assign({ language: s.language }, params || {});
    if (MF.kids.active()) params.include_adult = false;
    var headers = { Accept: 'application/json' };
    // v4 read access tokens are long JWTs; v3 keys are 32 hex chars.
    if (s.tmdbKey.length > 40) headers.Authorization = 'Bearer ' + s.tmdbKey;
    else params.api_key = s.tmdbKey;

    var query = Object.keys(params)
      .filter(function (k) { return params[k] !== undefined && params[k] !== null && params[k] !== ''; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); })
      .join('&');
    var url = s.tmdbBase.replace(/\/$/, '') + path + (query ? '?' + query : '');

    var hit = cache[url];
    if (hit && Date.now() - hit.at < ttl()) return hit.promise;

    var promise = fetch(url, { headers: headers }).then(function (res) {
      if (!res.ok) throw new Error('TMDB request failed (' + res.status + ')');
      return res.json();
    });
    cache[url] = { at: Date.now(), promise: promise };
    promise.catch(function () { delete cache[url]; });
    return promise;
  }

  function tag(type) {
    return function (data) {
      (data.results || []).forEach(function (r) {
        if (!r.media_type) r.media_type = type;
      });
      return data;
    };
  }

  function playable(data) {
    data.results = (data.results || []).filter(function (r) {
      return (r.media_type === 'movie' || r.media_type === 'tv') && (r.poster_path || r.backdrop_path);
    });
    return data;
  }

  // A kids profile only ever gets titles that pass the kids filter.
  function safe(opts) {
    return function (data) { return MF.kids.filterResults(data, opts); };
  }

  // Popular and top rated titles, kept on the TV for a week. Searching them locally finds titles that were typed with a slip
  // TMDB's own search cannot read (it only matches words that start exactly as typed).
  var POOL_KEY = 'mfc.titles';
  var POOL_DAYS = 7;
  var POOL_PAGES = 15;
  var poolPromise = null;

  function slimTitle(r, type) {
    return {
      id: r.id, media_type: type, title: r.title, name: r.name, original_title: r.original_title, original_name: r.original_name,
      poster_path: r.poster_path, backdrop_path: r.backdrop_path, vote_average: r.vote_average, release_date: r.release_date,
      first_air_date: r.first_air_date, genre_ids: r.genre_ids, popularity: r.popularity
    };
  }

  function loadPool() {
    if (poolPromise) return poolPromise;
    try {
      var saved = JSON.parse(localStorage.getItem(POOL_KEY));
      if (saved && saved.language === MF.settings.language && Date.now() - saved.at < POOL_DAYS * 86400000) {
        poolPromise = Promise.resolve(saved.items);
        return poolPromise;
      }
    } catch (e) { /* load it again */ }
    var jobs = [];
    ['movie', 'tv'].forEach(function (type) {
      ['popular', 'top_rated'].forEach(function (kind) {
        for (var page = 1; page <= POOL_PAGES; page++) {
          jobs.push(request('/' + type + '/' + kind, { page: page }).then(function (d) {
            return (d.results || []).filter(function (r) { return r.poster_path || r.backdrop_path; }).map(function (r) { return slimTitle(r, this); }, type);
          }.bind(null), function () { return []; }));
        }
      });
    });
    poolPromise = Promise.all(jobs).then(function (lists) {
      var seen = {};
      var items = [];
      lists.forEach(function (list) {
        list.forEach(function (r) {
          var k = r.media_type + ':' + r.id;
          if (!seen[k]) { seen[k] = true; items.push(r); }
        });
      });
      if (items.length) {
        try { localStorage.setItem(POOL_KEY, JSON.stringify({ at: Date.now(), language: MF.settings.language, items: items })); } catch (e) { /* too big or blocked: kept in memory only */ }
      } else {
        poolPromise = null;
      }
      return items;
    });
    return poolPromise;
  }

  MF.tmdb = {
    clearCache: function () { cache = {}; },

    img: function (path, size) {
      return path ? MF.settings.tmdbImageBase + (size || 'w342') + path : '';
    },

    trending: function (type, window_) {
      return request('/trending/' + (type || 'all') + '/' + (window_ || 'day')).then(tag(type)).then(playable).then(safe());
    },

    // kind: popular | top_rated | now_playing | upcoming | on_the_air | airing_today
    list: function (type, kind, page) {
      return request('/' + type + '/' + kind, { page: page || 1, region: MF.settings.region }).then(tag(type)).then(playable).then(safe());
    },

    discover: function (type, params) {
      var p = MF.kids.params(type, Object.assign({ sort_by: 'popularity.desc', 'vote_count.gte': 50 }, params));
      // Movie discover already applies the certification limit for kids; TV discover cannot, so TV is checked title by title.
      return request('/discover/' + type, p).then(tag(type)).then(playable).then(safe({ trusted: type === 'movie' }));
    },

    details: function (type, id) {
      var extra = type === 'movie' ? 'credits,videos,recommendations,release_dates' : 'credits,videos,recommendations,content_ratings';
      return request('/' + type + '/' + id, { append_to_response: extra }).then(function (d) {
        d.media_type = type;
        MF.kids.verify(type, d);
        if (d.recommendations) tag(type)(d.recommendations);
        return d;
      });
    },

    // YouTube clips of a title (trailers, teasers). English ones are included when the chosen language has none.
    videos: function (type, id) {
      return request('/' + type + '/' + id + '/videos', { include_video_language: (MF.settings.language || 'en').slice(0, 2) + ',en,null' });
    },

    // Just the certification of a title, for checking kid-safety without loading the whole details page.
    safety: function (type, id) {
      return request('/' + type + '/' + id, { append_to_response: type === 'movie' ? 'release_dates' : 'content_ratings' });
    },

    // Titles like this one: TMDB recommendations, topped up with similar titles when there are few.
    related: function (type, id) {
      function load(kind) {
        return request('/' + type + '/' + id + '/' + kind).then(tag(type)).then(playable).then(safe()).then(function (d) { return d.results; }, function () { return []; });
      }
      return load('recommendations').then(function (list) {
        if (list.length >= 8) return list;
        return load('similar').then(function (more) {
          var seen = {};
          list.forEach(function (i) { seen[i.id] = true; });
          return list.concat(more.filter(function (i) { return !seen[i.id]; }));
        });
      });
    },

    season: function (id, number) {
      return request('/tv/' + id + '/season/' + number);
    },

    // Title logo (transparent PNG) in the UI language or English, best voted first.
    logo: function (type, id) {
      var lang = (MF.settings.language || 'en').slice(0, 2);
      return request('/' + type + '/' + id + '/images', { language: null, include_image_language: lang + ',en,null' }).then(function (d) {
        var logos = (d.logos || []).filter(function (l) { return /\.png$/i.test(l.file_path); });
        var rank = function (l) { return l.iso_639_1 === lang ? 2 : (l.iso_639_1 === 'en' ? 1 : 0); };
        logos.sort(function (a, b) { return rank(b) - rank(a) || (b.vote_average || 0) - (a.vote_average || 0); });
        return logos[0] ? logos[0].file_path : null;
      }, function () { return null; });
    },

    // id -> name for movie and TV genres (used in hero and card meta lines).
    genreNames: function () {
      return Promise.all([this.genres('movie'), this.genres('tv')]).then(function (lists) {
        var map = {};
        lists[0].concat(lists[1]).forEach(function (g) { map[g.id] = g.name; });
        return map;
      });
    },

    genres: function (type) {
      return request('/genre/' + type + '/list').then(function (d) { return d.genres || []; });
    },

    searchPerson: function (query) {
      return request('/search/person', { query: query, include_adult: false });
    },

    popularPeople: function () {
      return request('/person/popular');
    },

    personCredits: function (id, type) {
      return request('/person/' + id + '/' + (type === 'tv' ? 'tv_credits' : 'movie_credits'));
    },

    search: function (query) {
      var F = MF.fuzzy;
      function find(q) {
        return request('/search/multi', { query: q, include_adult: false }).then(playable).then(safe());
      }
      function best(r) {
        var names = [r.title || r.name, r.original_title || r.original_name].filter(Boolean);
        return Math.max.apply(null, names.map(function (n) { return F.similarity(query, n); }));
      }
      return find(query).then(function (data) {
        var results = data.results || [];
        var close = results.filter(function (r) { return best(r) >= 0.8; }).length;
        // Plenty of close matches: TMDB understood the text, nothing to correct.
        if (results.length >= 5 && close >= 3) return data;
        // Otherwise also try likely corrections of what was typed, and the popular titles known on this TV (they catch
        // slips no correction guesses, such as a missing letter), and rank everything by how close the title is.
        var tries = F.variants(query).map(function (v) { return find(v).then(function (d) { return d.results || []; }, function () { return []; }); });
        return Promise.all([Promise.all(tries), loadPool().then(function (pool) {
          var hits = pool.filter(function (r) { return best(r) >= 0.7; });
          return MF.kids.filterResults({ results: hits }).then(function (d) { return d.results; });
        }, function () { return []; })]).then(function (got) {
          var seen = {};
          var all = [];
          [results].concat(got[0], [got[1]]).forEach(function (list) {
            list.forEach(function (r) {
              var k = r.media_type + ':' + r.id;
              if (seen[k]) return;
              seen[k] = true;
              r._match = best(r);
              all.push(r);
            });
          });
          all = all.filter(function (r) { return r._match >= 0.6; });
          if (!all.length) return data;
          all.sort(function (a, b) { return (b._match - a._match) || ((b.popularity || 0) - (a.popularity || 0)); });
          return Object.assign({}, data, { results: all.slice(0, 40) });
        });
      });
    },

    // Loads the title list in the background (once a week), so the first misspelt search is as quick as the rest.
    warmTitles: function () { loadPool().catch(function () { /* tried again with the first search that needs it */ }); },

    ping: function () {
      return request('/configuration');
    }
  };
})();
