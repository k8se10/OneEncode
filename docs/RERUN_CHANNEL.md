# The rerun channel

A TV-style channel made from your own past videos. OneEncode picks what plays, draws the on-screen graphics and hands over to you when you go live. OBS shows it through a Browser source and broadcasts it like any other scene.

- [Set it up](#set-it-up)
- [Get your videos](#get-your-videos)
- [Go live](#go-live)
- [The monitor](#the-monitor)
- [What plays next](#what-plays-next)
- [Schedule and live shows](#schedule-and-live-shows)
- [Skip your waiting screens](#skip-your-waiting-screens)
- [On-screen look](#on-screen-look)
- [Where things are kept](#where-things-are-kept)
- [Moving to another PC](#moving-to-another-pc)

## Set it up

1. In OneEncode, open the **Channel** tab.
2. In OBS, add a **Browser** source with the address `http://localhost:4771/player`, size 1920×1080.
3. Tick **Control audio via OBS** on that source so the sound goes into your stream.

The player only works on the same PC as OneEncode.

For your live shows you can add a second Browser source over your camera: `http://localhost:4771/player?overlay=1`. It is transparent, carries your logo and the on-screen notices, and shows **LIVE** only while you are live.

## Get your videos

The channel plays **files on this PC**. A video that isn't downloaded stays in the library but never plays.

The installed app includes [yt-dlp](https://github.com/yt-dlp/yt-dlp), which does the downloading. Run from source, put `yt-dlp.exe` in `tools\yt-dlp` or on your `PATH`.

> **Downloading is against YouTube's terms**, including for your own videos, and could put your channel at risk. OneEncode shows this notice and asks you to accept it before the first download.

1. **Prove the channel is yours.** Press **Get a code**, put the code in your channel's description, then verify. You never sign in. You can verify more than one channel.
2. **Import.** Past live streams and uploaded videos are added to the library. You can also paste video links.
3. **Download.** Choose a quality (source, or 2160p down to 720p), a frame rate and a folder. A 30 fps setting converts 60 fps videos after downloading.

Only public and unlisted videos of a verified channel can be downloaded. Long streams are large: check your free space before downloading many.

**Remove** takes a video out of the library and asks whether to delete its file too. Deleting is permanent.

## Go live

Nothing plays until you press **Go Live** on the Channel tab. It:

- shows a **Starting soon** countdown before the first video (30 seconds by default, or none), so viewers have time to arrive;
- starts the platforms you have set up in OneEncode. If you stream from OBS to a platform directly, start that in OBS yourself.

**Stop the channel** ends it and keeps your place in the video that was on.

### Ending by itself

Switch on **End the stream when the queue runs out** to leave it unattended. After the last queued video the channel shows a closing card for 30 seconds, goes off air and OneEncode stops sending to your platforms. A live show or slot due within 15 minutes keeps it going.

This only ends streams that **OneEncode sends**: set the platform up in OneEncode and stream from OBS into OneEncode. On YouTube, keep **Auto-stop** on in the stream's settings so the broadcast closes about a minute after the video stops.

## The monitor

The screen on the Channel tab.

- **On air** it shows what viewers see, and its controls act on the channel: drag to any point, jump 10 or 60 seconds, pause, start again, or move to the next video. You can also end the opening countdown early.
- **Off air**, or while looking at another video (**Preview** in the library), the same controls move only the monitor. **Put this on** sends that video to the channel.

**Play now** scans the video for your waiting screens, shows what will be skipped, and counts viewers into the change. **Switch now** skips the count.

## What plays next

OneEncode chooses by itself, favouring what hasn't played recently and mixing up similar titles, and shows the reason for each pick.

- **Up next**: **Lock in** keeps a pick in the queue, **Take out** removes it from rotation (the video stays in the library), **Reshuffle** draws again.
- **The channel picks from**: switch Games, Music, or Talk and tech off to leave that kind out.
- **Queue** and **Play now** work on any downloaded video, including ones out of rotation.

A video that can't be played is skipped and marked in the library with the reason.

## Schedule and live shows

Add **rerun** or **live** slots, one-off or weekly. Viewers see a notice whenever the schedule changes. A slot can be edited until it starts, and removed at any time.

**Live always wins.** When a live show is due, or you press **Start a live show**, the video on air is paused where it is. After **Back to reruns** it picks up 15 seconds before that point. A scheduled show that you don't confirm within 10 minutes is postponed and the reruns carry on.

Switching the OBS scene between your camera and the channel is up to you.

### Streams scheduled on YouTube

OneEncode checks your verified channels for scheduled streams every few minutes, or when you press **Check now**, without signing in. Each one is only **offered**:

- **It's a live show** adds it to the schedule, and moves it if you move it on YouTube.
- **It's the rerun stream** leaves it alone and stops offering it.

Only **public** scheduled streams can be seen.

## Skip your waiting screens

For a downloaded video, point out your "starting soon", break and ending screens: mark a frame, upload the artwork, or let OneEncode suggest still stretches. Videos are scanned for those screens, including new downloads, and the channel skips them. **Keep** brings a skipped part back.

## On-screen look

Info bar, title cards, notices, countdowns, transitions and your logo.

- **Themes**: colour themes, or genre themes that follow each video's title (you can override a video's genre).
- **Everything is adjustable**: colours, fonts, shapes, motion, transition, backdrop, corner logo, timings and wording.
- **On-screen label**: tag reruns as **Repeat**, as **Music** (artist and song captions) or not at all, for the channel or one video. Music videos are recognised from their titles.

After updating OneEncode, refresh the OBS Browser source (its properties, **Refresh cache of current page**).

## Where things are kept

| What | Installed app | Run from source |
|---|---|---|
| Library, schedule, look, verified channels | `%APPDATA%\OneEncode\data\state` | `state\` |
| Platforms and stream keys | `%APPDATA%\OneEncode\data\config` | `config\` |
| Downloaded videos | the folder you chose (default `Videos\OneEncode\streams`) | the same |

## Moving to another PC

Quit OneEncode on both PCs. Copy the `state` and `config` folders from the first to the same place on the second, and copy your downloaded videos to the same folder path. Your verified channels carry over.

`secrets.local.yaml` in `config` holds your stream keys: don't send it to anyone or upload it. `state\ui-token.txt` doesn't need copying.
