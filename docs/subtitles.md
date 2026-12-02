# Subtitles

CineFlix can search subtitles on the internet through [SubDL](https://subdl.com), so you do not have to build that into your own player page.
Subtitles you serve yourself (WebVTT in the stream response, see [Media server API](media-server-api.md)) work separately and need no key.

## Setup

1. Get a free API key at [subdl.com/panel/api](https://subdl.com/panel/api).
2. Put it in `js/config.local.js` as `subdlKey`, or enter it under **Settings > Subtitles**.
3. Set the languages to look for, for example `EN` or `EN,SV`. The first language is listed first.

## Using it

While a title plays, press the **yellow** remote button, or click **CC** with the Magic Remote.
Pick a result: CineFlix downloads it, draws it over the video and remembers the choice for that movie or episode.
Delay buttons shift the timing if a file is slightly off. Results are sorted by your language order, then regular before hearing-impaired.

## How the clock works

Subtitles follow the real video clock and nothing else.

- They **stop when the video pauses**, stalls, buffers or ends, and they **jump when you seek**.
- If the clock goes quiet for more than one second, the text stops rather than guessing.
- For videos CineFlix plays itself, the clock is the video element. For your own web player page, see [Player pages](player-pages.md).

## Fullscreen

CineFlix draws subtitles above your page, and a fullscreen video is drawn over that layer. While the page's video is fullscreen, CineFlix therefore adds the same subtitles
as a text track on the video itself (one track named "CineFlix" per video), which the browser draws inside the fullscreen video and keeps in step with it.
When fullscreen ends, the track is switched off and the normal layer takes over again. This needs the TV to let CineFlix read your page's video, as described in [Player pages](player-pages.md).

## TV series: season packs

For episodes, SubDL often only has a zip containing a whole season. CineFlix handles this for you:

- Results made for your exact episode come first. Full-season zips follow, labelled "Full season zip, episode N picked for you".
- When you choose one, CineFlix opens the zip and loads only the file for the episode you are watching. It recognises common
  names such as `S01E03`, `1x03`, `[3.10]`, `Episode 3` and `03 - Title`.
- If a pack has no file for your episode, you get a message to try another result, and a wrong episode is never loaded.

## Turning subtitles on, and timing

Press Yellow (or choose Subtitles) with subtitles off and CineFlix picks the best file by itself. It tries the first four results in
order (at most four downloads, because SubDL limits downloads per day) and keeps the first whose length fits the video. When none fits,
the first one that can be read is used anyway, and Auto sync (below) may still put it right. With subtitles on, the panel shows
Language, Turn off, -0.5s and +0.5s, the file in use and the other files to choose from, in case the timing is not right.

Subtitles come on by themselves for every movie and series (not saved links or MEGA files): when the video opens, with no key press, a saved
choice for it is restored, otherwise the best file is picked as above with the panel closed, once the video's length is known. "Turn off" ends
this for that movie, or for the whole series. It needs the SubDL key.

A file is checked against the video's real length (when it is 10 minutes or more):

- A file up to 1.5% longer than the video is left alone (another cut or the end credits). A file 1.5% to about 4.3% too long is stretched by
  a standard frame-rate ratio (0.999, 0.96 or 0.95904) when one fits.
- A file far too long, or under 45% of a video of 20 minutes or more, does not count as fitting.
- When the TMDB number finds no file made for the episode, the show's name is searched too and the results are merged.

## Auto sync (listens to the video's sound)

A length check cannot tell why a file is off. Auto sync looks at the sound instead:

- While a title plays with subtitles on, the loudness of the speech band (300 to 3400 Hz) is measured ten times a second for a window of
  about 2.5 minutes. Only those level numbers are kept, only while the player is open, and nothing is recorded or sent anywhere.
  The measuring is not connected to the speakers, so what you hear is untouched.
- When people speak is compared with when the subtitle lines are shown, at every delay from -2 to +2 minutes. The delay with a clear match is
  applied. A very clear match is acted on after one minute.
- If the lines do not fit at their own speed it also tries the usual frame-rate ratios (25 / 23.976 and so on).
- A second window, at least 10 minutes of video later, gives a second point and fixes a different cut. (The file route uses three windows and adds up their scores, which also copes with dense dialogue.)
- It acts only on a clear match (clear peak, well above every other delay), and stops for a subtitle once you adjust it by hand with -0.5s or +0.5s.
- **From the file (preferred):** when the server hands the player a video address, the app reads only the audio of three 100-second
  windows (about 12%, 40% and 68% into the video), decodes them and compares them with the lines. That takes a few seconds, works
  wherever you are in the video, and does not need the page's player or playback. It is why a page whose video the app may not read
  (cross-origin, protected) can still be aligned. The address is recognised by the first bytes of the file, not by its name:

  | Kind | Files | Audio read |
  | --- | --- | --- |
  | MP4 family | mp4, m4v, mov, 3gp | AAC, HE-AAC, MP3 |
  | HLS | m3u8 (TS or fMP4 segments, master or media playlist) | AAC, MP3 (an audio-only playlist, else the smallest picture) |
  | Matroska / WebM | mkv, webm | AAC, MP3, Opus, Vorbis, FLAC |
  | MPEG-TS | ts, m2ts, mts | AAC, MP3 |
  | FLV | flv | AAC, MP3 |
  | AVI | avi | MP3, AAC |

  Not readable from the file: AC-3, E-AC-3 and DTS audio, WMV/ASF, MPEG-PS and encrypted HLS. For those it falls back to listening
  during playback.
- **Choosing the file by sound:** when several subtitle files exist (Best match), up to four are downloaded in order and each is scored against
  the same windows. A file that fits clearly is used at once (the rest are not downloaded). Otherwise the best-scoring file is used.
  Without a readable sound the length check above decides.
- **By listening:** it needs to read the video's sound. That works for the app's own player and for pages whose video the app may look into. A protected stream or a
  video in a frame the app may not look into cannot be read: Auto sync then does nothing.

Matching by sound is a check on when people speak: dubbed audio, music-only scenes or a subtitle for another language's timing can
leave it without a clear match, and then nothing is changed.

## Details

- Search: `GET https://api.subdl.com/api/v1/subtitles` with the TMDB id, `type`, and for series `season_number` and `episode_number`.
- Download: `https://dl.subdl.com{url}`. The API key is stripped from download links; it is not needed to download.
- Formats: SRT and WebVTT, zipped or plain. Legacy encodings are guessed from the language. HTML-style italics are rendered; ASS codes are removed.
- A rejected key shows "SubDL did not accept your API key". Daily download limits are SubDL's and show a clear message.
- Choices are stored in the TV's local storage (the 12 most recent titles).
