# Editing this recording

This folder is an edit pack from Recording Studio. These notes are for whoever edits it, a person or an AI assistant.

## What is here

| Path | What it is |
|---|---|
| `manifest.json` | Who took part, every file, and where each one sits in time |
| `synced/<person>.wav` | One voice per file, 48 kHz 24-bit. All start at the same moment, run at the same speed and have the same length |
| `synced/<person>.screen.wav` | Sound from what they shared, such as a browser tab, if there was any |
| `synced/mix.m4a` | Everyone together, for a quick listen |
| `video/` | Each camera or shared screen exactly as recorded, at full resolution |
| `audio/` | Each microphone exactly as recorded, before alignment |

Time zero is the moment recording started. Every time below is in seconds from there. A moment at `t` in the recording is at `t - offset` in a video file. `markers` in the manifest are moments the host noted while recording. One that starts "Problem:" shows where someone's recording was at risk.

Use the `synced` files for sound. The sound inside the video files is compressed and is only there for alignment.

## How to edit

The tools are in the [Recording Studio repository](https://github.com/MilUX-Ltd/recording-studio). They need Node 22.18 or later and `ffmpeg` (on a Mac: `brew install ffmpeg`). Get them once, and run every command below in the folder this makes:

```sh
git clone https://github.com/MilUX-Ltd/recording-studio.git
cd recording-studio
```

If you were given an editing link, the command beside it fetches this folder: `node tools/studio.ts pull <link>`. Run it again to resume a download that stopped. Below, `<folder>` is where it was saved.

1. **Transcribe**, unless `transcript.md` is already here. On this computer, with whisper.cpp and a model file: `node tools/studio.ts transcribe <folder> --model <model file>`. With a speech server: `node tools/studio.ts transcribe <folder> --server <address>`. `docs/TRANSCRIPTS.md` in the repository compares them.
   This writes `transcript.md` to read and `words.json`, which has the time of every word.
2. **Agree the edit with the person** before cutting. Read the transcript and the markers. Propose the running order, what to cut and why, quoting the words. Ask about anything that changes what someone appears to say.
3. **Write `<folder>/edit.json`**, as described below.
4. **Check it**: `node tools/studio.ts check <folder>/edit.json`, then `node tools/studio.ts look <folder>/edit.json` for a picture of every segment.
5. **Render a draft**: `node tools/studio.ts render <folder>/edit.json --draft`. Let the person watch it, then change `edit.json` and repeat. Only changed segments are rendered again.
6. **Render the finished version** without `--draft`.

## edit.json

```json
{
  "output": "episode.mp4",
  "size": [1920, 1080],
  "fps": 30,
  "loudness": -16,
  "voices": { "sam": { "gain": 2 } },
  "segments": [
    { "from": 12.4, "to": 48.1, "layout": "grid" },
    { "from": 63.0, "to": 95.5, "layout": "only:sam", "mute": ["alex"], "note": "Alex coughs" },
    { "from": 95.5, "to": 140.2, "layout": "screen:sam" }
  ]
}
```

- `segments` play in the order written. Anything not listed is cut. They can be moved or repeated.
- `layout` is `grid` (everyone), `only:<id>` (one person fills the picture) or `screen:<id>` (their shared screen, with their camera in the corner). The ids are in `manifest.json`.
- `mute` silences people for that segment. Use it for coughs and typing. `<id>.screen` silences the sound of what they shared.
- `voices` sets `gain` in decibels, and `filters` as an ffmpeg audio filter chain. The default filter is `highpass=f=80`, which removes rumble.
- `loudness` is in LUFS. -16 suits podcasts. -14 suits YouTube.
- Name the output `.m4a`, `.mp3` or `.wav` for a sound-only episode.

## Good habits

- Cut in the gaps between words. Look up both edges in `words.json` and leave about 0.1 seconds either side.
- Change layout when the speaker changes, a moment before they start. Hold each shot for at least two or three seconds.
- Hide a cut in the middle of someone's answer by changing the layout at the same point.
- Leave some pauses and hesitations in. People should still sound like themselves.
- Never change what someone meant. If a cut could, ask.
