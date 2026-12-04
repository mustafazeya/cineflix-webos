# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed
- Subtitle panel simplified. Turning subtitles on (Yellow) picks the best file by itself: it tries the first four results in order (at most four downloads, because SubDL limits them per day) and keeps the first whose length fits the video, or the first readable one when none fits. With subtitles on, the panel shows only Language, Turn off, -0.5s and +0.5s, the file in use and the other files to choose from. The extra buttons (Sync to this line, Fix drift, Undo stretch, Auto sync) and the explanatory lines are gone

### Added
- Adult titles are kept out on every profile. Every TMDB request asks for no adult titles and anything TMDB flags as adult is dropped. Adult films that TMDB does not flag are excluded by their keywords in every row, Browse and Streaming list, and checked title by title in search results, recommendations, collections and title pages (a blocked page says "This title is not available."). Lesser-known titles whose name contains an adult word are hidden too, also in My List, Watched and Continue Watching (hidden, not deleted), and the local search title list is rebuilt without them. The big Home and Browse rows are not checked one by one, so an unmarked title can still appear there
- Streaming category: a new Streaming tab with a row of service tiles for your region (Netflix, Prime Video, Disney+, Apple TV+, Max, Hulu, Paramount+, Peacock and others TMDB lists) and Movies and Shows rows for each of the best known ones. A tile opens Browse for that service, and Browse has a "Streaming on" filter that stays when you switch between Movies and TV Shows. Search lists a matching service first (typing "prime" or "amazon" finds Prime Video). Only subscription, free and ad-supported titles are shown, never rent or buy. Movies, TV and Home also have "Popular on <service>" rows. Not available on kids profiles
- Mood and theme rows from TMDB keywords: Time Travel, Heist, Based on a True Story, Feel-Good, Dystopian Future, Mind-Bending, Revenge, Survival, Coming of Age and Whodunit (Home shows two). A keyword TMDB does not know drops its row
- More catalog rows: Top 10 in your country (Movies, TV and Home), Critically Acclaimed, Fan Favourites, Hidden Gems, decade rows (the 2010s back to the 70s) and "Because you liked <actor or director>" on Home, built from the titles you liked or watched. Rows below the first few load only when they are about to scroll into view, so opening a tab sends a handful of requests instead of dozens. Kids profiles keep their own rows
- Collections (film series, as on themoviedb.org/collection/...): a movie that belongs to one shows a "Part of the ..." banner and a row of the collection's films in release order (the current one outlined) above More Like This. "View collection" opens a collection page with the name, overview, number of films and years, a "Start with / Continue with" button for the next released film not watched yet, and every film in release order with its rating and watched mark. Search also lists matching collections (first when the name is what was typed). Kids profiles only see the films that pass their filter, and do not get collection search results
- Next episode in a page player starts by itself: until the page's video has played once, the app tells it to play and presses the page's big play button (also inside frames the app may look into), retrying for about 20 seconds. A deliberate pause afterwards is left alone
- Subtitles come on by themselves whenever a movie or episode opens: a saved choice is restored, otherwise the best file is picked with the panel closed once the video's length is known. Turning subtitles off for a title stops this for that movie or series
- Auto sync now reads the sound straight from the video file (`js/mediaaudio.js`, `js/mp4audio.js`): it reads only the audio of three short windows (early, middle, late) through the file's index, decodes them and compares the speech with the subtitle lines. It does not depend on playback, on the page's own player, or on being allowed to see the sound of a protected or cross-origin video (which is why it did nothing on vidbolt), and the subtitles are aligned within seconds of turning them on, wherever you are in the video. Works for MP4/MOV (AAC, HE-AAC, MP3), HLS playlists (TS or fMP4), MKV and WebM (AAC, MP3, Opus, Vorbis, FLAC), MPEG-TS, FLV and AVI, recognised by content. For a page player that feeds its video from script, the playlist or file it asked the network for is used. Other audio (AC-3, DTS), WMV and encrypted HLS still use the earlier way (listening during playback)
- Best match scores the candidate subtitle files against the sound of the video: up to four files are downloaded in order, one that fits clearly is used at once, otherwise the best one. This picks the right cut (for Reply 1988 S1E7 on vidbolt, the ION10 file with a 12.5 s delay, not the BluRay file) instead of stretching a wrong one
- Auto sync for subtitles: while a title plays with subtitles on, the app measures the loudness of the speech in the video's own sound and compares when people speak with when the lines are shown. It finds the right delay (up to 2 minutes either way) after about a minute, tries the usual frame-rate ratios when the lines do not fit at their own speed, and a second window at least 10 minutes later fixes a different cut. It only acts on a clear match, never touches what you hear, and stops for a subtitle once you adjust it by hand. Where the sound cannot be read (protected stream, a frame the app may not look into) it does nothing
- Subtitles: `.ass` and `.ssa` files are now read (SubDL often delivers only these, for instance the BluRay release of Reply 1988). Chinese, Japanese and Korean lines in bilingual files are dropped for other languages
- Subtitles are checked against the video's real length. A file that outlasts the video by a frame-rate difference (23.976 against 25) is stretched to fit automatically, and one that is far too long or too short is flagged. "Undo stretch" and "Stretch to fit" are in the panel
- Subtitle search also tries the show's name when the TMDB number finds no file made for the episode (SubDL files some series under another id)
- Each server can have a Movie and a TV address pattern (with {id}, {season}, {episode}) for sites whose addresses do not look like /movie/{id}. A pattern starting with https:// is used as the whole address. The suffix is still added after it. Synced with the account's servers
- Preview clips: one YouTube player is kept loaded behind the screens and is handed the next title, so a clip starts about a second after you settle on a title (it used to load a new player each time). The clip replaces the still picture behind the same shade and text, and the hero waits half a second instead of two. Needs the updated trailer page; with an older copy of it the previous way is used
- Skip Intro and Skip Recap: a button at the bottom right while the video is inside a known intro or recap (timestamps from TheIntroDB, public, for TMDB titles), in the TV's own player and in player pages. Press OK on it with the pointer, or the Blue key
- Green key: play or pause, in every player (also inside player pages and trailers). The Blue key skips the intro or recap, Yellow still opens subtitles
- Server fallback: when the server in use cannot play a title (error, not found, refused stream), the next server in the priority order is tried for that playback and the player says "Switched to Garage". The server chosen in Settings stays
- Server priority: the list shows 1, 2, 3 and the order can be changed by dragging a server over another with the pointer, or with Move earlier and Move later
- Search forgives typos: a swapped, missing, extra or wrong letter ("avangers", "breking bad", "game of thorns") still finds the title. If TMDB's own search finds little, likely corrections of what was typed are searched too, along with a list of popular titles kept on this TV for a week, and everything is ranked by how close the title is
- Stream URL suffix per server, added exactly as typed after the title part: `{server}/movie/{id}{suffix}` and `{server}/tv/{id}/{season}/{episode}{suffix}` (for example `?server=2` or `/hindi`). It is part of the server list that syncs with the account
- Several media servers: Settings lists every server you added, with a name, Stream URL, catalog URL, token and stream type each. Pick one to make it the active server (it applies at once), add more, or remove the selected one. The order is the priority (Move earlier / Move later). With a CineFlix account the list, the order and the active server are shared by every device and profile of the account, the newest change wins. An existing single server becomes the first entry
- My Videos and MEGA files remember the playback position (saved at most every 5 s, on close, and not in the first 10 s; a finished video is forgotten). Playing them again resumes with a "Resuming from 12:34" toast, in the native player, the MEGA stream, hls.js and in web player pages that report progress. List rows show a thin progress bar and "Resume 12:34"; hold OK (or right click) on such a row to Start over. The next file of a MEGA folder resumes with its own position. Positions sync per profile as `resume` items (`v:<videoId>` and `m:<videoId>:<nodeId>`), the newest wins, and older data downloads once (sync schema 4)
- Next Episode card in the player: the next episode (or MEGA folder file) is resolved when an episode starts, including the first episode of the next season. In the last 30 seconds of videos longer than 5 minutes a card appears at the bottom right with the still, "S1:E3  Title" and a "Starting in 10" countdown, with Play now and Watch credits. Back or Watch credits dismisses it (the first Back never leaves the player), seeking back re-arms it, and at the real end it returns without a countdown. The finished episode is marked watched
- Next episode control in the player bar for series at any time, and the Channel Up key plays the next episode
- Setting "Autoplay next episode" (On by default); Off keeps the card but never starts the countdown. Stored on the device only, never synced
- Continue Watching options menu (press and hold OK, the "..." button, or right click): mark as watched, or remove from Continue Watching
- Mark a single episode watched or not watched from the season list; Continue Watching follows
- Thumbs up and thumbs down ratings on the details page, synced as `rating` items
- "Because you watched" rows on Home (up to two), from titles you rated up or finished
- Kids profiles with a maximum rating (G, PG, PG-13), kid-safe catalog, search and details, and hidden Browse, My Videos and Settings
- Profile PIN (4 to 6 digits, number keys or on-screen keypad): asked when choosing a PIN profile, and when leaving a kids profile
- Voice search: a mic button next to the Search field. It clears the field and opens the TV keyboard, whose voice key dictates into it, and the search runs when the words arrive

