#!/usr/bin/env python3
"""
Give the installed Throughline the voices and demos made in the dev app.

    python3 scripts/voices-to-app.py          # say what would be copied
    python3 scripts/voices-to-app.py --copy   # copy it

The two keep separate data folders. This only ever adds: a voice the installed
app already has, under any id, is left alone, and so is its name. Close
Throughline first, because it reads its list once, when it opens.
"""
import json, os, shutil, subprocess, sys, time
from hashlib import sha1
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
sys.dont_write_bytecode = True
import demos, saved_voices  # noqa: E402

DEV = ROOT / "python" / "data"
APP = Path.home() / "Library/Application Support/com.sotheareach.voice-clone-tts/data"
COPY = "--copy" in sys.argv
same = lambda file: sha1(Path(file).read_bytes()).hexdigest()

if not APP.is_dir():
    sys.exit("Open Throughline once first, so it has a data folder.")
if COPY and subprocess.run(["pgrep", "-x", "-i", "throughline"], capture_output=True).returncode == 0:
    sys.exit("Throughline is open. Close it, then run this again.")

ours, theirs = saved_voices.load(DEV), saved_voices.load(APP)
have = {same(v.file) for v in theirs} | {v.id for v in theirs}
rows = list(theirs)
for voice in ours:
    if voice.id in have or same(voice.file) in have:
        continue
    print("voice  ", voice.name)
    to = APP / "voices" / Path(voice.file).name
    if COPY:
        shutil.copy2(voice.file, to)
    rows.append(saved_voices.SavedVoice(voice.id, voice.name, str(to), voice.transcript, voice.created))
    have |= {voice.id, same(voice.file)}
if COPY and len(rows) > len(theirs):
    shutil.copy2(APP / "saved_voices.json", APP / f"saved_voices.before-{int(time.time())}.json")
    saved_voices._write(APP, rows)

# Built-in voices the installed app has not made yet. One it has made is its own.
for seed in (DEV / "voices").glob("_builtin_*.wav"):
    if not (APP / "voices" / seed.name).exists():
        print("built-in", seed.name)
        if COPY:
            shutil.copy2(seed, APP / "voices" / seed.name)

def recordings(folder, saved):
    """Every voice in a data folder with the recording it is made from."""
    out = {v.id: Path(v.file) for v in saved}
    for seed in (folder / "voices").glob("_builtin_*.wav"):
        out[seed.stem[len("_builtin_"):].rsplit("_", 1)[0]] = seed
    return out

# The same recording says the same demo, whatever the voice is called.
made = {}
for key, clip in recordings(DEV, ours).items():
    demo = demos.file_for(DEV / "demos", key, str(clip))
    if demo.exists():
        made[same(clip)] = demo
missing = []
for key, clip in recordings(APP, rows).items():
    if not clip.exists():
        continue
    to = demos.file_for(APP / "demos", key, str(clip))
    if to.exists():
        continue
    demo = made.get(same(clip))
    if not demo:
        missing.append(key)
        continue
    print("demo   ", key)
    if COPY:
        to.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(demo, to)
print("no demo to copy (made the first time you press play):", ", ".join(missing) or "none")
