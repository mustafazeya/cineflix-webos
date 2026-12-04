(function () {
  'use strict';

  var MF = window.MF;
  var ui = MF.ui;
  var el = ui.el;

  function $(id) { return document.getElementById(id); }

  // ------------------------- Row definitions -------------------------

  var MOVIE_GENRES = [[28, 'Action'], [35, 'Comedy'], [18, 'Drama'], [53, 'Thrillers'], [878, 'Sci-Fi'], [27, 'Horror'],
    [16, 'Animation'], [10751, 'Family'], [10749, 'Romance'], [99, 'Documentaries']];
  var TV_GENRES = [[18, 'Drama Series'], [35, 'Comedy Series'], [80, 'Crime Series'], [10765, 'Sci-Fi & Fantasy Series'],
    [16, 'Animated Series'], [99, 'Docuseries'], [10764, 'Reality TV']];

  // Genre rows alternate between poster and wide cards for visual rhythm.
  function genreRows(type, genres) {
    return genres.map(function (g, i) {
      return { label: g[1], style: i % 2 ? 'land' : 'poster', lazy: !MF.kids.active(), load: function () { return MF.tmdb.discover(type, { with_genres: g[0] }); } };
    });
  }

  // ---- Catalog rows built from TMDB discover (adult profiles only; kids keep their own rows) ----

  function countryName() {
    var r = MF.tmdb.region();
    try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(r) || r; } catch (e) { return r; }
  }

  function discoverRow(type, label, params, style) {
    return { label: label, style: style, lazy: true, load: function () { return MF.tmdb.discover(type, params); } };
  }

  function acclaimedRow(type) {
    return discoverRow(type, 'Critically Acclaimed', { sort_by: 'vote_average.desc', 'vote_average.gte': 8, 'vote_count.gte': type === 'movie' ? 5000 : 1000 }, 'land');
  }
  function favouritesRow(type) {
    return discoverRow(type, 'Fan Favourites', { sort_by: 'vote_count.desc', 'vote_average.gte': 7 });
  }
  function gemsRow(type) {
    return discoverRow(type, 'Hidden Gems', { sort_by: 'vote_average.desc', 'vote_average.gte': 7.5, 'vote_count.gte': 300, 'vote_count.lte': 2500 }, 'land');
  }

  function decadeRow(type, from, label, style) {
    var key = type === 'movie' ? 'primary_release_date' : 'first_air_date';
    var params = { sort_by: 'popularity.desc', 'vote_count.gte': type === 'movie' ? 500 : 200 };
    params[key + '.gte'] = from + '-01-01';
    params[key + '.lte'] = (from + 9) + '-12-31';
    return discoverRow(type, label, params, style);
  }
  var DECADES = [[2010, 'The 2010s'], [2000, 'The 2000s'], [1990, 'The 90s'], [1980, 'The 80s'], [1970, 'The 70s']];

  // Mood and theme rows: the keyword is looked up by name, a name TMDB does not know drops its row.
  var MOODS = [['Time Travel', 'time travel'], ['Heist', 'heist'], ['Based on a True Story', 'based on true story'], ['Feel-Good', 'feel-good'],
    ['Dystopian Future', 'dystopia'], ['Mind-Bending', 'mind-bending'], ['Revenge', 'revenge'], ['Survival', 'survival'],
    ['Coming of Age', 'coming of age'], ['Whodunit', 'whodunit']];

  function moodRow(type, mood, style) {
    return {
      label: mood[0], style: style, lazy: true,
      load: function () {
        return MF.tmdb.keywordId(mood[1]).then(function (id) {
          return id ? MF.tmdb.discover(type, { with_keywords: id, 'vote_count.gte': type === 'movie' ? 100 : 50 }) : { results: [] };
        });
      }
    };
  }
  function moodRows(type, only) {
    return MOODS.filter(function (m) { return !only || only.indexOf(m[0]) >= 0; }).map(function (m, i) { return moodRow(type, m, i % 2 ? 'land' : 'poster'); });
  }

  function top10RegionRow(type) {
    return { label: 'Top 10 in ' + countryName(), style: 'top10', load: function () { return MF.tmdb.topInRegion(type); } };
  }

  // "Popular on <service>" rows for the services TMDB lists in the region, in a fixed order of well-known ones (at most `limit`).
  var PROVIDER_GROUPS = [['Netflix', [8]], ['Prime Video', [119, 9]], ['Disney+', [337]], ['Apple TV+', [350]], ['Max', [1899, 384]],
    ['Hulu', [15]], ['Paramount+', [531]], ['Peacock', [386]]];

  function providerRows(type, limit) {
    return {
      expand: function () {
        return MF.tmdb.providers(type).then(function (list) {
          var have = {};
          list.forEach(function (p) { have[p.provider_id] = true; });
          var out = [];
          PROVIDER_GROUPS.forEach(function (g) {
            var id = g[1].filter(function (x) { return have[x]; })[0];
            if (!id || out.length >= limit) return;
            out.push({
              label: 'Popular on ' + g[0], style: out.length % 2 ? 'land' : 'poster', lazy: true,
              load: function () {
                return MF.tmdb.discover(type, { with_watch_providers: id, watch_region: MF.tmdb.region(), with_watch_monetization_types: MF.tmdb.STREAM_TYPES, 'vote_count.gte': 50 });
              }
            });
          });
          return out;
        });
      }
    };
  }

  // Streaming services whose name matches what was typed in Search ("prime", "amazon", "netflix", "disney"...).
  var SERVICE_WORDS = { 'Prime Video': ['prime', 'amazon'], 'Max': ['hbo', 'max'], 'Disney+': ['disney'], 'Apple TV+': ['apple'] };
  function matchingServices(q, list) {
    q = q.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (q.length < 3) return [];
    return orderedServices(list).filter(function (sv) {
      var words = (SERVICE_WORDS[sv.name] || []).concat(sv.name.toLowerCase().replace(/[^a-z0-9]/g, ''));
      return words.some(function (w) { return w.indexOf(q) === 0 || (w.length >= 3 && q.indexOf(w) === 0) || (q.length >= 4 && w.indexOf(q) >= 0); });
    }).slice(0, 6);
  }

  // The Streaming tab: a row of service tiles, then Movies and Shows rows for the best known services of the region.
  function orderedServices(list) {
    var have = {};
    list.forEach(function (p) { have[p.provider_id] = p; });
    var out = [];
    var used = {};
    PROVIDER_GROUPS.forEach(function (g) {
      // Every id of a known service is taken out of the plain list, so "Amazon Video" (rent and buy) does not sit next to Prime Video.
      g[1].forEach(function (x) { used[x] = true; });
      var id = g[1].filter(function (x) { return have[x]; })[0];
      if (!id) return;
      out.push({ id: id, name: g[0], logo: have[id].logo_path, main: true });
    });
    list.forEach(function (p) {
      if (out.length >= 30 || used[p.provider_id]) return;
      out.push({ id: p.provider_id, name: p.provider_name, logo: p.logo_path });
    });
    return out;
  }

  function serviceRows() {
    return {
      expand: function () {
        return MF.tmdb.providers('movie').then(function (list) {
          var out = [];
          orderedServices(list).filter(function (sv) { return sv.main; }).slice(0, 6).forEach(function (sv) {
            ['movie', 'tv'].forEach(function (type) {
              out.push({
                label: sv.name + (type === 'movie' ? ' Movies' : ' Shows'), style: out.length % 2 ? 'land' : 'poster', lazy: true,
                kicker: 'ON ' + sv.name.toUpperCase(), hero: out.length === 0,
                load: function () {
                  return MF.tmdb.discover(type, { with_watch_providers: sv.id, watch_region: MF.tmdb.region(), with_watch_monetization_types: MF.tmdb.STREAM_TYPES, 'vote_count.gte': 50 });
                }
              });
            });
          });
          return out;
        });
      }
    };
  }

  function openService(sv, type) {
    go('explore', { type: type || 'movie', provider: { id: sv.id, name: sv.name } }, { push: true });
  }

  // style: 'top10' (ranked posters), 'land' (16:9 backdrops) or 'poster' (default)
  // kind 'because' marks where the "Because you watched" rows go; they load after the rows around them.
  var ROUTE_ROWS = {
    home: function () {
      return [
        { label: 'Continue Watching', kind: 'continue' },
        { label: 'Recently Added to Your Library', kind: 'server' },
        { label: 'Top 10 Today', style: 'top10', load: function () { return MF.tmdb.trending('all', 'day'); }, hero: true },
        top10RegionRow('movie'),
        { label: 'New Releases', style: 'land', load: function () { return MF.tmdb.list('movie', 'now_playing'); } },
        { kind: 'because' },
        { label: 'Popular Movies', load: function () { return MF.tmdb.list('movie', 'popular'); } },
        { label: 'Popular TV Shows', style: 'land', load: function () { return MF.tmdb.list('tv', 'popular'); } },
        { label: 'New Episodes This Week', load: function () { return MF.tmdb.list('tv', 'on_the_air'); } },
        { label: 'Top Rated Movies', style: 'land', load: function () { return MF.tmdb.list('movie', 'top_rated'); } },
        { label: 'Top Rated TV Shows', load: function () { return MF.tmdb.list('tv', 'top_rated'); } },
        providerRows('movie', 2),
        acclaimedRow('movie'),
        gemsRow('movie'),
        moodRow('movie', MOODS[0]),
        moodRow('movie', MOODS[2], 'land'),
        decadeRow('movie', 1990, 'The 90s'),
        { label: 'Coming Soon', style: 'land', load: function () { return MF.tmdb.list('movie', 'upcoming'); } }
      ].concat(genreRows('movie', MOVIE_GENRES.slice(0, 5)));
    },
    movies: function () {
      return [
        { label: 'Movies on Your Server', kind: 'server', type: 'movie' },
        { label: 'Top 10 Movies Today', style: 'top10', load: function () { return MF.tmdb.trending('movie', 'day'); }, hero: true },
        top10RegionRow('movie'),
        { label: 'In Theaters Now', style: 'land', load: function () { return MF.tmdb.list('movie', 'now_playing'); } },
        { label: 'Popular', load: function () { return MF.tmdb.list('movie', 'popular'); } },
        { label: 'Top Rated', style: 'land', load: function () { return MF.tmdb.list('movie', 'top_rated'); } },
        providerRows('movie', 5),
        acclaimedRow('movie'),
        favouritesRow('movie'),
        gemsRow('movie')
      ].concat(moodRows('movie'), DECADES.map(function (d, i) { return decadeRow('movie', d[0], d[1], i % 2 ? 'land' : 'poster'); }), [
        { label: 'Coming Soon', load: function () { return MF.tmdb.list('movie', 'upcoming'); } }
      ], genreRows('movie', MOVIE_GENRES));
    },
    streaming: function () {
      return [{ label: 'Streaming Services', kind: 'services' }, serviceRows()];
    },
    tv: function () {
      return [
        { label: 'Shows on Your Server', kind: 'server', type: 'tv' },
        { label: 'Top 10 Shows Today', style: 'top10', load: function () { return MF.tmdb.trending('tv', 'day'); }, hero: true },
        top10RegionRow('tv'),
        { label: 'Airing Today', style: 'land', load: function () { return MF.tmdb.list('tv', 'airing_today'); } },
        { label: 'New Episodes This Week', load: function () { return MF.tmdb.list('tv', 'on_the_air'); } },
        { label: 'Popular', style: 'land', load: function () { return MF.tmdb.list('tv', 'popular'); } },
        { label: 'Top Rated', load: function () { return MF.tmdb.list('tv', 'top_rated'); } },
        providerRows('tv', 5),
        acclaimedRow('tv'),
        favouritesRow('tv'),
        gemsRow('tv')
      ].concat(moodRows('tv'), DECADES.map(function (d, i) { return decadeRow('tv', d[0], d[1], i % 2 ? 'land' : 'poster'); }), genreRows('tv', TV_GENRES));
    }
  };

  // Kids profiles: rows come from family-friendly discover queries. The kids filter in tmdb.js adds the certification limit
  // (movies) and checks every TV title's content rating.
  function kidRow(type, label, genres, style) {
    return { label: label, style: style, load: function () { return MF.tmdb.discover(type, { with_genres: genres }); } };
  }

  var KID_ROWS = {
    home: function () {
      return [
        { label: 'Continue Watching', kind: 'continue' },
        { label: 'Recently Added to Your Library', kind: 'server' },
        Object.assign(kidRow('movie', 'Top 10 Family Movies', '10751|16', 'top10'), { hero: true }),
        kidRow('tv', 'Kids Shows', '10762', 'land'),
        { kind: 'because' },
        kidRow('movie', 'Animated Movies', '16'),
        kidRow('tv', 'Animated Series', '16', 'land'),
        kidRow('tv', 'Family Series', '10751'),
        kidRow('movie', 'Comedy Movies', '35', 'land'),
        kidRow('movie', 'Adventure Movies', '12')
      ];
    },
    movies: function () {
      return [
        { label: 'Movies on Your Server', kind: 'server', type: 'movie' },
        Object.assign(kidRow('movie', 'Top 10 Family Movies', '10751|16', 'top10'), { hero: true }),
        kidRow('movie', 'Animated', '16', 'land'),
        kidRow('movie', 'Family', '10751'),
        kidRow('movie', 'Comedy', '35', 'land'),
        kidRow('movie', 'Adventure', '12'),
        kidRow('movie', 'Fantasy', '14', 'land')
      ];
    },
    tv: function () {
      return [
        { label: 'Shows on Your Server', kind: 'server', type: 'tv' },
        Object.assign(kidRow('tv', 'Top 10 Kids Shows', '10762', 'top10'), { hero: true }),
        kidRow('tv', 'Animated Series', '16', 'land'),
        kidRow('tv', 'Family Series', '10751'),
        kidRow('tv', 'Comedy Series', '35', 'land')
      ];
    }
  };

  function rowsFor(route) {
    return (MF.kids.active() ? KID_ROWS : ROUTE_ROWS)[route]();
  }

  // ------------------------- Router -------------------------

  var TABS = ['home', 'movies', 'tv', 'streaming', 'explore', 'mylist', 'watched', 'videos', 'search', 'settings', 'account'];
  var SCREEN_FOR = {
    explore: 'explore',
    home: 'browse', movies: 'browse', tv: 'browse', streaming: 'browse', mylist: 'browse', watched: 'browse',
    search: 'search', settings: 'settings', details: 'details', collection: 'collection', player: 'player', trailer: 'trailer',
    account: 'account', profiles: 'profiles', signin: 'signin', 'profile-edit': 'profile-edit', avatars: 'avatars',
    videos: 'videos', 'video-edit': 'video-edit', 'mega-browse': 'mega'
  };
  var NO_NAV = { details: 1, collection: 1, player: 1, trailer: 1, profiles: 1, signin: 1, 'profile-edit': 1, avatars: 1, 'video-edit': 1, 'mega-browse': 1 };

  var stack = [];
  var stale = {};
  var lastBackAt = 0;

  function top() { return stack[stack.length - 1]; }

  function show(entry, restoreFocus) {
    MF.preview.stop();
    var screenName = SCREEN_FOR[entry.route];
    Array.prototype.forEach.call(document.querySelectorAll('.screen'), function (s) {
      s.classList.toggle('active', s.id === 'screen-' + screenName);
    });
    document.body.classList.toggle('no-nav', !!NO_NAV[entry.route]);
    document.body.classList.toggle('scrolled', screenName === 'browse' && $('rows').scrollTop > 200);
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('active', t.getAttribute('data-route') === entry.route);
    });
    MF.nav.handler = entry.route === 'player' ? MF.player.onKey : null;
    if (!MF.kids.restricted(entry.route)) MF.kids.relock();
    screens[screenName].enter(entry, restoreFocus);
    if (window.focus) window.focus();
  }

  function leave(entry) {
    if (!entry) return;
    entry.focus = MF.nav.current();
    var screen = screens[SCREEN_FOR[entry.route]];
    if (screen.leave) screen.leave(entry);
  }

  function go(route, params, opts) {
    // A kids profile cannot open screens that show adult content or lead out of it, until its PIN (if it has one) is entered.
    if (MF.kids.active() && !MF.kids.isUnlocked() && MF.kids.restricted(route)) {
      MF.account.leaveKids(function () { go(route === 'account' ? 'profiles' : route, params, opts); });
      return;
    }
    var entry = { route: route, params: params || {} };
    leave(top());
    if (TABS.indexOf(route) >= 0 && !(opts && opts.push)) stack = [];
    else if (opts && opts.replace) stack.pop();
    stack.push(entry);
    show(entry, false);
  }

  function back() {
    if (MF.subs && MF.subs.handleBack()) return;
    if (MF.account && MF.account.handleBack()) return;
    if (MF.player && MF.player.confirmBack && top() && top().route === 'player' && MF.player.confirmBack()) return;
    if (MF.explore.pickerOpen()) { MF.explore.closePicker(); return; }
    if (stack.length > 1) {
      leave(stack.pop());
      show(top(), true);
      return;
    }
    if (top() && top().route !== 'home') { go('home'); return; }
    if (Date.now() - lastBackAt < 2500) { exitApp(); return; }
    lastBackAt = Date.now();
    ui.toast('Press Back again to exit');
  }

  // webOS turns the Back key into history.back(). A sentinel history entry catches it, so Back works
  // even when an embedded player page has focus (the app then gets no keydown). When the app does get
  // the keydown, it already handled Back, and the matching popstate is ignored.
  var lastBackKeyAt = 0;
  var exiting = false;
  function armHistory() {
    if (!history.state || !history.state.cineflix) history.pushState({ cineflix: true }, '');
  }
  window.addEventListener('popstate', function () {
    if (exiting) return;
    var handledByKey = Date.now() - lastBackKeyAt < 700;
    history.pushState({ cineflix: true }, '');
    if (!handledByKey) back();
  });

  function exitApp() {
    exiting = true;
    if (window.webOS && window.webOS.platformBack) window.webOS.platformBack();
    else window.close();
  }

  function restore(entry, fallbackSelector) {
    if (entry.focus && document.body.contains(entry.focus)) MF.nav.focus(entry.focus);
    else MF.nav.focusFirst(fallbackSelector);
  }

  // Opens the details page once its data, logo and backdrop are ready (max ~0.9 s),
  // so the page appears complete instead of flashing a loading state.
  var openToken = 0;
  function openItem(item) {
    if (!MF.kids.active()) { openNow(item); return; }
    var t = ++openToken;
    MF.kids.check(item).then(function (ok) {
      if (t !== openToken) return;
      if (ok) openNow(item); else ui.toast(MF.kids.MESSAGE, 4000);
    });
  }

  function openNow(item) {
    var token = ++openToken;
    var done = false;
    var open = function () {
      if (done || token !== openToken) return;
      done = true;
      go('details', { type: item.media_type, id: item.id });
    };
    ui.prefetchTitle(item).then(open, open);
    setTimeout(open, 450);
  }

  // The hero's two buttons act on the title the hero is showing: More Info opens its page, Play does what its page's Play button does.
  function initHeroButtons() {
    $('hero-more').addEventListener('click', function () {
      var item = ui.heroItem();
      if (item) openItem(item);
    });
    $('hero-play').addEventListener('click', function () {
      var item = ui.heroItem();
      if (!item) return;
      MF.tmdb.details(item.media_type, item.id).then(function (d) {
        d.media_type = item.media_type;
        playButton(d).click();
      }, function (e) { ui.toast(e.message || 'Could not load this title', 4000); });
    });
  }

  // ------------------------- Browse screen -------------------------

  var browseViews = {};

  function loadRow(def) {
    if (def.kind === 'continue') {
      return Promise.resolve(MF.store.continueWatching());
    }
    if (def.kind === 'server') {
      return MF.server.catalog().then(function (items) {
        items = items.filter(function (i) { return !def.type || i.type === def.type; }).slice(0, 20);
        return Promise.all(items.map(function (i) {
          return MF.tmdb.details(i.type, i.tmdbId).catch(function () { return null; });
        }));
      }).then(function (list) {
        return { results: list.filter(Boolean) };
      });
    }
    if (def.kind === 'services') {
      return MF.tmdb.providers('movie').then(function (list) { return { services: orderedServices(list) }; });
    }
    return def.load();
  }

  function cardsFor(def, data) {
    if (def.kind === 'services') {
      return data.services.map(function (sv) {
        var card = el('button', 'card service-tile focusable');
        card.appendChild(ui.lazyImg(MF.tmdb.img(sv.logo, 'w185'), 'service-logo'));
        card.appendChild(el('div', 'service-name', sv.name));
        card.addEventListener('click', function () { openService(sv); });
        return card;
      });
    }
    if (def.kind === 'continue') {
      return data.map(function (p) {
        var item = { id: p.id, media_type: p.type, backdrop_path: p.backdrop_path, title: p.title, overview: '' };
        var sub = p.type === 'tv' && p.season
          ? (p.subtitle || 'S' + p.season + ' : E' + p.episode)
          : (p.duration && p.position ? 'Resume ' + ui.fmtTime(p.position) : 'Continue');
        return ui.wideCard({
          item: item,
          title: p.title,
          subtitle: sub,
          image: MF.tmdb.img(p.backdrop_path || p.still_path, 'w780'),
          progress: p.duration ? p.position / p.duration : 0,
          onSelect: function () { resumeEntry(p); },
          onMenu: function (card) { openContinueMenu(p, card); }
        });
      });
    }
    var items = data.results || [];
    if (def.style === 'top10') return items.slice(0, 10).map(function (item, i) { return ui.top10Card(item, i + 1, openItem); });
    if (def.style === 'land') return items.filter(function (i) { return i.backdrop_path; }).map(function (item) { return ui.landscapeCard(item, openItem); });
    return items.map(function (item) { return ui.posterCard(item, openItem); });
  }

  function renderContinue(holder, def, done) {
    var token = holder._token = (holder._token || 0) + 1;
    var entries = MF.store.continueWatching();
    function show(list) {
      if (holder._token !== token) return;
      holder.innerHTML = '';
      var cards = cardsFor(def, list);
      if (cards.length) {
        var row = ui.row(def.label, cards, 'row-wide');
        row.querySelector('.row-title').appendChild(el('span', 'row-hint', 'Hold OK for options'));
        holder.appendChild(row);
      }
      if (done) done();
    }
    if (!MF.kids.active()) { show(entries); return; }
    MF.kids.filterItems(entries.map(function (e) { return { id: e.id, media_type: e.type }; })).then(function (ok) {
      var allowed = {};
      ok.forEach(function (i) { allowed[i.media_type + ':' + i.id] = true; });
      show(entries.filter(function (e) { return allowed[e.type + ':' + e.id]; }));
    });
  }

  // Menu for a Continue Watching card.
  function openContinueMenu(p, card) {
    var index = Array.prototype.indexOf.call(card.parentNode.children, card);
    var item = { id: p.id, media_type: p.type, title: p.title, poster_path: p.poster_path, backdrop_path: p.backdrop_path };
    var after = function (message) {
      markContinue();
      stale.watched = true;
      ui.toast(message);
      var view = browseViews[top() && top().route];
      if (!view || !view.continueHolder) return;
      renderContinue(view.continueHolder, ROUTE_ROWS.home()[0], function () {
        var cards = view.continueHolder.querySelectorAll('.card');
        var next = cards[Math.min(index, cards.length - 1)];
        if (next) MF.nav.focus(next);
        else MF.nav.focusFirst('#rows .browse-view[data-route="home"] .focusable');
      });
      refreshBecause(view);
    };
    MF.account.dialog({
      title: p.title,
      text: p.type === 'tv' && p.season ? 'S' + p.season + ' : E' + p.episode : 'Continue Watching',
      returnTo: card,
      stack: true,
      actions: [
        { label: 'Mark as watched', primary: true, onClick: function () { MF.store.setWatched(item, true); after('Marked as watched'); } },
        { label: 'Remove from Continue Watching', onClick: function () { MF.store.removeProgress(p.type, p.id); after('Removed from Continue Watching'); } },
        { label: 'Cancel', onClick: function () {} }
      ]
    });
  }

  // Marks Continue Watching and the "Because you watched" rows for a rebuild the next time Home is shown.
  function markContinue() {
    stale.continue = true;
    stale.because = true;
  }

  // "Because you watched" rows: load after the main rows, and only redraw when their content changed.
  function renderBecause(view) {
    var holder = view.becauseHolder;
    if (!holder) return;
    var token = holder._token = (holder._token || 0) + 1;
    MF.recs.rows().then(function (rows) {
      if (holder._token !== token) return;
      var sig = rows.map(function (r) { return r.label + ':' + r.items.map(function (i) { return i.id; }).join(','); }).join('|');
      if (holder._sig === sig) return;
      holder._sig = sig;
      var focused = MF.nav.current();
      var hadFocus = !!(focused && holder.contains(focused));
      holder.innerHTML = '';
      rows.forEach(function (r) {
        holder.appendChild(ui.row(r.label, r.items.map(function (i) { return ui.posterCard(i, openItem); }), 'row-poster row-because'));
      });
      if (hadFocus) MF.nav.focusFirst('#rows .browse-view[data-route="home"] .focusable');
    }, function () { /* the rows are optional */ });
  }

  function refreshBecause(view) {
    stale.because = false;
    renderBecause(view);
  }

  function renderBrowse(route) {
    var container = el('div', 'browse-view');
    container.setAttribute('data-route', route);
    var view = { container: container, heroSet: false, renderedAt: Date.now() };

    // Watched and My List are plain grids of what the profile saved. A kids profile only sees the kid-safe part.
    function grid(label, saved, kicker, emptyTitle, emptySub) {
      var slot = null;
      function render(items) {
        if (slot) slot.remove();
        if (!items.length) { ui.message(container, emptyTitle, emptySub); return; }
        container.appendChild(ui.row(label, items.map(function (i) { return ui.posterCard(i, openItem); }), 'row-grid'));
        if (!view.heroSet) { ui.setHero(items[0], kicker); view.heroSet = true; }
        if (slot && top() && top().route === route && MF.nav.lastInputAt <= view.renderedAt) {
          MF.nav.focusFirst('#rows .browse-view[data-route="' + route + '"] .card');
        }
      }
      if (!MF.kids.active() || !saved.length) { render(saved); return; }
      slot = ui.skeletonRow();
      container.appendChild(slot);
      MF.kids.filterItems(saved).then(render);
    }

    if (route === 'watched') {
      grid('Already Watched', MF.store.watchedList(), 'WATCHED', 'Nothing watched yet',
        'Finished movies appear here automatically. You can also mark any title with "Watched" on its page.');
      return view;
    }

    if (route === 'mylist') {
      grid('My List', MF.store.myList(), 'MY LIST', 'Your list is empty', 'Open any title and choose "+ My List" to save it here.');
      return view;
    }

    if (!MF.settings.tmdbKey) {
      ui.message(container, 'Connect your catalog', 'Add a free TMDB API key in Settings to load movies and shows.', {
        label: 'Open Settings', onClick: function () { go('settings'); }
      });
      return view;
    }

    var loads = [];

    // One row: a placeholder now, the row when its data arrives. A lazy row only loads when it is about to scroll into view,
    // so opening a tab with many rows does not send all of their requests at once.
    function mountRow(parent, def) {
      var slot = ui.skeletonRow(def.style);
      parent.appendChild(slot);
      function start() {
        return loadRow(def).then(function (data) {
          var cards = cardsFor(def, data);
          if (!cards.length) { slot.remove(); return; }
          var row = ui.row(def.label, cards, 'row-' + (def.kind === 'services' ? 'services' : (def.style || 'poster')));
          slot.parentNode.replaceChild(row, slot);
          hideSplash();
          if (def.hero && !view.heroSet && data.results && data.results[0]) {
            view.heroSet = true;
            ui.setHero(data.results[0], def.style === 'top10' ? '#1 TODAY' : (def.kicker || 'TRENDING'));
          }
          // Until the user presses a key, keep focus on the first card of the top-most loaded row.
          var active = top();
          if (active && active.route === route && MF.nav.lastInputAt <= view.renderedAt) {
            MF.nav.focusFirst('#rows .browse-view[data-route="' + route + '"] .card');
          }
        }, function (err) {
          slot.remove();
          hideSplash();
          if (def.hero) ui.toast(err.message, 5000);
        }).then(function () {}, function () {});
      }
      if (def.lazy && window.IntersectionObserver) {
        var io = new IntersectionObserver(function (entries) {
          if (!entries.some(function (e) { return e.isIntersecting; })) return;
          io.disconnect();
          start();
        }, { root: $('rows'), rootMargin: '0px 0px 900px 0px' });
        io.observe(slot);
        return null;
      }
      return start();
    }

    rowsFor(route).forEach(function (def) {
      if (def.kind === 'continue') {
        view.continueHolder = el('div', 'continue-holder');
        container.appendChild(view.continueHolder);
        renderContinue(view.continueHolder, def);
        return;
      }
      if (def.kind === 'because') {
        view.becauseHolder = el('div', 'because-holder');
        container.appendChild(view.becauseHolder);
        return;
      }
      if (def.expand) {
        // Rows that depend on an answer from TMDB (the streaming services of the region) fill a holder when it arrives.
        var holder = el('div', 'expand-holder');
        container.appendChild(holder);
        def.expand().then(function (defs) { defs.forEach(function (d) { mountRow(holder, d); }); }, function () {});
        return;
      }
      var started = mountRow(container, def);
      if (started) loads.push(started);
    });
    if (view.becauseHolder) {
      Promise.all(loads).then(function () { stale.because = false; renderBecause(view); });
    }
    return view;
  }

  var screens = {};

  screens['profile-edit'] = { enter: function (entry, restore) { MF.account.editScreen.enter(entry, restore); }, leave: function () { MF.account.editScreen.leave(); } };
  screens.avatars = { enter: function (entry, restore) { MF.account.avatarScreen.enter(entry, restore); }, leave: function () { MF.account.avatarScreen.leave(); } };
  screens.videos = { enter: function (entry, restore) { MF.videos.listScreen.enter(entry, restore); }, leave: function (entry) { MF.videos.listScreen.leave(entry); } };
  screens.mega = { enter: function (entry, restore) { MF.videos.megaScreen.enter(entry, restore); }, leave: function (entry) { MF.videos.megaScreen.leave(entry); } };
  screens['video-edit'] = { enter: function (entry, restore) { MF.videos.editScreen.enter(entry, restore); }, leave: function () { MF.videos.editScreen.leave(); } };
  screens.account = { enter: function (entry, restore) { MF.account.accountScreen.enter(entry, restore); }, leave: function () { MF.account.accountScreen.leave(); } };
  screens.profiles = { enter: function (entry, restore) { MF.account.profilesScreen.enter(entry, restore); }, leave: function () { MF.account.profilesScreen.leave(); } };
  screens.signin = { enter: function (entry, restore) { MF.account.signinScreen.enter(entry, restore); }, leave: function () { MF.account.signinScreen.leave(); } };

  screens.browse = {
    enter: function (entry, restoreFocus) {
      var route = entry.route;
      var rows = $('rows');
      var view = browseViews[route];
      if (!view || stale[route] || route === 'mylist' || route === 'watched') {
        if (view) view.container.remove();
        view = browseViews[route] = renderBrowse(route);
        rows.appendChild(view.container);
        stale[route] = false;
        restoreFocus = false;
      } else {
        if (view.continueHolder && stale.continue) renderContinue(view.continueHolder, { label: 'Continue Watching', kind: 'continue' });
        if (view.becauseHolder && stale.because) refreshBecause(view);
      }
      if (route === 'home') stale.continue = false;
      Array.prototype.forEach.call(rows.children, function (c) {
        c.classList.toggle('hidden', c !== view.container);
      });
      if (restoreFocus) restore(entry);
      else {
        rows.scrollTop = 0;
        MF.nav.focusFirst('#rows .browse-view[data-route="' + route + '"] .focusable');
      }
      if (!view.heroSet) {
        var first = view.container.querySelector('.card');
        if (first && first._item) ui.setHero(first._item);
      }
      // Coming back from the player: the hero's Play may now need to say Resume (or the other way round).
      ui.refreshHeroPlay();
    }
  };

  var prefetchTimer = null;
  MF.nav.onFocus = function (node) {
    MF.explore.onFocus(node);
    clearTimeout(prefetchTimer);
    if (node._item) prefetchTimer = setTimeout(function () { ui.prefetchTitle(node._item); }, 250);
    var entry = top();
    if (!entry || SCREEN_FOR[entry.route] !== 'browse') return;
    if (node._item) ui.setHero(node._item);
  };

  // ------------------------- Details screen -------------------------

  function certification(d) {
    var region = MF.settings.region || 'US';
    var list = d.media_type === 'movie'
      ? ((d.release_dates && d.release_dates.results) || [])
      : ((d.content_ratings && d.content_ratings.results) || []);
    var match = list.filter(function (r) { return r.iso_3166_1 === region; })[0] || list.filter(function (r) { return r.iso_3166_1 === 'US'; })[0];
    if (!match) return '';
    if (d.media_type === 'tv') return match.rating || '';
    var rel = (match.release_dates || []).filter(function (r) { return r.certification; })[0];
    return rel ? rel.certification : '';
  }

  function trailerKey(d) {
    var vids = ((d.videos && d.videos.results) || []).filter(function (v) { return v.site === 'YouTube'; });
    var pick = vids.filter(function (v) { return v.type === 'Trailer' && v.official; })[0] ||
      vids.filter(function (v) { return v.type === 'Trailer'; })[0] || vids[0];
    return pick ? pick.key : null;
  }

  function seasonList(d) {
    return (d.seasons || []).filter(function (s) { return s.season_number > 0 && s.episode_count > 0; });
  }

  function aired(episodes) {
    var today = new Date().toISOString().slice(0, 10);
    return (episodes || []).filter(function (e) { return !e.air_date || e.air_date <= today; });
  }

  // Builds a "next episode" resolver for the player: the next aired episode, the first of the next season after the last
  // episode of a season, or null after the last episode of the series (and on a kids profile that may not see the show).
  function nextEpisodeFn(d, season, episode) {
    function find() {
      return MF.tmdb.season(d.id, season).then(function (s) {
        var eps = aired(s.episodes);
        var idx = -1;
        eps.forEach(function (e, n) { if (e.episode_number === episode) idx = n; });
        if (idx >= 0 && idx + 1 < eps.length) return episodePlayOpts(d, season, eps[idx + 1], 0);
        var seasons = seasonList(d);
        var nextSeason = seasons.filter(function (x) { return x.season_number > season; })[0];
        if (!nextSeason) return null;
        return MF.tmdb.season(d.id, nextSeason.season_number).then(function (ns) {
          var first = aired(ns.episodes)[0];
          return first ? episodePlayOpts(d, nextSeason.season_number, first, 0) : null;
        });
      });
    }
    return function () {
      return find().then(function (opts) {
        if (!opts) return null;
        var item = { media_type: 'tv', id: d.id, adult: d.adult, genre_ids: (d.genres || []).map(function (g) { return g.id; }) };
        return MF.kids.check(item).then(function (ok) { return ok ? opts : null; });
      });
    };
  }

  function episodePlayOpts(d, season, ep, resume) {
    var opts = {
      type: 'tv',
      id: d.id,
      title: ui.title(d),
      subtitle: 'S' + season + ' : E' + ep.episode_number + '  ' + (ep.name || ''),
      season: season,
      episode: ep.episode_number,
      episodeName: ep.name || '',
      backdrop_path: d.backdrop_path,
      poster_path: d.poster_path,
      still_path: ep.still_path,
      resume: resume || 0
    };
    opts.next = nextEpisodeFn(d, season, ep.episode_number);
    return opts;
  }

  function moviePlayOpts(d, resume) {
    return {
      type: 'movie',
      id: d.id,
      title: ui.title(d),
      subtitle: [ui.year(d), ui.fmtRuntime(d.runtime)].filter(Boolean).join('  \u00B7  '),
      backdrop_path: d.backdrop_path,
      poster_path: d.poster_path,
      resume: resume || 0
    };
  }

  function resumeEntry(p) {
    MF.tmdb.details(p.type, p.id).then(function (d) {
      if (p.type === 'movie') { go('player', moviePlayOpts(d, p.position)); return; }
      return MF.tmdb.season(d.id, p.season).then(function (s) {
        var eps = s.episodes || [];
        var ep = eps.filter(function (e) { return e.episode_number === p.episode; })[0];
        if (!ep) { openItem({ media_type: 'tv', id: p.id }); return; }
        if (p.finished) {
          return nextEpisodeFn(d, p.season, p.episode)().then(function (next) {
            if (next) go('player', next); else openItem({ media_type: 'tv', id: p.id });
          });
        }
        go('player', episodePlayOpts(d, p.season, ep, p.position));
      });
    }).catch(function (err) { ui.toast(err.message); });
  }

  function playButton(d) {
    var btn = el('button', 'btn btn-primary btn-play focusable');
    var avail = MF.server.has(d.media_type, d.id);
    var progress = MF.store.getProgress(d.media_type, d.id);

    if (!MF.server.enabled()) {
      btn.textContent = 'Set up media server';
      btn.addEventListener('click', function () { go('settings'); });
      return btn;
    }
    if (avail === false) {
      btn.textContent = 'Not in your library';
      btn.classList.remove('btn-primary');
      btn.classList.add('btn-disabled');
      btn.addEventListener('click', function () { ui.toast('Add this title to your media server to play it.'); });
      return btn;
    }

    if (d.media_type === 'movie') {
      var resume = progress && !progress.finished ? progress.position : 0;
      btn.innerHTML = MF.icon('play') + '&nbsp; ' + (resume > 30 ? 'Resume ' + ui.fmtTime(resume) : 'Play');
      btn.addEventListener('click', function () { go('player', moviePlayOpts(d, resume > 30 ? resume : 0)); });
    } else {
      var label = progress && progress.season ? 'Resume S' + progress.season + ' : E' + progress.episode : 'Play S1 : E1';
      if (!progress) {
        var first = seasonList(d)[0];
        label = first ? 'Play S' + first.season_number + ' : E1' : 'Play';
      }
      btn.innerHTML = MF.icon('play') + '&nbsp; ' + label;
      btn.addEventListener('click', function () {
        if (progress && progress.season) { resumeEntry(progress); return; }
        var s = seasonList(d)[0];
        if (!s) { ui.toast('No episodes found'); return; }
        MF.tmdb.season(d.id, s.season_number).then(function (season) {
          var ep = (season.episodes || [])[0];
          if (ep) go('player', episodePlayOpts(d, s.season_number, ep, 0));
        });
      });
    }
    return btn;
  }

  function setEpisodeMark(card, on) {
    var old = card.querySelector('.watched-mark');
    if (old) old.remove();
    card.classList.toggle('is-watched', !!on);
    if (on) {
      var w = el('div', 'watched-mark');
      w.appendChild(MF.iconEl('check'));
      card.appendChild(w);
    }
  }

  // Menu for one episode: mark it watched or not watched. Continue Watching follows (see store.setEpisodeWatched).
  function openEpisodeMenu(d, season, ep, card) {
    var on = MF.store.episodeWatched(d.id, season, ep.episode_number);
    MF.account.dialog({
      title: ep.episode_number + '. ' + (ep.name || 'Episode ' + ep.episode_number),
      text: ui.title(d) + '  \u00B7  Season ' + season,
      returnTo: card,
      stack: true,
      actions: [
        {
          label: on ? 'Mark as not watched' : 'Mark as watched',
          primary: true,
          onClick: function () {
            MF.store.setEpisodeWatched(d.id, season, ep.episode_number, !on);
            setEpisodeMark(card, !on);
            markContinue();
            var root = $('details');
            var oldBtn = root.querySelector('.btn-play');
            if (oldBtn && root._data) oldBtn.parentNode.replaceChild(playButton(root._data), oldBtn);
            MF.nav.focus(card);
            ui.toast(on ? 'Marked as not watched' : 'Marked as watched');
          }
        },
        { label: 'Cancel', onClick: function () {} }
      ]
    });
  }

  function renderEpisodes(d, wrap, seasonNumber) {
    wrap.innerHTML = '';
    var loading = el('div', 'muted', 'Loading episodes...');
    wrap.appendChild(loading);
    MF.tmdb.season(d.id, seasonNumber).then(function (s) {
      wrap.innerHTML = '';
      var progress = MF.store.getProgress('tv', d.id);
      var cards = (s.episodes || []).map(function (ep) {
        var isCurrent = progress && progress.season === seasonNumber && progress.episode === ep.episode_number;
        var resume = isCurrent && !progress.finished ? progress.position : 0;
        var card = ui.wideCard({
          title: ep.episode_number + '. ' + (ep.name || 'Episode ' + ep.episode_number),
          subtitle: [ep.runtime ? ep.runtime + 'm' : '', ep.air_date || ''].filter(Boolean).join('  \u00B7  '),
          image: MF.tmdb.img(ep.still_path || d.backdrop_path, 'w780'),
          progress: isCurrent && progress.duration ? progress.position / progress.duration : 0,
          onSelect: function () {
            if (!MF.server.enabled()) { go('settings'); return; }
            if (MF.server.has('tv', d.id) === false) { ui.toast('Add this show to your media server to play it.'); return; }
            go('player', episodePlayOpts(d, seasonNumber, ep, resume));
          },
          onMenu: function (c) { openEpisodeMenu(d, seasonNumber, ep, c); }
        });
        card._episode = ep;
        setEpisodeMark(card, MF.store.episodeWatched(d.id, seasonNumber, ep.episode_number));
        return card;
      });
      var seasonRow = ui.row('Season ' + seasonNumber, cards, 'row-wide row-episodes');
      seasonRow.querySelector('.row-title').appendChild(el('span', 'row-hint', 'Hold OK on an episode to mark it watched'));
      wrap.appendChild(seasonRow);
    }, function (err) {
      loading.textContent = err.message;
    });
  }

  screens.details = {
    enter: function (entry, restoreFocus) {
      var root = $('details');
      var p = entry.params;
      if (restoreFocus && root._key === p.type + ':' + p.id) {
        // Refresh play button labels (progress may have changed) but keep layout.
        var old = root.querySelector('.btn-play');
        if (old && root._data) old.parentNode.replaceChild(playButton(root._data), old);
        var epWrap = root.querySelector('.episodes');
        if (epWrap && root._season) renderEpisodes(root._data, epWrap, root._season);
        restore(entry, '#details .btn-play');
        return;
      }
      root._key = p.type + ':' + p.id;
      root.innerHTML = '';
      root.scrollTop = 0;
      root.classList.remove('reveal');
      $('details-bg').classList.remove('show');
      // Only show a loading hint if data is genuinely slow.
      var slow = setTimeout(function () {
        if (root._key === p.type + ':' + p.id && !root._ready) root.appendChild(el('div', 'details-wait'));
      }, 700);
      root._ready = false;

      Promise.all([
        MF.tmdb.details(p.type, p.id),
      ]).then(function (res) {
        if (root._key !== p.type + ':' + p.id) return;
        var d = res[0];
        clearTimeout(slow);
        root._ready = true;
        root._data = d;
        root.innerHTML = '';
        if (d.backdrop_path) $('details-bg').style.backgroundImage = 'url("' + MF.tmdb.img(d.backdrop_path, 'w1280') + '")';
        $('details-bg').classList.add('show');
        var screenEl = $('screen-details');
        MF.preview.show(screenEl, d, { kind: 'details', className: 'details-preview', before: screenEl.querySelector('.details-shade'), delay: 400 });
        root.offsetWidth;
        root.classList.add('reveal');

        var head = el('div', 'details-head');
        head.appendChild(el('div', 'details-kicker', d.media_type === 'tv' ? 'SERIES' : 'MOVIE'));
        var logo = el('img', 'details-logo hidden');
        var titleEl = el('h1', 'details-title', ui.title(d));
        head.appendChild(logo);
        head.appendChild(titleEl);
        ui.applyLogo(d, logo, titleEl, 'w500');
        if (d.tagline) head.appendChild(el('div', 'details-tagline', d.tagline));

        var meta = [];
        if (ui.year(d)) meta.push(ui.year(d));
        if (d.media_type === 'movie' && d.runtime) meta.push(ui.fmtRuntime(d.runtime));
        if (d.media_type === 'tv' && d.number_of_seasons) meta.push(d.number_of_seasons + (d.number_of_seasons > 1 ? ' Seasons' : ' Season'));
        var cert = certification(d);
        if (MF.server.has(d.media_type, d.id) === true) meta.push('Available to play');
        var metaEl = el('div', 'details-meta');
        ui.setMeta(metaEl, d.vote_average ? ui.rating(d) : '', meta);
        if (cert) metaEl.appendChild(el('span', 'cert', cert));
        head.appendChild(metaEl);
        head.appendChild(el('div', 'details-genres', (d.genres || []).map(function (g) { return g.name; }).join('  \u00B7  ')));
        head.appendChild(el('p', 'details-overview', d.overview || ''));

        var actions = el('div', 'details-actions');
        actions.appendChild(playButton(d));
        var key = trailerKey(d);
        if (key) {
          var tr = el('button', 'btn btn-icon focusable');
          tr.innerHTML = MF.icon('film') + '<span>Trailer</span>';
          tr.addEventListener('click', function () { go('trailer', { key: key }); });
          actions.appendChild(tr);
        }
        var listBtn = el('button', 'btn btn-icon focusable');
        var setListLabel = function () {
          listBtn.innerHTML = (MF.store.inMyList(d.media_type, d.id) ? MF.icon('check') : MF.icon('plus')) + '<span>My List</span>';
        };
        setListLabel();
        listBtn.addEventListener('click', function () {
          var added = MF.store.toggleMyList(d);
          setListLabel();
          ui.toast(added ? 'Added to My List' : 'Removed from My List');
        });
        actions.appendChild(listBtn);

        var watchedBtn = el('button', 'btn btn-icon focusable');
        var setWatchedLabel = function () {
          var on = MF.store.isWatched(d.media_type, d.id);
          watchedBtn.innerHTML = MF.icon(on ? 'check-circle' : 'eye') + '<span>' + (on ? 'Watched' : 'Mark as watched') + '</span>';
          watchedBtn.classList.toggle('btn-on', on);
        };
        setWatchedLabel();
        watchedBtn.addEventListener('click', function () {
          var on = MF.store.setWatched(d, !MF.store.isWatched(d.media_type, d.id));
          setWatchedLabel();
          markContinue();
          stale.watched = true;
          ui.toast(on ? 'Marked as watched' : 'Removed from watched');
        });
        actions.appendChild(watchedBtn);

        var upBtn = el('button', 'btn btn-icon focusable');
        var downBtn = el('button', 'btn btn-icon focusable');
        var setRatingLabels = function () {
          var r = MF.store.getRating(d.media_type, d.id);
          upBtn.innerHTML = MF.icon(r === 1 ? 'thumb-up-fill' : 'thumb-up') + '<span>Like</span>';
          downBtn.innerHTML = MF.icon(r === -1 ? 'thumb-down-fill' : 'thumb-down') + '<span>Dislike</span>';
          upBtn.classList.toggle('btn-on', r === 1);
          downBtn.classList.toggle('btn-on', r === -1);
          upBtn.setAttribute('aria-pressed', r === 1);
          downBtn.setAttribute('aria-pressed', r === -1);
        };
        var rate = function (value) {
          var now = MF.store.setRating(d, MF.store.getRating(d.media_type, d.id) === value ? 0 : value);
          setRatingLabels();
          stale.because = true;
          ui.toast(now === 1 ? 'Thumbs up saved' : now === -1 ? 'Thumbs down saved' : 'Rating cleared');
        };
        setRatingLabels();
        upBtn.addEventListener('click', function () { rate(1); });
        downBtn.addEventListener('click', function () { rate(-1); });
        actions.appendChild(upBtn);
        actions.appendChild(downBtn);
        head.appendChild(actions);

        var crew = (d.credits && d.credits.crew || []).filter(function (c) { return c.job === 'Director'; }).map(function (c) { return c.name; });
        if (d.created_by && d.created_by.length) crew = d.created_by.map(function (c) { return c.name; });
        if (crew.length) head.appendChild(el('div', 'details-credit', (d.media_type === 'tv' ? 'Created by ' : 'Directed by ') + crew.join(', ')));
        root.appendChild(head);

        if (d.media_type === 'tv') {
          var seasons = seasonList(d);
          if (seasons.length) {
            var progress = MF.store.getProgress('tv', d.id);
            var startSeason = progress && progress.season ? progress.season : seasons[0].season_number;
            var seasonBar = el('div', 'season-bar strip');
            var epWrap = el('div', 'episodes');
            seasons.forEach(function (s) {
              var b = el('button', 'chip focusable' + (s.season_number === startSeason ? ' active' : ''), s.name || 'Season ' + s.season_number);
              b.addEventListener('click', function () {
                Array.prototype.forEach.call(seasonBar.children, function (c) { c.classList.remove('active'); });
                b.classList.add('active');
                root._season = s.season_number;
                renderEpisodes(d, epWrap, s.season_number);
              });
              seasonBar.appendChild(b);
            });
            var seasonSection = el('section', 'row');
            seasonSection.appendChild(seasonBar);
            root.appendChild(seasonSection);
            root.appendChild(epWrap);
            root._season = startSeason;
            renderEpisodes(d, epWrap, startSeason);
          }
        }

        // Cast cards lead to Browse, which a kids profile does not have.
        var cast = MF.kids.active() ? [] : (d.credits && d.credits.cast || []).slice(0, 20);
        if (cast.length) {
          root.appendChild(ui.row('Cast', cast.map(function (c) {
            var card = el('div', 'person focusable');
            card.addEventListener('click', function () {
              go('explore', { type: d.media_type, person: { id: c.id, name: c.name } }, { push: true });
            });
            var img = ui.lazyImg(MF.tmdb.img(c.profile_path, 'w185'), 'person-img');
            card.appendChild(img);
            card.appendChild(el('div', 'person-name', c.name));
            card.appendChild(el('div', 'person-role', c.character || ''));
            return card;
          }), 'row-cast'));
        }

        // The collection the movie belongs to (a film series): a banner and the other films, above "More Like This".
        var collSlot = el('div', 'collection-slot');
        root.appendChild(collSlot);
        if (d.media_type === 'movie' && d.belongs_to_collection && d.belongs_to_collection.id) fillCollectionSection(root, d, collSlot);

        var recs = (d.recommendations && d.recommendations.results || []).filter(function (r) { return r.poster_path; });
        MF.kids.filterItems(recs).then(function (list) {
          if (root._data !== d || !list.length) return;
          root.appendChild(ui.row('More Like This', list.map(function (r) { return ui.posterCard(r, openItem); })));
        });

        if (top() === entry) MF.nav.focusFirst('#details .btn-play');

        // Library availability arrives separately; refresh the Play button when it does.
        MF.server.catalog().then(function () {
          if (root._key !== p.type + ':' + p.id) return;
          var oldBtn = root.querySelector('.btn-play');
          if (!oldBtn) return;
          var wasFocused = MF.nav.current() === oldBtn;
          var nb = playButton(d);
          oldBtn.parentNode.replaceChild(nb, oldBtn);
          if (wasFocused) MF.nav.focus(nb);
        }, function () {});
      }, function (err) {
        clearTimeout(slow);
        root._ready = true;
        root.innerHTML = '';
        root.classList.add('reveal');
        ui.message(root, err.blocked ? MF.kids.MESSAGE : (err.unavailable ? 'Not available' : 'Could not load this title'), err.blocked ? 'This title is not suitable for this profile.' : err.message, { label: 'Go back', onClick: back });
        if (top() === entry) MF.nav.focusFirst();
      });
    }
  };

  // ------------------------- Collections -------------------------

  function collectionYears(parts) {
    var years = parts.map(function (r) { return (r.release_date || '').slice(0, 4); }).filter(Boolean);
    if (!years.length) return '';
    return years[0] === years[years.length - 1] ? years[0] : years[0] + '\u2013' + years[years.length - 1];
  }

  // On a movie's page: the collection banner and a row with the collection's films in release order.
  function fillCollectionSection(root, d, slot) {
    var ref = d.belongs_to_collection;
    MF.tmdb.collection(ref.id).then(function (c) {
      return MF.kids.filterItems(c.parts).then(function (parts) { return { c: c, parts: parts }; });
    }).then(function (res) {
      if (root._data !== d || res.parts.length < 2) return;
      var c = res.c;
      var banner = el('button', 'collection-banner focusable');
      var img = c.backdrop_path || ref.backdrop_path || d.backdrop_path;
      if (img) banner.style.backgroundImage = 'url("' + MF.tmdb.img(img, 'w780') + '")';
      var text = el('div', 'collection-banner-text');
      text.appendChild(el('div', 'collection-banner-kicker', 'Part of the'));
      text.appendChild(el('div', 'collection-banner-name', c.name || ref.name));
      text.appendChild(el('div', 'collection-banner-meta', [res.parts.length + ' movies', collectionYears(res.parts)].filter(Boolean).join('  \u00B7  ')));
      banner.appendChild(text);
      banner.appendChild(el('span', 'collection-banner-go', 'View collection'));
      banner.addEventListener('click', function () { go('collection', { id: c.id, name: c.name }, { push: true }); });
      var section = el('section', 'row row-collection');
      section.appendChild(banner);
      var cards = res.parts.map(function (r) {
        var card = ui.posterCard(r, r.id === d.id ? function () { ui.toast('You are on this movie'); } : openItem);
        if (r.id === d.id) card.classList.add('is-current');
        return card;
      });
      slot.appendChild(section);
      slot.appendChild(ui.row(c.name || ref.name, cards, 'row-collection-films'));
    }, function () { /* the page works without it */ });
  }

  screens.collection = {
    leave: function () {},
    enter: function (entry, restoreFocus) {
      var root = $('collection');
      var p = entry.params;
      if (restoreFocus && root._key === String(p.id)) { restore(entry, '#collection .btn-play'); return; }
      root._key = String(p.id);
      root._ready = false;
      root.innerHTML = '';
      root.scrollTop = 0;
      root.classList.remove('reveal');
      $('collection-bg').classList.remove('show');
      MF.tmdb.collection(p.id).then(function (c) {
        return MF.kids.filterItems(c.parts).then(function (parts) { return Object.assign({}, c, { parts: parts }); });
      }).then(function (c) {
        if (root._key !== String(p.id)) return;
        root._ready = true;
        root.innerHTML = '';
        var img = c.backdrop_path || (c.parts[0] && c.parts[0].backdrop_path);
        if (img) $('collection-bg').style.backgroundImage = 'url("' + MF.tmdb.img(img, 'w1280') + '")';
        $('collection-bg').classList.add('show');
        root.offsetWidth;
        root.classList.add('reveal');

        var head = el('div', 'details-head');
        head.appendChild(el('div', 'details-kicker', 'COLLECTION'));
        head.appendChild(el('h1', 'details-title', c.name || p.name || ''));
        head.appendChild(el('div', 'details-meta', [c.parts.length + (c.parts.length === 1 ? ' movie' : ' movies'), collectionYears(c.parts)].filter(Boolean).join('  \u00B7  ')));
        if (c.overview) head.appendChild(el('p', 'details-overview', c.overview));
        var actions = el('div', 'details-actions');
        // The next released film not watched yet (the first when all are watched).
        var today = new Date().toISOString().slice(0, 10);
        var released = c.parts.filter(function (r) { return r.release_date && r.release_date <= today; });
        var next = released.filter(function (r) { return !MF.store.isWatched('movie', r.id); })[0] || released[0] || c.parts[0];
        if (next) {
          var started = c.parts.some(function (r) { return MF.store.isWatched('movie', r.id) || MF.store.getResumable('movie', r.id); });
          var play = el('button', 'btn btn-primary btn-play focusable');
          play.innerHTML = MF.icon('play') + '&nbsp; ' + (started ? 'Continue with ' : 'Start with ') + ui.title(next);
          play.addEventListener('click', function () { openItem(next); });
          actions.appendChild(play);
        }
        head.appendChild(actions);
        root.appendChild(head);
        if (!c.parts.length) {
          root.appendChild(el('div', 'muted collection-empty', 'No movies to show.'));
          return;
        }
        root.appendChild(ui.row('Movies', c.parts.map(function (r, i) {
          var progress = MF.store.getProgress('movie', r.id);
          return ui.wideCard({
            item: r,
            title: (i + 1) + '. ' + ui.title(r),
            subtitle: [ui.year(r), r.vote_average ? '\u2605 ' + ui.rating(r) : ''].filter(Boolean).join('  \u00B7  '),
            image: MF.tmdb.img(r.backdrop_path || r.poster_path, 'w780'),
            progress: progress && !progress.finished && progress.duration ? progress.position / progress.duration : 0,
            onSelect: function () { openItem(r); }
          });
        }), 'row-wide row-grid row-collection-films'));
        if (top() === entry) MF.nav.focusFirst('#collection .btn-play');
      }, function (err) {
        if (root._key !== String(p.id)) return;
        root._ready = true;
        root.innerHTML = '';
        ui.message(root, 'Could not load this collection', err.message, { label: 'Go back', onClick: back });
        if (top() === entry) MF.nav.focusFirst();
      });
    }
  };

  // ------------------------- Trailer -------------------------

  // YouTube embeds fail with error 153 inside webOS apps (file:// pages send no referrer), so the
  // embed is loaded through the media server's /trailer page, which gives it a proper http origin.
  var trailerHintTimer = null;

  function trailerUrl(key) {
    if (MF.settings.trailerPage) {
      var page = MF.settings.trailerPage;
      return page + (page.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(key);
    }
    if (MF.settings.serverBase) {
      return MF.settings.serverBase.replace(/\/+$/, '') + '/trailer?v=' + encodeURIComponent(key);
    }
    return 'https://www.youtube.com/embed/' + encodeURIComponent(key) + '?autoplay=1&rel=0';
  }

  // Each trailer gets a brand-new iframe (and it is thrown away on leaving). Re-pointing one iframe adds entries to the
  // browser history, and the Back key (a history step on webOS) would then walk the iframe back and restart the trailer.
  function freshTrailerFrame(src) {
    var old = $('trailer-frame');
    var f = document.createElement('iframe');
    f.id = 'trailer-frame';
    f.tabIndex = -1;
    f.setAttribute('allow', 'autoplay *; fullscreen *');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    old.parentNode.replaceChild(f, old);
    if (src) f.src = src;
  }

  function trailerCmd(msg) {
    var frame = $('trailer-frame');
    msg.source = 'mf-app';
    if (frame.contentWindow) frame.contentWindow.postMessage(msg, '*');
  }

  function showTrailerHint() {
    var hint = $('trailer-hint');
    hint.classList.remove('hidden');
    clearTimeout(trailerHintTimer);
    trailerHintTimer = setTimeout(function () { hint.classList.add('hidden'); }, 4000);
  }

  function onTrailerMessage(e) {
    var d = e.data || {};
    if (d.source !== 'mf-trailer' || !top() || top().route !== 'trailer') return;
    if (d.type === 'state' && d.state === 0) back();
    if (d.type === 'error') { ui.toast('Trailer unavailable (YouTube error ' + d.code + ')', 4000); back(); }
  }

  function trailerKeys(e, code) {
    var K = MF.nav.KEY;
    if (code === K.ENTER || code === K.PLAYPAUSE || code === K.PLAY || code === K.PAUSE || code === K.GREEN) { trailerCmd({ cmd: 'toggle' }); showTrailerHint(); return true; }
    if (code === K.LEFT || code === K.RW) { trailerCmd({ cmd: 'seek', value: -10 }); showTrailerHint(); return true; }
    if (code === K.RIGHT || code === K.FF) { trailerCmd({ cmd: 'seek', value: 10 }); showTrailerHint(); return true; }
    if (code === K.STOP) { back(); return true; }
    if (code === K.UP || code === K.DOWN) { showTrailerHint(); return true; }
    return false;
  }

  screens.explore = {
    enter: function (entry, restoreFocus) {
      MF.explore.enter(entry.params, restoreFocus);
      if (restoreFocus) restore(entry, '#explore-bar .chip');
    },
    leave: function () { MF.explore.leave(); }
  };

  screens.trailer = {
    enter: function (entry) {
      freshTrailerFrame(trailerUrl(entry.params.key));
      MF.nav.handler = trailerKeys;
      showTrailerHint();
    },
    leave: function () {
      freshTrailerFrame('');
      $('trailer-hint').classList.add('hidden');
    }
  };

  // ------------------------- Player -------------------------

  screens.player = {
    enter: function (entry, restoreFocus) {
      if (!restoreFocus) MF.player.open(entry.params);
      MF.preview.release();
    },
    leave: function () {
      MF.player.close();
      MF.preview.warm();
      markContinue();
    }
  };

  // ------------------------- Search -------------------------

  var searchTimer = null;
  var lastQuery = null;

  function showSearchResults(heading, items, focusResults) {
    var out = $('search-results');
    out.innerHTML = '';
    out.scrollTop = 0;
    $('search-heading').textContent = heading;
    if (!items.length) return;
    out.appendChild(ui.row('', items.map(function (r) { return ui.posterCard(r, openItem); }), 'row-grid'));
    if (focusResults) MF.nav.focusFirst('#search-results .card');
  }

  function runSearch(q, focusResults) {
    q = q.trim();
    if (q === lastQuery && !focusResults) return;
    lastQuery = q;
    if (!q) {
      MF.tmdb.trending('all', 'week').then(function (d) {
        if (lastQuery === '') showSearchResults('Trending this week', (d.results || []).slice(0, 18), focusResults);
      }, function () {});
      return;
    }
    var found = MF.kids.active() ? Promise.resolve([]) : MF.tmdb.searchCollections(q);
    var services = MF.kids.active() ? Promise.resolve([]) : MF.tmdb.providers('movie').then(function (list) { return matchingServices(q, list); });
    MF.tmdb.search(q).then(function (data) {
      if (q !== lastQuery) return;
      var results = data.results || [];
      showSearchResults(results.length ? 'Results for "' + q + '"' : 'No results for "' + q + '"', results, focusResults);
      services.then(function (svs) {
        if (q !== lastQuery || !svs.length) return;
        var out = $('search-results');
        var row = ui.row('Streaming services', svs.map(function (sv) {
          var card = el('button', 'card service-tile focusable');
          card.appendChild(ui.lazyImg(MF.tmdb.img(sv.logo, 'w185'), 'service-logo'));
          card.appendChild(el('div', 'service-name', sv.name));
          card.addEventListener('click', function () { openService(sv); });
          return card;
        }), 'row-services row-collections');
        out.insertBefore(row, out.firstChild);
        if (focusResults) MF.nav.focusFirst('#search-results .card');
      });
      found.then(function (cols) {
        if (q !== lastQuery || !cols.length) return;
        var out = $('search-results');
        var row = ui.row('Collections', cols.slice(0, 12).map(function (cl) {
          return ui.posterCard(cl, function (item) { go('collection', { id: item.id, name: item.name }, { push: true }); });
        }), 'row-grid row-collections');
        // A collection that is what was typed comes first, otherwise it follows the titles.
        var close = MF.fuzzy.similarity(q, cols[0].name || '') >= 0.8;
        if (close && out.firstChild) out.insertBefore(row, out.firstChild); else out.appendChild(row);
        if (close && focusResults) MF.nav.focusFirst('#search-results .card');
      });
    }, function (err) {
      showSearchResults('Search failed: ' + err.message, [], false);
    });
  }

  // On-screen keyboard: works with the remote without opening the webOS keyboard.
  function buildKeyboard() {
    var kbd = $('kbd');
    var input = $('search-input');
    function changed() {
      setVoiceMode(false);
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { runSearch(input.value, false); }, 350);
    }
    function key(label, cls, onPress, html) {
      var k = el('button', 'key focusable' + (cls ? ' ' + cls : ''));
      if (html) k.innerHTML = html; else k.textContent = label;
      k.addEventListener('click', function () { onPress(); changed(); });
      kbd.appendChild(k);
    }
    'abcdefghijklmnopqrstuvwxyz1234567890'.split('').forEach(function (ch) {
      key(ch, '', function () { input.value += ch; });
    });
    key('Space', 'key-wide', function () { if (input.value && !/ $/.test(input.value)) input.value += ' '; });
    key('', 'key-wide', function () { input.value = input.value.slice(0, -1); }, MF.icon('backspace'));
    key('Clear', 'key-wide', function () { input.value = ''; });
  }

  // Voice search. webOS gives apps no microphone access: the TV's own voice recognition types the spoken words into the focused
  // text field, started by the Magic Remote's mic button or the voice button on the system keyboard. So the mic button here
  // clears the field, gives it real focus, and runs the search as soon as the spoken words arrive.
  var voiceMode = false;
  var voiceTimer = null;
  var voiceExpiry = null;
  var SEARCH_PLACEHOLDER = 'Movies, shows, people';

  function setVoiceMode(on) {
    voiceMode = on;
    clearTimeout(voiceTimer);
    clearTimeout(voiceExpiry);
    if (on) voiceExpiry = setTimeout(function () { setVoiceMode(false); }, 25000);
    $('search-mic').classList.toggle('listening', on);
    $('search-input').placeholder = on ? 'Use mic on keyboard' : SEARCH_PLACEHOLDER;
  }

  function startVoiceSearch() {
    var input = $('search-input');
    input.value = '';
    setVoiceMode(true);
    MF.nav.focus(input, { edit: true });
  }

  function onVoiceText() {
    if (!voiceMode) return;
    clearTimeout(voiceTimer);
    voiceTimer = setTimeout(function () {
      var v = $('search-input').value;
      setVoiceMode(false);
      if (v.trim()) { clearTimeout(searchTimer); runSearch(v, true); }
    }, 1200);
  }

  screens.search = {
    leave: function () { setVoiceMode(false); },
    enter: function (entry, restoreFocus) {
      if (lastQuery === null) runSearch('', false);
      if (restoreFocus) restore(entry, '#kbd .key');
      else MF.nav.focus($('kbd').querySelector('.key'));
    }
  };


  // ------------------------- Settings -------------------------

  var FIELDS = {
    'set-tmdb-key': 'tmdbKey',
    'set-language': 'language',
    'set-region': 'region',
    'set-subdl-key': 'subdlKey',
    'set-sub-langs': 'subLangs',
    'set-sync-server': 'syncServer',
    'set-stream': 'streamBase',
    'set-stream-suffix': 'streamSuffix',
    'set-movie-path': 'moviePath',
    'set-tv-path': 'tvPath',
    'set-server': 'serverBase',
    'set-server-token': 'serverToken',
    'set-refresh': 'refreshMinutes'
  };

  function status(msg) { $('settings-status').textContent = msg; }

  // ---- Several media servers ----
  // The plain streamBase / serverBase / serverToken / streamType settings always hold the selected server, so the rest
  // of the app is unchanged. This list keeps every server and which one is selected. It stays on this TV.
  var pendingServers = [];
  var pendingActive = '';

  function newServerId() { return 's' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36); }

  function activeServer() {
    return pendingServers.filter(function (s) { return s.id === pendingActive; })[0] || pendingServers[0];
  }

  // The saved servers. A TV that only had the single server of earlier versions gets it as the first entry.
  function savedServers() {
    var list = (Array.isArray(MF.settings.servers) ? MF.settings.servers : []).map(function (s) { return Object.assign({}, s); });
    if (!list.length) {
      list = [{ id: 'main', name: 'My server', streamBase: MF.settings.streamBase || '', streamSuffix: MF.settings.streamSuffix || '', moviePath: MF.settings.moviePath || '', tvPath: MF.settings.tvPath || '', serverBase: MF.settings.serverBase || '',
        serverToken: MF.settings.serverToken || '', streamType: MF.settings.streamType || 'auto' }];
    }
    var active = MF.settings.activeServer;
    if (!list.some(function (s) { return s.id === active; })) active = list[0].id;
    return { list: list, active: active };
  }

  function loadServers() {
    var saved = savedServers();
    pendingServers = saved.list;
    pendingActive = saved.active;
  }

  // ---- Servers shared through the account (see sync.js). The order of the list is the priority. ----
  function serversDoc() {
    var saved = savedServers();
    return {
      list: saved.list.map(function (s) {
        return { id: s.id, name: s.name, streamBase: s.streamBase || '', streamSuffix: s.streamSuffix || '', moviePath: s.moviePath || '', tvPath: s.tvPath || '', catalogBase: s.serverBase || '', token: s.serverToken || '', streamType: s.streamType || 'auto' };
      }),
      active: saved.active,
      updatedAt: MF.settings.serversAt || 0
    };
  }

  function hasCustomServers() {
    var d = serversDoc();
    return (MF.settings.serversAt || 0) > 0 || !!MF.settings.serversDirty || d.list.some(function (s) { return !!s.streamBase || !!s.catalogBase; });
  }

  // A newer list from another device replaces this one.
  function applyServersDoc(remote) {
    var list = remote.list.map(function (s) {
      return { id: s.id, name: s.name, streamBase: s.streamBase || '', streamSuffix: s.streamSuffix || '', moviePath: s.moviePath || '', tvPath: s.tvPath || '', serverBase: s.catalogBase || '', serverToken: s.token || '', streamType: s.streamType || 'auto' };
    });
    var act = list.filter(function (s) { return s.id === remote.active; })[0] || list[0];
    if (!act) return;
    MF.store.saveSettings({ servers: list, activeServer: act.id, serversAt: remote.updatedAt, serversDirty: false, streamBase: act.streamBase, streamSuffix: act.streamSuffix, moviePath: act.moviePath || '', tvPath: act.tvPath || '', serverBase: act.serverBase, serverToken: act.serverToken, streamType: act.streamType });
    MF.server.reset();
    Object.keys(browseViews).forEach(function (r) { stale[r] = true; });
    if (top() && top().route === 'settings') { loadServers(); showServer(); }
  }

  // The fields on screen belong to the selected server: copy them into its entry.
  function captureServer() {
    var s = activeServer();
    if (!s) return;
    s.name = $('set-server-name').value.trim() || s.name;
    s.streamBase = $('set-stream').value.trim();
    s.streamSuffix = $('set-stream-suffix').value.trim();
    s.moviePath = $('set-movie-path').value.trim();
    s.tvPath = $('set-tv-path').value.trim();
    s.serverBase = $('set-server').value.trim();
    s.serverToken = $('set-server-token').value.trim();
    s.streamType = pendingStreamType;
  }

  function showServer() {
    var s = activeServer();
    $('set-server-name').value = s.name || '';
    $('set-stream').value = s.streamBase || '';
    $('set-stream-suffix').value = s.streamSuffix || '';
    $('set-movie-path').value = s.moviePath || '';
    $('set-tv-path').value = s.tvPath || '';
    $('set-server').value = s.serverBase || '';
    $('set-server-token').value = s.serverToken || '';
    pendingStreamType = s.streamType || 'auto';
    renderStreamType();
    $('set-server-remove').classList.toggle('hidden', pendingServers.length < 2);
    $('set-server-earlier').classList.toggle('hidden', pendingServers.length < 2 || pendingServers.indexOf(s) === 0);
    $('set-server-later').classList.toggle('hidden', pendingServers.length < 2 || pendingServers.indexOf(s) === pendingServers.length - 1);
    renderServers();
  }

  var dragId = '';
  var dragMoved = false;

  function renderServers() {
    var box = $('server-list');
    box.textContent = '';
    pendingServers.forEach(function (s, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn focusable' + (s.id === pendingActive ? ' active-server' : '');
      b.textContent = (i + 1) + '.  ' + s.name;
      b.setAttribute('data-server', s.id);
      b.addEventListener('click', function () {
        if (dragMoved) { dragMoved = false; return; }
        chooseServer(s.id);
      });
      // Drag a server over another with the pointer to change the priority.
      b.addEventListener('mousedown', function (e) { if (!e.button) { dragId = s.id; dragMoved = false; } });
      b.addEventListener('mouseenter', function () {
        if (!dragId || dragId === s.id) return;
        var from = pendingServers.filter(function (x) { return x.id === dragId; })[0];
        var to = pendingServers.indexOf(s);
        pendingServers.splice(pendingServers.indexOf(from), 1);
        pendingServers.splice(to, 0, from);
        dragMoved = true;
        renderServers();
      });
      box.appendChild(b);
    });
    var add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn focusable';
    add.id = 'server-add';
    add.textContent = '+ Add server';
    add.addEventListener('click', function () {
      captureServer();
      var n = { id: newServerId(), name: 'Server ' + (pendingServers.length + 1), streamBase: '', streamSuffix: '', moviePath: '', tvPath: '', serverBase: '', serverToken: '', streamType: pendingStreamType || 'auto' };
      pendingServers.push(n);
      chooseServer(n.id, true);
      MF.nav.focus($('set-server-name'));
    });
    box.appendChild(add);
  }

  // Picking a server takes effect at once, without pressing Save.
  function chooseServer(id, keepCapture) {
    if (!keepCapture) captureServer();
    pendingActive = id;
    showServer();
    persistServers();
    var btn = document.querySelector('#server-list [data-server="' + id + '"]');
    if (btn && !keepCapture) MF.nav.focus(btn);
  }

  function persistServers() {
    var s = activeServer();
    MF.store.saveSettings({ servers: pendingServers, activeServer: pendingActive, serversDirty: true, streamBase: s.streamBase, streamSuffix: s.streamSuffix || '', moviePath: s.moviePath || '', tvPath: s.tvPath || '', serverBase: s.serverBase, serverToken: s.serverToken, streamType: s.streamType });
    if (MF.sync && MF.sync.pushServers) MF.sync.pushServers();
    MF.server.reset();
    Object.keys(browseViews).forEach(function (r) { stale[r] = true; });
  }

  var STREAM_TYPES = [['auto', 'Detect automatically'], ['page', 'Web page with its own player'], ['frame', 'Embed page, shown inside a frame (iframe)'], ['video', 'Video file / HLS stream']];
  var pendingStreamType = 'auto';
  var pendingAutoplay = true;

  function renderStreamType() {
    var label = STREAM_TYPES.filter(function (t) { return t[0] === pendingStreamType; })[0] || STREAM_TYPES[0];
    $('set-stream-type').textContent = label[1] + '  ';
    $('set-stream-type').appendChild(MF.iconEl('cycle'));
  }

  function renderPreviews() {
    $('set-previews').textContent = (MF.settings.previews !== false ? 'On' : 'Off') + '  ';
    $('set-previews').appendChild(MF.iconEl('cycle'));
  }

  function renderAutoplay() {
    $('set-autoplay').textContent = (pendingAutoplay ? 'On' : 'Off') + '  ';
    $('set-autoplay').appendChild(MF.iconEl('cycle'));
  }

  screens.settings = {
    enter: function () {
      Object.keys(FIELDS).forEach(function (id) { $(id).value = MF.settings[FIELDS[id]] || ''; });
      pendingStreamType = MF.settings.streamType || 'auto';
      loadServers();
      showServer();
      pendingAutoplay = MF.settings.autoplayNext !== false;
      renderAutoplay();
      renderPreviews();
      $('settings-note').textContent = MF.settings.tmdbKey
        ? 'Metadata comes from TMDB. Videos play only from the media server you configure.'
        : 'Start by adding your TMDB key. Videos play only from the media server you configure.';
      status('');
      MF.nav.focus($('set-tmdb-key'));
    }
  };

  function readSettingsForm() {
    captureServer();
    var patch = {};
    Object.keys(FIELDS).forEach(function (id) { patch[FIELDS[id]] = $(id).value.trim(); });
    patch.refreshMinutes = Math.max(5, Number(patch.refreshMinutes) || 60);
    patch.language = patch.language || 'en-US';
    patch.region = patch.region.toUpperCase();
    patch.subLangs = (patch.subLangs || '').toUpperCase().replace(/[^A-Z,]+/g, ',').replace(/^,+|,+$/g, '') || 'EN';
    patch.streamType = pendingStreamType;
    patch.autoplayNext = pendingAutoplay;
    patch.servers = pendingServers;
    patch.activeServer = pendingActive;
    // Only a real change makes this TV's list the newest one.
    var before = JSON.stringify(serversDoc().list) + serversDoc().active;
    var after = JSON.stringify(pendingServers.map(function (s) {
      return { id: s.id, name: s.name, streamBase: s.streamBase || '', streamSuffix: s.streamSuffix || '', moviePath: s.moviePath || '', tvPath: s.tvPath || '', catalogBase: s.serverBase || '', token: s.serverToken || '', streamType: s.streamType || 'auto' };
    })) + pendingActive;
    if (before !== after) patch.serversDirty = true;
    return patch;
  }

  function applySettings() {
    var patch = readSettingsForm();
    MF.store.saveSettings(patch);
    if (patch.serversDirty && MF.sync && MF.sync.pushServers) MF.sync.pushServers();
    MF.tmdb.clearCache();
    MF.server.reset();
    Object.keys(browseViews).forEach(function (r) { stale[r] = true; });
  }

  function bindSettings() {
    document.addEventListener('mouseup', function () {
      if (!dragId) return;
      dragId = '';
      if (dragMoved) { showServer(); persistServers(); }
    });
    $('set-stream-type').addEventListener('click', function () {
      var i = STREAM_TYPES.map(function (t) { return t[0]; }).indexOf(pendingStreamType);
      pendingStreamType = STREAM_TYPES[(i + 1) % STREAM_TYPES.length][0];
      renderStreamType();
    });
    // Applies at once, so it does not depend on pressing Save.
    $('set-autoplay').addEventListener('click', function () {
      pendingAutoplay = !pendingAutoplay;
      MF.store.saveSettings({ autoplayNext: pendingAutoplay });
      renderAutoplay();
    });
    $('set-server-remove').addEventListener('click', function () {
      if (pendingServers.length < 2) return;
      pendingServers = pendingServers.filter(function (s) { return s.id !== pendingActive; });
      pendingActive = pendingServers[0].id;
      showServer();
      persistServers();
      ui.toast('Server removed');
      MF.nav.focus($('server-list').firstChild);
    });
    function moveServer(by) {
      captureServer();
      var i = pendingServers.indexOf(activeServer());
      var j = i + by;
      if (j < 0 || j >= pendingServers.length) return;
      var item = pendingServers.splice(i, 1)[0];
      pendingServers.splice(j, 0, item);
      showServer();
      persistServers();
      MF.nav.focus($(by < 0 ? 'set-server-earlier' : 'set-server-later').classList.contains('hidden') ? $('set-server-name') : $(by < 0 ? 'set-server-earlier' : 'set-server-later'));
    }
    $('set-server-earlier').addEventListener('click', function () { moveServer(-1); });
    $('set-server-later').addEventListener('click', function () { moveServer(1); });
    // Applies at once, so it does not depend on pressing Save.
    $('set-previews').addEventListener('click', function () {
      MF.store.saveSettings({ previews: MF.settings.previews === false });
      if (MF.settings.previews === false) MF.preview.stop();
      renderPreviews();
    });
    $('set-save').addEventListener('click', function () {
      applySettings();
      ui.toast('Settings saved');
      go('home');
    });
    $('set-test').addEventListener('click', function () {
      applySettings();
      status('Testing...');
      var t = MF.tmdb.ping().then(function () { return 'TMDB: connected'; }, function (e) { return 'TMDB: ' + e.message; });
      var s = MF.server.enabled()
        ? MF.server.ping().then(function (n) {
          return n === null ? 'Server: reachable, no /catalog (all titles playable)' : 'Server: connected (' + n + ' titles)';
        }, function (e) { return 'Server: ' + e.message; })
        : Promise.resolve('Server: not configured');
      Promise.all([t, s]).then(function (r) { status(r.join('    \u00B7    ')); });
    });
    $('set-clear').addEventListener('click', function () {
      MF.store.clearProgress();
      markContinue();
      ui.toast('Watch history cleared');
    });
  }

  // ------------------------- Auto refresh -------------------------

  var knownCount = null;

  function refreshCatalog() {
    MF.tmdb.clearCache();
    Object.keys(browseViews).forEach(function (r) { stale[r] = true; });
    if (!MF.server.enabled()) return;
    MF.server.catalog(true).then(function (items) {
      if (knownCount !== null && items.length > knownCount) {
        ui.toast((items.length - knownCount) + ' new title(s) added to your library');
      }
      knownCount = items.length;
    }, function () { /* keep the previous catalog */ });
  }

  function scheduleRefresh() {
    var minutes = Math.max(5, Number(MF.settings.refreshMinutes) || 60);
    setTimeout(function () { refreshCatalog(); scheduleRefresh(); }, minutes * 60 * 1000);
  }

  // ------------------------- Boot -------------------------

  // Launch splash: stays at least 900 ms, hides when the first row is ready (or after 4 s).
  var bootAt = Date.now();
  var splashDone = false;
  function hideSplash() {
    if (splashDone) return;
    splashDone = true;
    setTimeout(function () {
      var sp = $('splash');
      sp.classList.add('out');
      setTimeout(function () { sp.classList.add('hidden'); }, 600);
    }, Math.max(0, 900 - (Date.now() - bootAt)));
  }

  function boot() {
    history.replaceState({ base: true }, '');
    armHistory();
    MF.hydrateIcons();
    buildKeyboard();
    setTimeout(hideSplash, 4000);
    MF.player.init();
    bindSettings();
    MF.account.init();

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.addEventListener('click', function () { go(t.getAttribute('data-route')); });
    });

    $('search-mic').addEventListener('click', startVoiceSearch);
    $('search-input').addEventListener('input', function () {
      onVoiceText();
      clearTimeout(searchTimer);
      var v = $('search-input').value;
      searchTimer = setTimeout(function () { runSearch(v, false); }, 450);
    });
    MF.nav.onInputEnter = function (input) {
      if (input.id === 'picker-input') { MF.explore.onInputEnter(); return; }
      if (input.id === 'subs-query') { input.blur(); MF.subs.setQuery(input.value); return; }
      if (input.id === 'search-input') { clearTimeout(searchTimer); runSearch(input.value, true); }
      else input.blur();
    };

    var visEvent = 'hidden' in document ? 'visibilitychange' : 'webkitvisibilitychange';
    document.addEventListener(visEvent, function () {
      var hidden = document.hidden || document.webkitHidden;
      var entry = top();
      if (hidden && entry && entry.route === 'player') $('video').pause();
      if (!hidden && entry && SCREEN_FOR[entry.route] === 'browse' && stale[entry.route]) show(entry, false);
    });

    window.addEventListener('message', onTrailerMessage);
    // With the Magic Remote pointer showing, OK arrives as a click instead of an Enter key.
    $('screen-trailer').addEventListener('click', function () {
      trailerCmd({ cmd: 'toggle' });
      showTrailerHint();
    });

    // Fade and lift the hero as the rows scroll over it.
    var rowsEl = $('rows');
    var heroInfo = document.querySelector('.hero-info');
    rowsEl.addEventListener('scroll', function () {
      var y = rowsEl.scrollTop;
      heroInfo.style.opacity = Math.max(0, 1 - y / 260);
      if (y > 200 && MF.preview) MF.preview.stop();
      heroInfo.style.transform = 'translateY(' + (-Math.min(y, 400) * 0.5) + 'px)';
      document.body.classList.toggle('scrolled', y > 200);
    });

    scheduleRefresh();
    initHeroButtons();
    MF.videos.init();
    MF.server.catalog().then(function (items) { knownCount = items.length; }, function () { /* surfaced on details/play */ });
    if (!MF.settings.tmdbKey) {
      hideSplash();
      go('settings');
      return;
    }
    // Genre names are used in hero and card meta; wait briefly for them, but never block start-up.
    var started = false;
    var start = function () { if (!started) { started = true; MF.account.startup(function () { go('home'); }); } };
    ui.loadGenres().then(start);
    setTimeout(start, 1500);
    // Once Home has had time to load: fetch the list of popular titles that makes misspelt searches work.
    setTimeout(MF.tmdb.warmTitles, 45000);
    // The preview player loads now, behind the splash and Home, so the first clip starts at once.
    MF.preview.warm();
  }

  // Marks screens for a rebuild after the data behind them changed. full = a different profile or account; otherwise only Continue Watching.
  function invalidate(full) {
    if (full !== false) Object.keys(browseViews).forEach(function (r) { stale[r] = true; });
    markContinue();
  }

  MF.sync.serversDoc = serversDoc;
  MF.sync.hasCustomServers = hasCustomServers;
  MF.sync.onServers = applyServersDoc;
  if (MF.sync.pullServers) MF.sync.pullServers();

  MF.app = {
    go: go, back: back, openItem: openItem, invalidate: invalidate,
    top: top, depth: function () { return stack.length; }, exit: function () { exitApp(); },
    noteBackKey: function () { lastBackKeyAt = Date.now(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
