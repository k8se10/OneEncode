# Getting Started with OneEncode

This walks you from a fresh clone of the repo to a working local test stream, and then to adding your first real platform destination. It assumes you're comfortable with a terminal and have (or can install) [OBS](https://obsproject.com/) as your source encoder. Windows only — OneEncode is not tested on other platforms.

For the full config schema, rendition/leg reference, and encoder details, see [`docs/CONFIGURATION.md`](./CONFIGURATION.md). For common problems, see [`docs/TROUBLESHOOTING.md`](./TROUBLESHOOTING.md).

## 1. Prerequisites

**If you used the installer** (`OneEncode-Setup-<version>.exe`), skip to step 3 onward: everything is included. OneEncode opens its own window; closing it leaves it running in the tray, and **Quit** is on the tray icon's menu. Settings live in `%APPDATA%\OneEncode\data` (tray menu, **Open settings folder**). On first launch it offers to copy your settings from an older OneEncode folder.

**If you're running from source** (`npm run dev`), you need:

- **FFmpeg**, available on your system `PATH`. Not committed to this repo — install it however you prefer (e.g. via [Chocolatey](https://community.chocolatey.org/packages/ffmpeg) on Windows: `choco install ffmpeg`), then confirm it's reachable:

  ```bash
  ffmpeg -version
  ```

  If you have an NVIDIA and/or AMD GPU, check that your FFmpeg build actually has hardware encoder support — not every build does:

  ```bash
  ffmpeg -encoders | findstr nvenc
  ffmpeg -encoders | findstr amf
  ```

  You want to see `h264_nvenc` and/or `h264_amf` in the output. If neither shows up, OneEncode will still work — it falls back to the CPU encoder `libx264` — just at a higher CPU cost.

- **Node.js 20+**. Confirm with `node --version`.

- **MediaMTX**, the local RTMP relay server OneEncode uses internally. As of this writing there is no automated fetch script for it yet — you need to download it yourself:
  1. Grab the Windows build from the [MediaMTX releases page](https://github.com/bluenviron/mediamtx/releases).
  2. Extract `mediamtx.exe` into `tools/mediamtx/mediamtx.exe` in this repo (create the folder if it doesn't exist).
  3. That's it — `config/mediamtx.yml` (already committed in this repo) configures it; you don't need to touch MediaMTX's own config yourself.

To build the installer yourself, finish this section and `npm install`, then run `npm run package:win`. It writes `dist-release/OneEncode-Setup-<version>.exe`.

## 2. Clone and install

```bash
git clone <this-repo-url>
cd OneEncode
npm install
npm run web:install    # installs the dashboard frontend's own dependencies
```

## 3. First-time config

OneEncode reads two gitignored local files that never get committed. **You can actually skip this step** — if `config/legs.local.yaml` doesn't exist, OneEncode auto-generates a safe default on startup (one local-file leg, no real credentials needed) so it runs either way, with a banner in the dashboard telling you you're on it. This tutorial still walks through setting up the templates by hand, since you'll want to understand the shape before adding a real platform in step 9:

```bash
cp config/legs.example.yaml config/legs.local.yaml
cp config/secrets.local.example.yaml config/secrets.local.yaml
```

Two concepts you need before editing these:

- **Renditions** describe *what to encode* — resolution, fps, bitrate, codec preference. They're named, reusable objects.
- **Legs** describe *where it goes* — a destination platform (`rtmp-push`) or a local file (`local-file`) — and each leg references a rendition by id. If two legs point at the same rendition, OneEncode only encodes it once and cheaply copies the result to both destinations.

`config/legs.local.yaml` is where both live. `config/secrets.local.yaml` holds only the real destination URLs/stream keys for `rtmp-push` legs, referenced from `legs.local.yaml` by env-var name — never inlined. See `docs/CONFIGURATION.md` for the full schema.

## 4. A minimal first config (no real platform needed yet)

Open `config/legs.local.yaml` and replace its contents with the smallest useful config: one rendition, one local-file leg. This proves the pipeline works end-to-end before you touch any real credentials.

```yaml
ingest:
  listenUrl: "rtmp://127.0.0.1:1935/ingest/live"

relay:
  url: "rtmp://127.0.0.1:1935/relay/live"
  encoder: h264_nvenc
  preset: p1
  tuneLowLatency: true
  bitrateKbps: 40000

encoderPriority:
  - h264_nvenc
  - h264_amf
  - libx264

renditions:
  - id: local-test-720p
    resolution: { width: 1280, height: 720 }
    fps: 30
    videoBitrateKbps: 3000
    audioBitrateKbps: 128
    keyframeIntervalSec: 2
    encoderPreference: [h264_nvenc, h264_amf, libx264]

legs:
  - id: local-archive
    enabled: true
    type: local-file
    renditionId: local-test-720p
    outputDir: "recordings"
    filenamePattern: "test_{timestamp}.mp4"
    priority: 1

restartPolicy:
  maxRestartsPerHour: 5
  backoffInitialMs: 2000
  backoffMaxMs: 60000
```

If your machine doesn't have an NVIDIA GPU, change `encoder: h264_nvenc` under `relay` to `h264_amf` (AMD) or `libx264` (CPU), matching whatever you actually have. `encoderPriority` and each rendition's `encoderPreference` will still fall back automatically, but the top-level `relay.encoder` is not itself a fallback list, so set it to something you know exists.

You don't need to touch `config/secrets.local.yaml` at all for this step — it stays as the placeholder template since this config has no `rtmp-push` legs yet.

## 5. Point OBS at the local ingest

In OBS: **Settings → Stream → Service: Custom...**

- **Server**: `rtmp://127.0.0.1:1935/ingest/live`
- **Stream Key**: leave blank

Don't click "Start Streaming" yet — start the orchestrator first (next step), since MediaMTX needs to be up before OBS can connect.

## 6. Start the orchestrator

```bash
npm run dev
```

A healthy startup looks roughly like this in the console:

```
[oneencode-ui] dashboard listening on http://127.0.0.1:4771 (token required — see state/ui-token.txt)
[oneencode] relay_health: {"event":"relay_health","status":"up",...}
[oneencode] Press Ctrl+C to stop.
```

If it exits immediately with a `config_validation_error`, re-check your YAML against the example above — a common first mistake is a bad indent or a `renditionId` that doesn't match a rendition's `id`.

## 7. Open the dashboard

The orchestrator automatically opens your default browser to the dashboard, already logged in — no manual steps needed. This works by putting a one-time login token in the launch URL, which the dashboard immediately strips out of the address bar after reading it.

If the browser doesn't open automatically (or you're connecting from a different point in time), the dashboard is at `http://127.0.0.1:4771`, and the login token is in `state/ui-token.txt` — paste it into the login screen.

## 8. Confirm the local-file leg is working

1. In OBS, click **Start Streaming**.
2. In the OneEncode dashboard, you should see the `local-test-720p` rendition card show live stats (fps, bitrate) within a second or two, and the `local-archive` leg's status badge turn `RUNNING`.
3. Stop streaming in OBS after a few seconds, then check the `recordings/` folder in this repo — you should have a new `test_<timestamp>.mp4` file that plays back correctly.

If you see this, the whole pipeline — ingest, decode, rendition encode, leg output — is confirmed working.

## 9. Adding your first real platform leg

Twitch is a reasonable first real destination to add (see `docs/CONFIGURATION.md` for why it's the platform this project treats as the reference case). You'll need a real stream key from your Twitch dashboard (**Creator Dashboard → Settings → Stream**).

You can add the leg either through the dashboard or by hand-editing YAML:

**Via the dashboard**: use the **"+ Add rendition"** form (optionally prefill sensible defaults from the "Prefill from a platform's recommended settings" dropdown), then **"+ Add leg"**, choosing type `rtmp-push`, the rendition you just created, and pasting your real Twitch server URL + stream key into the leg's stream URL field. This gets written straight to `config/legs.local.yaml` / `config/secrets.local.yaml` for you, validated against the same schema the orchestrator loads at boot.

**By hand**: add a rendition and a leg to `config/legs.local.yaml` (a leg needs `type: rtmp-push` and a `destinationUrlEnv` name), then add the matching entry to `config/secrets.local.yaml`:

```yaml
ONEENCODE_TWITCH_MAIN_URL: "rtmp://live.twitch.tv/app/YOUR_STREAM_KEY"
```

Either way, **the change applies automatically within about a second** — config hot-reloads, no restart needed. Adding a leg on an already-running rendition doesn't touch anything else already streaming. See `docs/CONFIGURATION.md` for exactly what a given kind of edit does and doesn't restart.

### Going live

**Nothing reaches a real platform until you say so**, even with `enabled: true`. On every start, platforms show **Ready**. Press **Go Live** on the home screen, check the list of destinations in the confirmation, and confirm. **End broadcast** stops them all.

While a broadcast is on, platforms reconnect by themselves, including when OBS stops and starts again. Editing a platform's settings stops that platform until you start it again. Local recording isn't affected by any of this.

## What's next

- [`docs/CONFIGURATION.md`](./CONFIGURATION.md) — full rendition/leg schema, encoder selection and NVENC session limits, rendition dedup, and per-platform notes.
- [`docs/TROUBLESHOOTING.md`](./TROUBLESHOOTING.md) — common problems and their fixes.

## Rerun channel

Play your past streams while you are away.

**Read this first.** The channel draws graphics over YouTube's embedded player and starts each video muted behind a title card. YouTube's terms for embedded players do not allow this, so using it could put your accounts at risk, including suspension or loss of monetisation. The app asks you to accept that before the channel runs, and you use it at your own risk.

1. Open the **Channel** tab and paste YouTube links to your past streams, one per line.
2. In OBS, add a **Browser** source, set it to 1920x1080, and use `http://localhost:4771/player`. Tick **Control audio via OBS** so you can hear and mix it.
3. The channel starts as soon as OBS shows the source. Stream from OBS as usual.

Videos whose owner disallows embedding are skipped and marked in the library. The player only works on the same PC as OneEncode for now.

### Downloading your own streams

Needs [yt-dlp](https://github.com/yt-dlp/yt-dlp) installed and on your PATH; keep it up to date, as YouTube changes often.

1. On the **Channel** tab, press **Get a code**, add it to your YouTube channel description, then verify your channel. You never sign in.
2. **Import my past streams** fills the library.
3. Choose a quality, frame rate and folder, then **Download**. A 30 fps setting converts 60 fps streams after downloading.

Only the verified channel's public and unlisted videos can be downloaded. Downloaded files are kept for you; the channel still plays through YouTube.
