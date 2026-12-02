# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Subtitles are checked against the video's real length. A file that outlasts the video by a frame-rate difference (23.976 against 25) is stretched to fit automatically, and one that is far too long or too short is flagged. "Undo stretch" and "Stretch to fit" are in the panel
- Subtitles panel: "Best match" tries the first four files and keeps the first that fits the video's length (at most four downloads, as SubDL limits them per day)
- Subtitles panel: "Sync to this line" makes the subtitle line nearest to this moment start right now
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