### Fixed
- Browse: the filter bar wraps onto a second line now that there is a Streaming on filter, and it overlapped the summary line and the first row of results. The summary and results now start below the bar, whatever its height
- Subtitle length check: a file only slightly longer than the video (up to 1.5%) is no longer squashed by 4%. Only a real frame-rate difference (a file 1.5% to 4.3% too long) is stretched. That wrong stretch could add minutes of drift
- Subtitle panel: the results list no longer sits over the "On:" line and the notes when the controls take two rows. The panel is laid out as a column, so the list starts below whatever is above it
- A server whose embed only answers a request that comes from a frame (vidbolt.pro gives the app's own check a 404) is no longer skipped for the next server. On a 404 with an HTML page the address is looked at in a hidden frame: a player means the title is there, a short "not found" text still falls back to the next server
- Pages that wrap their player in a frame from another site (the TV does not let the app look into that frame) are now opened as the player itself when no video has been seen for 5 seconds and one big frame fills the page. The video is then followed, so Green play/pause, subtitles, skip intro, resume and progress work on these servers. If the player shows no video within 15 seconds the original page is restored
- Removed the note about the page's video from the subtitle panel
- Yellow now opens the subtitle panel and closes it again (it only opened it before, in the player and in player pages)
- Green and the other coloured keys now work while the focus is inside a frame within a player page (a key only reaches the frame that has focus, so every frame in the page is now watched)
- The subtitle panel's note for pages whose video the app cannot see is now plain language instead of mentioning a bridge script
- Removed the on-screen CC button over player pages: some servers draw their own controls in that corner and it was hidden behind them. Press Yellow on the remote for subtitles
- "Stream server error (403)" when switching to a server that refuses the app's own pre-check (servers that guard against hot-linking, which is what a TV's script request looks like): such a server is now opened as a web page, where it answers itself. A new server starts with the stream type of the one in use
- Switching the active server could be undone by another device when this TV's clock was off: versions of the shared server list now come from the sync server's clock, and an edit made here that is not sent yet always wins
- Clicking in a player page closed the whole app: on webOS a pop-up window that a page opens and closes at once (many players do this on the first click) takes the app down with it. The player page can no longer open pop-up windows; the page is told its pop-up opened and closed, so pages that insist on pop-ups keep playing
- Position changes that keep coming in while a video plays no longer postpone the background send to the sync server until playback stops
- MEGA streaming: a late buffer event after closing the player no longer throws
- Left and Right in the player controls now step through the buttons in order, so the Next episode button can be reached with the D-pad
- Subtitles stayed hidden when the page's video went fullscreen; they are now drawn on the page's own video while it is fullscreen
- Fullscreen in player pages: the frame now allows fullscreen for the page after a redirect to another address, which was blocked before
- Back leaves fullscreen first, before the "press Back again" warning

## [1.0.0] - 2026-11-02

First public release.

### Added
- Home, Movies, TV Shows, Browse, Search, My List and Already Watched screens with D-pad and Magic Remote navigation
- TMDB catalog with hero, rows, Top 10, details, cast, trailers, seasons and episodes
- Browse filters: type, sort, genre, year or decade, actor, minimum rating, hide watched
- Player for MP4 and HLS with resume, Continue Watching, next episode, quality switching and media keys
- Web player page mode with Back confirmation, direct reading of the page's video, and an optional page bridge
- Subtitle search through SubDL with a real-clock subtitle engine, per-title memory, delay, and season pack handling for series
- Reference media server and sample library of open-licensed films
- Documentation in `docs/`
