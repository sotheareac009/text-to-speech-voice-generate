# Throughline

A desktop app that turns an idea into a finished video: script, voice, pictures or animation, captions, music, and publishing. Khmer and English are both fully supported.

This project is the **app and the voice engine**. The videos are made by a second project, [shorts-studio](https://github.com/sotheareac009/shorts-studio), which runs beside it.

| Page | What it does | Needs shorts-studio |
|---|---|---|
| Voice Studio | Turns text into speech | No |
| Voices | Clones a voice from a short sample | No |
| Shorts, Batch | One video, or many, from ideas | Yes |
| Cartoon | An animated cartoon with voice, music and effects | Yes |
| Explainer (hidden from the menu) | A teaching video | Yes |
| Pictures | Makes images | Yes |

```
Throughline app ──► voice engine   (port 8008, this project)
      └───────────► shorts engine  (port 8787, shorts-studio) ──► Claude Code
```

## What you need

- A Mac with Apple Silicon, macOS 12 or later. 24 GB of memory is comfortable; 16 GB works but is slower.
- About 10 GB of free disk space for the voice engine and its model, and more for videos.
- [Homebrew](https://brew.sh)
- For everything except Voice Studio and Voices: your own Claude plan that includes Claude Code.

## Install

```bash
xcode-select --install
brew install node python@3.11 rust

git clone -b windows-exe git@github.com:sotheareac009/text-to-speech-voice-generate.git voice-clone-tts
cd voice-clone-tts
npm install

cd python
python3.11 -m venv .venv-voxcpm
.venv-voxcpm/bin/pip install --upgrade pip
.venv-voxcpm/bin/pip install -r requirements.txt
```

To make videos too, set up [shorts-studio](https://github.com/sotheareac009/shorts-studio) in the folder **next to** this one.

## Run

```bash
npm run tauri dev
```

The app starts the voice engine by itself. Wait for **Engine ready**. The first time, it downloads the voice model (about 5 GB).

For the video pages, also start the shorts engine in a second Terminal window:

```bash
cd ../shorts-studio
npm run dev
```

## Publish to YouTube (optional)

Uploading needs your own Google client:

1. Follow the steps written inside `.env.example` to get a client ID and a client secret.
2. In the app, open **Settings**, then **Publishing keys**, paste them and press **Save**. They work at once.

To build an app that already has them, copy `.env.example` to `.env` and fill it in instead. Keys saved in Settings are used first. Never commit or share `.env`.

Settings also keeps the keys of a Facebook app, and lists the Facebook Pages of each account you connect. On Shorts, Batch, Cartoon, 3D cartoon, 2D animation and 3D explainer you then pick the Pages to post to.

## Build an installer

```bash
./scripts/build-dmg.sh          # builds the DMG, then checks that it will open on another Mac
```

The DMG is saved in `src-tauri/target/release/bundle/dmg/`. It contains the app only: the voice engine installs itself on first launch, and shorts-studio is always set up separately.

## Check your changes

```bash
npm test
npm run build
```

## Where things are

| Path | What |
|---|---|
| `src/` | The interface (React) |
| `src-tauri/` | The desktop shell (Rust): starts the voice engine, YouTube upload |
| `python/` | The voice engine (VoxCPM2) |
| `python/data/` | Clips and cloned voices, when running from source |
| `brand/` | The logo |

## More

- [Full guide](docs/GUIDE.md): setting up a new computer, using each page, fixing problems
- [Cartoon story formulas](docs/STORY-FORMULA.md): the ways a cartoon script is written, with examples
- [How it works](docs/HOW-IT-WORKS.md): engineering notes

Only clone voices you have permission to use.
