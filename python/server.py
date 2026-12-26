"""
Local text-to-speech + voice cloning engine for the Tauri app.

Powered by VoxCPM2 (Apache-2.0), which covers 30 languages including Khmer,
clones a voice from a short clip, and can invent a voice from a description.

Pipeline for every request:
    text → normalisation per script run (Khmer numbers/dates → spoken
           words; English symbols and shorthand → words)
         → long-form chunking (keeps long text from tearing)
         → VoxCPM2, with the voice pinned across chunks and, when the
           commercial tuner is on, a style instruction steering the delivery
         → mastering (levelled, brightened, brought to a delivery loudness)
         → 48 kHz WAV on disk, served from /audio/<id>.wav

Listens on 127.0.0.1 only; no audio leaves the machine. Tauri starts/stops it.

Run standalone:
    python server.py
"""

from __future__ import annotations

import json
import math
import os
import re
import sys
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from starlette.concurrency import run_in_threadpool

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")


class _UnbreakableStream:
    """A stream whose writes can never raise.

    The engine runs as a child process. If whatever started it exits first,
    the pipe it was writing to loses its reader, and the very next write raises
    BrokenPipeError. Raised from a log line in the middle of a request, that
    aborted the whole job with "Synthesis failed: [Errno 32] Broken pipe" —
    VoxCPM2 draws a progress bar on stderr while it generates, so every
    synthesis hit it. Logging must never be able to fail the work it describes.
    """

    def __init__(self, stream):
        self._stream = stream

    def write(self, data):
        try:
            return self._stream.write(data)
        except UnicodeEncodeError:
            # Only reachable if the console cannot be switched to UTF-8 below.
            # Drop the characters it cannot take rather than the whole line.
            try:
                coding = getattr(self._stream, "encoding", None) or "ascii"
                self._stream.write(data.encode(coding, "replace").decode(coding))
            except (OSError, ValueError, UnicodeError):
                pass
            return len(data) if data else 0
        except (OSError, ValueError):
            return len(data) if data else 0

    def writelines(self, lines):
        for line in lines:
            self.write(line)

    def flush(self):
        try:
            self._stream.flush()
        except (OSError, ValueError):
            pass

    def __getattr__(self, name):          # isatty, fileno, encoding, …
        return getattr(self._stream, name)


# The scripts here are Khmer, and on Windows Python encodes stdout in the
# machine's legacy code page — cp1252 on an English install, which has no Khmer
# in it, so printing a Khmer path or script would raise. The app sets
# PYTHONUTF8=1 when it starts the engine; this covers running it by hand.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError, ValueError):
        pass  # not a reconfigurable text stream (redirected, or already wrapped)

# Before the third-party imports, so uvicorn and transformers capture these.
sys.stdout = _UnbreakableStream(sys.stdout)
sys.stderr = _UnbreakableStream(sys.stderr)

import soundfile as sf  # noqa: E402
import uvicorn  # noqa: E402
from fastapi import FastAPI, File, Form, HTTPException, UploadFile  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse  # noqa: E402

import saved_voices  # noqa: E402
from denoise import clean_sample  # noqa: E402
import demos  # noqa: E402
from khmer_repeat import repeat_status  # noqa: E402
from pronounce import lexicon_status, speakable  # noqa: E402
from longform import (  # noqa: E402
    Cancelled,
    Hold,
    Tally,
    VoicePrint,
    gap_for,
    generate_long,
    split_marked,
)
from mastering import CLEANUP_DEFAULT, loudness_lufs, master, true_peak_db  # noqa: E402
from share import EXPORT_SUFFIXES, TARGETS, export  # noqa: E402
from styles import build_direction, plain_direction, tuner_catalog  # noqa: E402
from voices import (  # noqa: E402
    BUILTIN_VOICES,
    DESIGN_TAKES,
    KIND_RANGES,
    SEED_TEXT,
    design_take,
    designed_voice,
    tidy_description,
    voice_catalog,
)

#: What this build of the engine supports. Named rather than numbered: the app
#: asks "can you read a script?", which is answerable, instead of comparing
#: version numbers and guessing what a difference implies.
FEATURES = ["long", "script", "join", "check", "hold", "film", "repeat", "design", "demo"]

HOST = "127.0.0.1"
PORT = int(os.environ.get("VOICE_PORT", "8008"))
MODEL_ID = os.environ.get("VOICE_MODEL", "openbmb/VoxCPM2")
#: "mps", "cpu", or empty to choose automatically.
DEVICE = os.environ.get("VOICE_DEVICE", "").strip().lower()

DATA_DIR = Path(os.environ.get("VOICE_DATA_DIR", Path(__file__).parent / "data"))
VOICES_DIR = DATA_DIR / "voices"
VOICES_DIR.mkdir(parents=True, exist_ok=True)

# Generated clips are written here and served from /audio/<id>.wav rather than
# handed back as bytes: the webview's media player needs a real URL it can make
# byte-range requests against, and the app saves a copy straight from the file.
OUT_DIR = DATA_DIR / "out"
DEMOS_DIR = DATA_DIR / "demos"
#: One demo is made at a time, so pressing play twice does not make it twice.
_demo_lock = threading.Lock()
OUT_DIR.mkdir(parents=True, exist_ok=True)
KEEP_RESULTS = 20               # older clips are pruned after each generation
#: Clips at least this big are never pruned. Half a minute of speech took the
#: machine a couple of minutes to make, and a script's scenes are exactly this
#: size — fifteen of them plus a few test renders would push the earliest ones
#: out of a twenty-clip window and silently delete an hour of work that the app
#: still has listed. Thirty seconds of 48 kHz 16-bit mono, about 2.9 MB.
KEEP_ALWAYS_BYTES = 30 * 48_000 * 2
_ID_RE = re.compile(r"[0-9a-f]{32}")

_model = None
_status = "loading"      # loading | ready | error
_error_detail = ""
#: Which device the model actually ended up on, once it has loaded.
_device = ""
#: Why loading is taking so long, in words the UI can show. On a machine that
#: has never run this model, startup is a ~5 GB download, and a progress-free
#: "Starting engine…" for ten minutes looks indistinguishable from a hang.
_notice = ""
_voice_paths: dict[str, Path] = {}      # voice_id -> uploaded sample
_voice_prompts: dict[str, str] = {}     # voice_id -> transcript of that sample
_design_lock = threading.Lock()


def _restore_saved_voices() -> None:
    """Put previously saved clones back into the lookup tables.

    Without this the index would list a voice the picker could show but /tts
    could not find, which is a worse failure than not listing it: the person
    clicks their own voice and is told it does not exist.
    """
    for voice in saved_voices.load(DATA_DIR):
        _voice_paths[voice.id] = Path(voice.file)
        if voice.transcript:
            _voice_prompts[voice.id] = voice.transcript


_restore_saved_voices()


def _model_is_cached() -> bool:
    """Has huggingface_hub already downloaded this model?

    Only used to word the loading message. Reading the cache layout rather than
    asking the hub keeps startup offline-safe.
    """
    home = Path(os.environ.get("HF_HOME", Path.home() / ".cache" / "huggingface"))
    hub = Path(os.environ.get("HUGGINGFACE_HUB_CACHE", home / "hub"))
    return (hub / ("models--" + MODEL_ID.replace("/", "--"))).exists()


def _devices_to_try() -> list[str]:
    """Devices to attempt, best first.

    The GPU is far faster, but VoxCPM2 is a 2B-parameter model that loads in
    float32 — around 9 GB. The MPS allocator's ceiling is a fraction of the
    machine's memory, and on a 16 GB Mac that works out at about 9 GB, so the
    load dies partway through with "MPS backend out of memory". The CPU has no
    such ceiling, so it is a fallback rather than a failure: slower, but it
    runs. A machine with more memory never reaches the fallback.
    """
    if DEVICE in {"cpu", "mps", "cuda"}:
        return [DEVICE]
    try:
        import torch
        if torch.backends.mps.is_available():
            return ["mps", "cpu"]
        # Windows and Linux: the same argument with a different accelerator.
        # Without this the engine runs on the CPU on every machine that is not
        # a Mac, which works and is slow enough to look broken — a minute of
        # narration is minutes of waiting rather than seconds.
        if torch.cuda.is_available():
            return ["cuda", "cpu"]
    except Exception:  # noqa: BLE001
        pass
    return ["cpu"]


def _release_memory() -> None:
    """Hand back whatever a failed load managed to allocate."""
    try:
        import gc
        import torch
        gc.collect()
        if torch.backends.mps.is_available():
            torch.mps.empty_cache()
        elif torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:  # noqa: BLE001
        pass


def _out_of_memory(exc: BaseException) -> bool:
    return "out of memory" in str(exc).lower()


def _load_model() -> None:
    global _model, _status, _error_detail, _notice, _device
    if _model_is_cached():
        _notice = "Loading the voice model…"
    else:
        _notice = (
            "First run: downloading the voice model (about 5 GB). "
            "This happens once — later launches take seconds."
        )

    try:
        from voxcpm import VoxCPM
    except Exception as exc:  # noqa: BLE001
        _status = "error"
        _error_detail = f"{type(exc).__name__}: {exc}"
        _notice = ""
        print("[engine] voxcpm failed to import:\n" + traceback.format_exc(), flush=True)
        return

    candidates = _devices_to_try()
    failure: BaseException | None = None
    for index, device in enumerate(candidates):
        last = index + 1 >= len(candidates)
        try:
            print(f"[engine] loading {MODEL_ID} on {device} — {_notice}", flush=True)
            _model = VoxCPM.from_pretrained(MODEL_ID, load_denoiser=False, device=device)
            _device = device
            _status = "ready"
            # Say so permanently when the GPU could not be used: it is the
            # difference between roughly 2x realtime and something far slower,
            # and the user should not have to wonder why it feels sluggish.
            _notice = (
                ""
                if device != "cpu" or candidates == ["cpu"]
                else "Not enough GPU memory for the voice model, so it is running on the "
                "CPU. Everything works, but generating takes longer."
            )
            print(f"[engine] ready on {device}", flush=True)
            return
        except Exception as exc:  # noqa: BLE001
            failure = exc
            _model = None
            print(
                f"[engine] loading on {device} failed:\n" + traceback.format_exc(),
                flush=True,
            )
            _release_memory()
            if _out_of_memory(exc) and not last:
                print("[engine] out of GPU memory — retrying on the CPU", flush=True)
                continue
            break

    _status = "error"
    _error_detail = f"{type(failure).__name__}: {failure}"
    _notice = ""


app = FastAPI(title="Voice Engine")
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)


@app.on_event("startup")
def _startup() -> None:
    threading.Thread(target=_load_model, daemon=True).start()


@app.get("/tuner")
def tuner() -> JSONResponse:
    """The built-in voices and the tuner's presets, so the UI doesn't hard-code
    them and can't drift from what the engine actually does."""
    # Built-ins first, then the person's own clones. Theirs come second
    # because the built-ins are what a new install can use immediately.
    voices = voice_catalog() + saved_voices.catalog(DATA_DIR)
    return JSONResponse({**tuner_catalog(), "voices": voices})


@app.get("/health")
def health() -> JSONResponse:
    # Once loaded, report where the model actually is rather than what the
    # machine is capable of — those differ whenever the fallback was taken.
    device = _device
    if not device:
        try:
            import torch
            device = "mps" if torch.backends.mps.is_available() else (
                "cuda" if torch.cuda.is_available() else "cpu")
        except Exception:  # noqa: BLE001
            pass
    return JSONResponse(
        {
            "status": _status,
            "device": device,
            # An error when there is one, otherwise what loading is busy with.
            "detail": _error_detail or _notice,
            "model": MODEL_ID,
            # What this engine can do, so the app never has to find out by
            # sending a request and reading the rejection. The app and the
            # engine are built and shipped together but do not have to be
            # *running* together: a rebuilt window talking to an engine still
            # running yesterday's code produced a bare validation error, which
            # is the least useful thing either of them could have said.
            "features": FEATURES,
            # How the words are being said: the pronunciation entries in
            # force, and where to add more. Reported so a wrong reading can be
            # checked against what is actually loaded rather than guessed at.
            "pronounce": lexicon_status(),
            # The words known to take the repetition sign ៗ, and where to add
            # one. A sign over a word nobody has listed is still written out,
            # by measurement rather than by knowledge, and the engine says so
            # in the log when it has had to guess.
            "repeat": repeat_status(),
        }
    )


@app.get("/voices")
def list_saved_voices(q: str = "", page: int = 0, size: int = 10) -> JSONResponse:
    """The person's own clones, a page at a time. `/tuner` still has every voice, for the pickers."""
    return JSONResponse(saved_voices.page(DATA_DIR, q, page, size))


@app.post("/voices")
async def register_voice(
    sample: UploadFile = File(...),
    transcript: str = Form(""),
    clean: bool = Form(True),
    name: str = Form(""),
) -> JSONResponse:
    """Save a voice sample to clone from, cleaned of background by default.

    `transcript` is optional but, when the text really matches the clip, it
    makes the clone noticeably closer.

    `clean` runs the sample through `denoise.clean_sample` first. It is on by
    default because the model clones the whole sound of the reference, not
    only the speaker: a sample recorded over traffic produces a voice with
    traffic under every sentence it later speaks. Measured on a real 26 s
    phone recording, cleaning the reference took the *generated* speech from a
    -17.1 dB noise floor to -43.5 dB.

    The original upload is always kept beside the cleaned version. Cleaning is
    a lossy judgement call, and someone who dislikes the result needs the file
    they actually sent to still be there.
    """
    raw = await sample.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty file.")

    allowed = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm", ".aac"}
    ext = Path(sample.filename or "").suffix.lower()
    if ext not in allowed:
        ext = ".wav"

    voice_id = uuid.uuid4().hex
    path = VOICES_DIR / f"{voice_id}{ext}"
    path.write_bytes(raw)

    report: dict | None = None
    if clean:
        cleaned = VOICES_DIR / f"{voice_id}.clean.wav"
        try:
            # Off the event loop. Separation is tens of seconds of CPU work,
            # and this endpoint is `async`, so running it inline would stall
            # every other request for the duration — including the /health
            # poll the interface uses to draw the engine badge. `/tts` gets
            # this for free by being a sync `def`, which FastAPI already
            # hands to a worker thread.
            result = await run_in_threadpool(clean_sample, path, cleaned)
            report = result.as_dict()
            path = cleaned
            print(
                f"[engine] cleaned voice sample: SNR {result.snr_before} -> "
                f"{result.snr_after} dB (+{result.improvement_db}) in {result.seconds}s"
                + (f" | {result.separation_error}" if result.separation_error else ""),
                flush=True,
            )
        except Exception as exc:  # noqa: BLE001
            # Never lose an upload over the cleanup step: fall back to the
            # original file, which is exactly what the app did before this
            # existed, and tell the interface why it is not cleaned.
            print("[engine] voice cleanup failed:\n" + traceback.format_exc(), flush=True)
            report = {"failed": str(exc)}

    _voice_paths[voice_id] = path
    if transcript.strip():
        _voice_prompts[voice_id] = transcript.strip()

    # Keep it. A clone someone recorded, cleaned and checked should still be
    # there tomorrow, under a name they recognise — not something they have to
    # upload again every session. `path` is the cleaned file when cleaning ran,
    # which is the one that should be cloned from later as well.
    saved = saved_voices.add(
        DATA_DIR,
        voice_id,
        name or Path(sample.filename or "").stem or "",
        path,
        transcript,
    )
    return JSONResponse({"voice_id": voice_id, "cleanup": report, "name": saved.name})


@app.post("/voices/design")
def design_voice(describe: str = Form(...), kind: str = Form("")) -> JSONResponse:
    """Make a new voice from words, as a clip to listen to.

    Nothing is saved: a voice nobody keeps is only a clip, and goes the way of
    every other clip. To keep one, send it to `/voices` with the `text` given
    here as its transcript.

    The model is let go between takes, so that a film being narrated meanwhile
    waits for one take rather than for all of them.
    """
    if _status != "ready" or _model is None:
        raise HTTPException(status_code=503, detail=f"Engine not ready ({_status}). {_error_detail}")
    describe = tidy_description(describe)
    if not describe:
        raise HTTPException(status_code=400, detail="Say how the voice should sound.")
    if kind not in KIND_RANGES:
        raise HTTPException(status_code=400, detail=f"kind is one of {', '.join(KIND_RANGES)}.")

    started = time.perf_counter()
    best = None
    for take in range(DESIGN_TAKES):
        if not _speak_lock.acquire(timeout=_SPEAK_WAIT):
            if best is not None:
                break
            raise HTTPException(status_code=503, detail="The voice engine is busy with another read.")
        try:
            made = design_take(_model, describe, KIND_RANGES[kind])
        except Exception as exc:  # noqa: BLE001
            print("[engine] voice design failed:\n" + traceback.format_exc(), flush=True)
            raise HTTPException(status_code=500, detail=f"The voice could not be made: {exc}")
        finally:
            _speak_lock.release()
        print(f"[engine] new voice, take {take + 1}: {made[2] if made else 'empty'}", flush=True)
        if made and (best is None or made[1] > best[1]):
            best = made
        # The first that sounds like who was asked for will do.
        if best is not None and best[1][0]:
            break
    if best is None:
        raise HTTPException(status_code=500, detail="Every try came out silent. Try again.")

    rate = _model.tts_model.sample_rate
    audio_id = uuid.uuid4().hex
    sf.write(OUT_DIR / f"{audio_id}.wav", best[0], rate, format="WAV", subtype="PCM_16")
    _prune_results()
    return JSONResponse({
        "id": audio_id,
        "url": f"/audio/{audio_id}.wav",
        "text": SEED_TEXT,
        "duration": round(len(best[0]) / float(rate), 2),
        "render_seconds": round(time.perf_counter() - started, 1),
    })


@app.patch("/voices/{voice_id}")
def rename_voice(voice_id: str, name: str = Form(...)) -> JSONResponse:
    if not saved_voices.rename(DATA_DIR, voice_id, name):
        raise HTTPException(status_code=404, detail="No such saved voice.")
    return JSONResponse({"ok": True, "name": name.strip()})


@app.delete("/voices/{voice_id}")
def forget_voice(voice_id: str) -> JSONResponse:
    """Forget a saved voice and delete its recording."""
    if not saved_voices.remove(DATA_DIR, voice_id):
        raise HTTPException(status_code=404, detail="No such saved voice.")
    _voice_paths.pop(voice_id, None)
    _voice_prompts.pop(voice_id, None)
    demos.forget(DEMOS_DIR, voice_id)
    return JSONResponse({"ok": True})


@app.get("/voices/{voice_id}/demo")
def voice_demo(voice_id: str) -> FileResponse:
    """A short story from this voice, made the first time and kept."""
    if _status != "ready" or _model is None:
        raise HTTPException(status_code=503, detail="The voice engine is still loading. Try again in a moment.")
    reference, _ = _voice_reference(voice_id)
    path = demos.file_for(DEMOS_DIR, voice_id, reference)
    # One already made plays at once, even while another voice's is being made.
    if not path.exists():
        with _demo_lock:
            # Made by whoever was in front, perhaps.
            if not path.exists():
                for text in (demos.TEXT, f"{demos.TEXT} {demos.MORE}"):
                    made = json.loads(synthesize(text=text, voice=voice_id, film="", **demos.READ).body)
                    if made["duration"] >= demos.LEAST:
                        break
                DEMOS_DIR.mkdir(parents=True, exist_ok=True)
                os.replace(OUT_DIR / f"{made['id']}.wav", path)
                demos.forget(DEMOS_DIR, voice_id, keep=path)
    return FileResponse(path, media_type="audio/wav")


def _finite(value, digits: int = 2) -> float | None:
    """JSON has no -inf: a silent clip reports a null loudness instead.

    Two decimals suits a figure in decibels. A pace is in seconds per
    syllable, where the whole working range is a fifth of a second wide and
    six percent of it is the tolerance — rounded to two decimals, a scene
    three percent off the film reads as exactly on it. Those ask for `digits`.
    """
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(number, digits) if math.isfinite(number) else None


def _prune_results(keep: int | None = None) -> None:
    """Keep only the most recent clips so the data dir doesn't grow forever."""
    keep = KEEP_RESULTS if keep is None else keep
    clips = sorted(OUT_DIR.glob("*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in clips[keep:]:
        try:
            if stale.stat().st_size >= KEEP_ALWAYS_BYTES:
                continue                       # a long read: too expensive to drop
        except OSError:
            pass
        # Drop the chat-app exports built from this clip too, or they outlive
        # the WAV and the directory fills up with orphans.
        for suffix in (".wav", *EXPORT_SUFFIXES):
            try:
                stale.with_suffix(suffix).unlink()
            except OSError:
                pass


MEDIA_TYPES = {
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
}


@app.get("/audio/{name}")
def get_audio(name: str) -> FileResponse:
    """Serve a generated clip, or one of the chat-app exports built from it.

    Range requests are handled by FileResponse, which the webview's audio
    element relies on for playback and seeking."""
    requested = Path(name)
    stem = requested.stem
    suffix = requested.suffix.lower() or ".wav"
    if not _ID_RE.fullmatch(stem) or suffix not in MEDIA_TYPES:
        raise HTTPException(status_code=404, detail="No such clip.")
    path = OUT_DIR / f"{stem}{suffix}"
    if not path.exists():
        raise HTTPException(status_code=404, detail="That clip is gone — generate it again.")
    return FileResponse(path, media_type=MEDIA_TYPES[suffix])


@app.post("/export/{audio_id}")
def export_clip(audio_id: str, target: str = Form(...)) -> JSONResponse:
    """Re-encode a finished clip for a chat app.

    Telegram treats only OGG/Opus as voice, so sharing the WAV would arrive as a
    file attachment. The result is cached next to the clip: re-sharing the same
    take costs nothing. See `share.py` for what each target wants.
    """
    if not _ID_RE.fullmatch(audio_id):
        raise HTTPException(status_code=404, detail="No such clip.")
    if target not in TARGETS:
        raise HTTPException(status_code=400, detail=f"Unknown share target {target!r}.")

    source = OUT_DIR / f"{audio_id}.wav"
    if not source.exists():
        raise HTTPException(status_code=404, detail="That clip is gone — generate it again.")

    try:
        path, spec, encoder = export(source, target)
    except Exception as exc:  # noqa: BLE001
        print("[engine] export failed:\n" + traceback.format_exc(), flush=True)
        raise HTTPException(
            status_code=500, detail=f"Could not encode for {target}: {exc}"
        ) from exc

    return JSONResponse(
        {
            "id": audio_id,
            "target": spec.key,
            "label": spec.label,
            "note": spec.note,
            "format": path.suffix.lstrip("."),
            "encoder": encoder,
            "path": str(path),
            "url": f"/audio/{path.name}",
            "bytes": path.stat().st_size,
        }
    )


@app.post("/tts")
def synthesize(
    text: str = Form(...),
    voice: str = Form("female"),     # "female" | "male" | a voice_id
    # Commercial tuner. `style` empty or "none" means an undirected read.
    style: str = Form(""),
    energy: int | None = Form(None),
    pace: str = Form(""),
    mastering: str = Form(""),
    #: Which film this clip belongs to, if it belongs to one — any name the
    #: caller likes, the same one for every scene of the same video. A short
    #: video is read one scene at a time, each in its own request, so without
    #: this there is nothing that sees them together and every scene is
    #: levelled, paced and voiced against itself. See `_film_hold`.
    film: str = Form(""),
) -> JSONResponse:
    if _status != "ready" or _model is None:
        raise HTTPException(status_code=503, detail=f"Engine not ready ({_status}). {_error_detail}")

    text = text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="No text to speak.")

    # Khmer digits are read as digits by the model, so spell them out first.
    # Runs as a whole, not only on Khmer text: a mixed string needs its English
    # run normalised in English, and an English-only one still has symbols and
    # shorthand to spell out.
    text = speakable(text)

    reference, prompt_text = _voice_reference(voice)
    direction = _direction_for(style, energy, pace, mastering)
    film = film.strip()[:120]
    # What this clip is held to, if anything. Without a film named there is
    # nothing to hold it to and nothing to measure it against, so it is
    # checked only against itself — which still catches a sentence the model
    # got wrong, and says nothing about matching the scene beside it.
    hold = _film_hold(film) if film else None
    # Filled in by the read and reported back: a scene that came out wrong has
    # to say so. A short video's scenes were the one path through this engine
    # that was never checked, and an unchecked scene goes into the video.
    tally = Tally()
    print(
        f"[engine] {len(text)} chars · voice={voice} · style={direction.style} "
        f"· cfg={direction.cfg_value} · master={direction.mastering}"
        + (f" · film={film}" + (" (held)" if hold.settled else " (first scene)") if hold else ""),
        flush=True,
    )

    # Wall-clock cost of this read. Measured around synthesis *and* mastering,
    # because that is the whole wait the person sits through after pressing
    # Generate — splitting it would report a number smaller than their
    # experience. The device is reported alongside it: 50 s means something
    # very different on the GPU than on the CPU, and without it the figure
    # invites the wrong conclusion about the machine.
    started = time.perf_counter()
    # One read at a time at the model. Waiting out a long read here would mean
    # a request that hangs for half an hour, so this gives up quickly and says
    # what is in the way instead.
    if not _speak_lock.acquire(timeout=_SPEAK_WAIT):
        with _reads_lock:
            busy = next(
                (r for r in _reads.values() if r.phase not in {"done", "error", "stopped"}), None
            )
        raise HTTPException(
            status_code=503,
            detail=(
                f"The engine is in the middle of a long read ({busy.done} of {busy.total}). "
                "Stop it, or wait for it to finish."
                if busy
                else "The engine is busy with another read. Try again in a moment."
            ),
        )
    try:
        audio, sample_rate = generate_long(
            _model,
            text,
            reference_wav=reference,
            prompt_text=prompt_text,
            control=direction.instruction,
            cfg_value=direction.cfg_value,
            gap_seconds=direction.gap_seconds,
            speak_rate=direction.speak_rate,
            hold=hold,
            tally=tally,
        )
        audio, report = master(audio, sample_rate, direction.mastering)
    except Exception as exc:  # noqa: BLE001
        print("[engine] synthesis failed:\n" + traceback.format_exc(), flush=True)
        raise HTTPException(status_code=500, detail=f"Synthesis failed: {exc}")
    finally:
        _speak_lock.release()

    render_seconds = time.perf_counter() - started
    spoken_seconds = len(audio) / float(sample_rate)
    print(
        f"[engine] rendered {spoken_seconds:.1f}s of speech in "
        f"{render_seconds:.1f}s on {_device or 'unknown'} "
        # Spelled out rather than given as "Nx realtime": that phrase is read
        # both ways round, and here the engine is always the slow side of it.
        f"({render_seconds / spoken_seconds:.1f}x the length of the audio)",
        flush=True,
    )

    saved = _save_clip(audio, sample_rate, direction, report, render_seconds)
    saved["check"] = _check(tally, hold or Hold(), report)
    if film:
        saved["film"] = film
    if not saved["check"]["ok"]:
        print(f"[engine] this clip: {saved['check']['note']}", flush=True)
    if film:
        # After the clip, not before: what is worth remembering is what this
        # scene settled, and until it is spoken there is nothing to settle.
        _save_films()
    return JSONResponse(saved)


def _voice_reference(voice: str) -> tuple[str, str | None]:
    """The clip this voice is cloned from, and its transcript if we have one.

    The transcript matters: given one, the model clones by continuation, which
    holds the voice markedly steadier from chunk to chunk — which is the whole
    problem on a long read. For a built-in voice we know it exactly, because it
    is what the voice was designed from. `generate_long` drops it by itself
    when a style instruction is in play, since the two don't mix.
    """
    if voice in BUILTIN_VOICES:
        return designed_voice(_model, voice, VOICES_DIR, _design_lock), SEED_TEXT
    path = _voice_paths.get(voice)
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail="Unknown voice — upload the sample again.")
    return str(path), _voice_prompts.get(voice)


def _direction_for(style: str, energy: int | None, pace: str, mastering: str):
    """How it should be read, and how it should be mastered afterwards."""
    if style and style != "none":
        return build_direction(style, energy, pace, mastering or None)
    return plain_direction(mastering or CLEANUP_DEFAULT, pace)


def _save_clip(audio, sample_rate: int, direction, report: dict, render_seconds: float) -> dict:
    """Write a finished read to disk and describe it the way the app expects."""
    audio_id = uuid.uuid4().hex
    out_path = OUT_DIR / f"{audio_id}.wav"
    sf.write(out_path, audio, sample_rate, format="WAV", subtype="PCM_16")
    _prune_results()
    return {
        "id": audio_id,
        "url": f"/audio/{audio_id}.wav",
        "path": str(out_path),
        "sample_rate": int(sample_rate),
        "duration": round(len(audio) / float(sample_rate), 2),
        "render_seconds": round(render_seconds, 1),
        "device": _device,
        "style": direction.style,
        "instruction": direction.instruction,
        "mastering": direction.mastering,
        "lufs": _finite(report.get("lufs_out")),
        "peak_db": _finite(report.get("peak_out_db")),
        "gain_db": report.get("gain_db", 0.0),
    }


# ──────────────────────────── a long read ───────────────────────────────────
#
# Ten minutes of speech is around a hundred and thirty generations and, on this
# machine, half an hour of work. That does not fit in a request: the app would
# be holding a dead socket long before it finished, with nothing to show and no
# way to call it off. So a long read is a job — it reports where it has got to,
# it can be stopped, and its result is picked up afterwards.

#: The longest read this engine will take on in one piece. Ten minutes is what
#: was asked for; the ceiling sits above it so a script that estimates at 9:50
#: and comes out at 10:20 is not refused after half an hour of work.
LONG_LIMIT_SECONDS = 12 * 60
#: Characters a second, the median of 42 real reads in this machine's own log
#: (the spread is 13.5 to 18). Used only to size a script before it is read.
CHARS_PER_SECOND = 15.7
#: Wall-clock cost as a multiple of the audio produced, median of those same
#: reads. Deliberately crude: fitting a per-call overhead and a slope
#: separately over that data gives an R-squared of 0.02, the scatter being
#: warm-up and whatever else the machine is doing, so a single multiplier is as
#: much as the measurements support. The job replaces it with a figure measured
#: from its own chunks as soon as it has a few behind it, and that is the one
#: worth showing.
RENDER_COST = 4.4
#: Silence either side of each chunk after it is tightened, which is part of
#: every pause. Only used for the estimate; `rhythm.py` owns the real figures.
JOIN_MARGIN = 0.065

#: Only one read at a time may be at the model. Nothing enforced this before,
#: because a request was the only way in and each one was seconds long; a job
#: that holds the model for half an hour needs saying out loud.
_speak_lock = threading.Lock()
#: How long a short read waits for the model before giving up and saying why.
#: Long enough to cover the tail of another short read, far too short to sit
#: out a long one — being told the engine is busy beats a request that hangs.
_SPEAK_WAIT = 3.0


#: Speech in one job, across all its scenes. A screenplay is read scene by
#: scene, so no single file comes near `LONG_LIMIT_SECONDS` and the job itself
#: can be far longer — a half-hour film is a couple of hours of work, which is
#: a reasonable thing to set going and a bad thing to do by accident.
SCRIPT_LIMIT_SECONDS = 60 * 60


@dataclass
class Part:
    """One scene of a script: what it is called, and the words to be read.

    The title is never spoken. It is a direction to whoever is making the film
    — "ឈុតទី១៖ ផ្ទះស្លឹក ខេត្តតាកែវ យប់ភ្លៀង" — and read aloud it ruins every
    scene it heads. It is carried so the clip can be labelled with it.
    """

    title: str
    text: str
    chunks: int = 0


@dataclass
class LongRead:
    """One long read, as the app sees it while it happens."""

    id: str
    chunks: int
    speech_seconds: float
    #: The scenes being read. One unnamed part for a plain passage.
    parts: list[Part] = field(default_factory=list)
    #: Which scene it is on, and how far through the whole script it is.
    part: int = 0
    phase: str = "starting"      # starting speaking redo voice pace mastering done stopped error
    done: int = 0
    total: int = 0
    saying: str = ""
    stopping: bool = False
    #: One clip per scene, appended as each is finished, so a long script hands
    #: back what it has done rather than nothing until the end.
    results: list[dict] = field(default_factory=list)
    error: str = ""
    started: float = field(default_factory=time.time)
    finished: float = 0.0
    #: The voice, level and pace this read settled on. Kept after the job ends
    #: so one scene can be read again later and still match the other fourteen
    #: — without it, a re-read is held to its own median and stands out, which
    #: is the whole fault the hold exists to prevent.
    hold: Hold = field(default_factory=Hold)


_reads: dict[str, LongRead] = {}
_reads_lock = threading.Lock()

#: Films named by `/tts` callers, and what each is held to. A hold is a pitch,
#: a loudness and a pace — some hundreds of bytes — so keeping the last few
#: dozen costs nothing, and the alternative is a video whose scenes stop
#: matching the moment it is left and come back to.
_films: dict[str, Hold] = {}
_films_lock = threading.Lock()
#: How many films are remembered. Past this the least recently spoken-to is
#: forgotten, which only means its next scene settles the film again.
MAX_FILMS = 64


#: Where the register is kept between runs. A short video's takes live on
#: disk for days — a scene reworded on Tuesday is spoken beside fourteen
#: spoken on Monday — so a film that only existed in memory came apart at the
#: first restart: the kept scenes held to Monday's voice, the new one to its
#: own. The engine is restarted often, not least to pick up a change like this
#: one, so this is not an edge case.
FILMS_FILE = DATA_DIR / "films.json"
_films_loaded = False


def _film_as_json(name: str, hold: Hold) -> dict:
    voice = hold.voice
    return {
        "name": name,
        "f0_hz": _finite(voice.f0_hz, 4) if voice else None,
        "mfcc": [round(float(x), 5) for x in voice.mfcc] if voice is not None else [],
        "voiced_ratio": _finite(voice.voiced_ratio, 4) if voice else None,
        "lufs": _finite(hold.lufs, 3),
        "rate": _finite(hold.rate, 5),
        "touched": round(time.time(), 1),
    }


def _film_from_json(entry: dict) -> Hold:
    # Locally, as numpy is imported elsewhere in this file: the register is
    # read once, and nothing here is on the hot path.
    import numpy as np

    hold = Hold()
    mfcc = entry.get("mfcc") or []
    f0 = entry.get("f0_hz")
    if isinstance(f0, (int, float)) and mfcc:
        hold.voice = VoicePrint(
            f0_hz=float(f0),
            mfcc=np.asarray(mfcc, dtype="float32"),
            voiced_ratio=float(entry.get("voiced_ratio") or 0.0),
        )
    for field_name, key in (("lufs", "lufs"), ("rate", "rate")):
        value = entry.get(key)
        if isinstance(value, (int, float)):
            setattr(hold, field_name, float(value))
    return hold


def _load_films() -> None:
    """Read the register once, tolerating anything found in the file.

    A film is a convenience, never a requirement: a register that cannot be
    read means the next scene settles its film again, which is the same
    position as before there was one. Nothing here is allowed to stop a read.
    """
    global _films_loaded
    _films_loaded = True
    try:
        entries = json.loads(FILMS_FILE.read_text("utf-8"))
    except FileNotFoundError:
        return
    except (OSError, ValueError) as exc:
        print(f"[engine] ignoring {FILMS_FILE}: {exc}", flush=True)
        return
    if not isinstance(entries, list):
        return
    kept = 0
    for entry in sorted(
        (e for e in entries if isinstance(e, dict)),
        key=lambda e: e.get("touched") or 0,
    ):
        name = entry.get("name")
        if not isinstance(name, str) or not name:
            continue
        try:
            _films[name] = _film_from_json(entry)
            kept += 1
        except (TypeError, ValueError):
            continue
    while len(_films) > MAX_FILMS:
        _films.pop(next(iter(_films)))
    if kept:
        print(f"[engine] {kept} films remembered from last time", flush=True)


def _save_films() -> None:
    """Write the register, atomically, and never at the cost of the read."""
    try:
        with _films_lock:
            entries = [_film_as_json(name, hold) for name, hold in _films.items()]
        temp = FILMS_FILE.with_suffix(".json.part")
        temp.write_text(json.dumps(entries, ensure_ascii=False, indent=1), "utf-8")
        os.replace(temp, FILMS_FILE)
    except (OSError, ValueError, TypeError) as exc:
        print(f"[engine] could not save {FILMS_FILE}: {exc}", flush=True)


def _film_hold(name: str) -> Hold:
    """The voice, level and pace this film is held to.

    A screenplay is read by one job that sees every scene, so one `Hold`
    passed down the call was enough. A short video is not: its scenes arrive
    one request at a time — spoken, re-spoken, one of them changed an hour
    later — and nothing in this engine saw them as one piece of work. So each
    was held to its own median, which for a one-sentence scene is no median at
    all, and the scenes of a video were a dozen unrelated reads that happened
    to use the same voice file. Naming the film is what makes them one
    performance: the first scene settles it, the rest are measured against it.

    A film may also be named with a long read's id, in which case it *is* that
    read — the same hold object — so a short clip can be made to match a
    screenplay already recorded.
    """
    with _reads_lock:
        read = _reads.get(name)
    if read is not None:
        return read.hold
    with _films_lock:
        if not _films_loaded:
            _load_films()
        hold = _films.pop(name, None)
        if hold is None:
            hold = Hold()
        _films[name] = hold          # reinserted last, so it is the newest
        while len(_films) > MAX_FILMS:
            _films.pop(next(iter(_films)))
        return hold


def _plan_read(text: str, gap_seconds: float) -> tuple[list[tuple[str, str]], float]:
    """How this script divides up, and how long it will take to say.

    The length is estimated from the chunks rather than the raw text because
    the pauses are a real part of it — on a ten-minute read the gaps between
    sentences and paragraphs come to the best part of a minute, and a ceiling
    that ignored them would let a script through and then overshoot it.
    """
    marked = split_marked(text)
    spoken = sum(len(chunk) for chunk, _ in marked) / CHARS_PER_SECOND
    pauses = sum(
        gap_for(join, gap_seconds) + JOIN_MARGIN for _, join in marked[:-1]
    ) if marked else 0.0
    return marked, spoken + pauses


def _speak_long(read: LongRead, reference: str, prompt_text, direction) -> None:
    """The job. Runs on its own thread; everything it touches is its own.

    Scenes are read one at a time and saved as they finish, rather than all
    rendered and then all joined. A fifteen-scene screenplay is a couple of
    hours of work: handing back nothing until the end would mean one failure
    at scene fourteen costs all of it, and there would be nothing to listen to
    in the meantime. Holding them to one standard is what the `Hold` is for —
    it does not need them to be in memory together.
    """
    # One voice, one level, one pace for every scene in the script — and for
    # any scene read again afterwards, which is why it lives on the read.
    hold = read.hold
    began = time.perf_counter()
    try:
        with _speak_lock:
            behind = 0           # chunks finished in the scenes already read
            for index, part in enumerate(read.parts):
                with _reads_lock:
                    read.part, read.done = index, behind
                if read.stopping:
                    raise Cancelled(f"stopped after {index} of {len(read.parts)} scenes")

                def progress(done, total, chunk, phase, _behind=behind):
                    with _reads_lock:
                        read.phase, read.saying = phase, chunk[:140]
                        # Counted over the whole script, not this scene, so the
                        # figure the app shows keeps climbing between scenes.
                        if phase == "speaking":
                            read.done, read.total = _behind + done, read.chunks

                scene = time.perf_counter()
                tally = Tally()
                audio, sample_rate = generate_long(
                    _model,
                    part.text,
                    reference_wav=reference,
                    prompt_text=prompt_text,
                    control=direction.instruction,
                    cfg_value=direction.cfg_value,
                    gap_seconds=direction.gap_seconds,
                    speak_rate=direction.speak_rate,
                    hold=hold,
                    tally=tally,
                    progress=progress,
                    should_stop=lambda: read.stopping,
                )
                with _reads_lock:
                    read.phase = "mastering"
                try:
                    audio, report = master(audio, sample_rate, direction.mastering)
                except MemoryError:
                    # Mastering a ten-minute read peaks around three gigabytes
                    # on top of the model's nine. If the machine cannot find
                    # them, the read is still a read: hand back what was said
                    # rather than throw away half an hour over the polish.
                    print("[engine] not enough memory to master this read — saving it unmastered",
                          flush=True)
                    report = {}

                spoken = len(audio) / float(sample_rate)
                cost = time.perf_counter() - scene
                print(
                    f"[engine] {part.title or 'read'}: {spoken / 60:.1f} min of speech in "
                    f"{cost / 60:.1f} min on {_device or 'unknown'} "
                    f"({cost / max(spoken, 1e-9):.1f}x the length of the audio)",
                    flush=True,
                )
                saved = _save_clip(audio, sample_rate, direction, report, cost)
                saved["title"] = part.title
                saved["check"] = _check(tally, hold, report)
                if not tally.clean:
                    print(
                        f"[engine]   needs another look: {saved['check']['note']}",
                        flush=True,
                    )
                with _reads_lock:
                    read.results.append(saved)
                behind += part.chunks
    except Cancelled as stopped:
        # Whatever was finished is kept: the scenes already saved are real
        # takes, and throwing them away because the rest was called off would
        # be the opposite of what stopping is for.
        with _reads_lock:
            read.phase, read.error, read.finished = "stopped", str(stopped), time.time()
        print(f"[engine] long read stopped: {stopped}", flush=True)
        return
    except Exception as exc:  # noqa: BLE001
        print("[engine] long read failed:\n" + traceback.format_exc(), flush=True)
        with _reads_lock:
            read.phase, read.error, read.finished = "error", str(exc), time.time()
        return

    whole = time.perf_counter() - began
    print(
        f"[engine] long read done: {len(read.results)} "
        f"{'scene' if len(read.results) == 1 else 'scenes'} in {whole / 60:.1f} min",
        flush=True,
    )
    with _reads_lock:
        read.phase, read.finished = "done", time.time()


def _check(tally: Tally, hold: Hold, report: dict) -> dict:
    """What this scene came out as, next to what the film is held to.

    A `hold` with nothing settled in it means no film was named: the clip is
    then only checked against itself, which still catches a sentence the model
    got wrong but cannot say anything about matching anything else.

    Delivered loudness is taken from the mastering report rather than from the
    tally: mastering is the last thing to touch the level and it brings every
    scene to the same figure, so that is the number that has to match, and
    measuring before it would describe something nobody will hear.
    """
    lufs = _finite(report.get("lufs_out"))
    if lufs is None:
        lufs = _finite(tally.lufs)
    target = _finite(report.get("target_lufs"))
    off = (
        abs(tally.rate / hold.rate - 1.0)
        if math.isfinite(tally.rate) and hold.rate and math.isfinite(hold.rate)
        else 0.0
    )

    # Worst first: a sentence the model never said is a different order of
    # problem from one a few percent off the pace, and burying it behind the
    # small print is how a scene with a missing line goes out.
    troubles = []
    if tally.misread:
        many = tally.misread > 1
        troubles.append(
            f"{tally.misread} sentence{'s' if many else ''} did not come out right — "
            f"{'they are' if many else 'it is'} probably missing words or said twice"
        )
    if tally.drifted:
        troubles.append(
            f"{tally.drifted} sentence{'s' if tally.drifted > 1 else ''} still off the voice"
        )
    if tally.pace_worst > 0.08:
        troubles.append(f"one sentence {tally.pace_worst * 100:.0f}% off the pace")
    if off > 0.05:
        troubles.append(f"the scene reads {off * 100:.0f}% off the film's pace")
    # Only a real miss is worth saying. Delivered loudness sits a little under
    # the target by design — the limiter takes the peaks off after the gain is
    # set — so the figure alone says nothing without the target beside it, and
    # printing it bare is what made a correct -14.8 against the punchy
    # preset's -14.0 read as a fault.
    if lufs is not None and target is not None and abs(lufs - target) > 1.5:
        troubles.append(f"delivered {lufs:.1f} LUFS against a {target:.1f} target")

    return {
        "ok": not troubles,
        "note": (
            "; ".join(troubles) if troubles
            else "level and pace in line with the film" if math.isfinite(hold.rate)
            # Nothing was named to hold this clip to, so there is no film to be
            # in line with — saying there is would be a reassurance about a
            # comparison that was never made.
            else "nothing in this clip came out wrong"
        ),
        "lufs": lufs,
        "target_lufs": target,
        "preset": report.get("preset"),
        "rate": _finite(tally.rate, 4),
        "film_rate": _finite(hold.rate, 4),
        "off_pace": round(off, 4),
        "chunks": tally.chunks,
        "rerolled": tally.rerolled,
        "drifted": tally.drifted,
        "redone": tally.redone,
        "misread": tally.misread,
        "paced": tally.paced,
        "clamped": tally.clamped,
        "pace_worst": round(tally.pace_worst, 4),
    }


#: The pause between one scene and the next in a joined read. Longer than the
#: paragraph break inside a scene, because that is what a scene change is: the
#: picture cuts, and the narration should not run straight on through it.
SCENE_PAUSE = 0.9


@app.post("/tts/join")
def join_clips(
    #: Clip ids, in the order they should be heard: ["a1b2…", "c3d4…"].
    clips: str = Form(...),
    pause: float = Form(SCENE_PAUSE),
) -> JSONResponse:
    """Put finished scenes together into one read.

    No model and no mastering: these clips have already been through both, and
    every one of them left mastering at the same delivery loudness, so putting
    them end to end cannot make them uneven. Mastering the result again would
    only measure the whole thing and move it, which is work done twice to no
    effect — and a second limiter pass on already-limited audio is how a read
    gets quietly squashed.

    Each clip is trimmed back to its own speech before the pause is inserted,
    the same way chunks are inside a read, so the gap between two scenes is the
    gap asked for and not the gap plus whatever each end happened to carry.
    """
    try:
        wanted = json.loads(clips)
        if not isinstance(wanted, list) or not wanted:
            raise ValueError("no clips given")
    except (ValueError, TypeError) as bad:
        raise HTTPException(status_code=400, detail=f"Could not read that list of clips: {bad}")

    import numpy as np
    from rhythm import tighten

    pause = float(max(0.0, min(5.0, pause)))
    pieces: list = []
    rate = 0
    for one in wanted:
        name = str(one)
        if not _ID_RE.fullmatch(name):
            raise HTTPException(status_code=400, detail=f"{name!r} is not a clip id.")
        path = OUT_DIR / f"{name}.wav"
        if not path.exists():
            raise HTTPException(
                status_code=404,
                detail="One of those scenes is no longer on disk — read it again.",
            )
        audio, this_rate = sf.read(path, dtype="float32", always_2d=False)
        if audio.ndim > 1:
            audio = audio[:, 0]
        if rate and this_rate != rate:
            raise HTTPException(
                status_code=400,
                detail="Those scenes were not all made at the same sample rate.",
            )
        rate = this_rate
        pieces.append(tighten(audio, rate))

    gap = np.zeros(int(rate * pause), dtype="float32")
    joined = pieces[0]
    for piece in pieces[1:]:
        joined = np.concatenate([joined, gap, piece]) if gap.size else np.concatenate([joined, piece])

    audio_id = uuid.uuid4().hex
    out_path = OUT_DIR / f"{audio_id}.wav"
    sf.write(out_path, joined, rate, format="WAV", subtype="PCM_16")
    _prune_results()
    seconds = len(joined) / float(rate)
    print(
        f"[engine] joined {len(pieces)} scenes into {seconds / 60:.1f} min "
        f"with {pause:.2f}s between them",
        flush=True,
    )
    return JSONResponse(
        {
            "id": audio_id,
            "url": f"/audio/{audio_id}.wav",
            "path": str(out_path),
            "sample_rate": int(rate),
            "duration": round(seconds, 2),
            "render_seconds": 0.0,
            "device": _device,
            "style": "joined",
            "instruction": "",
            "mastering": "",
            "lufs": _finite(loudness_lufs(joined, rate)),
            "peak_db": _finite(true_peak_db(joined, rate)),
            "gain_db": 0.0,
            "scenes": len(pieces),
        }
    )


@app.post("/tts/long")
def start_long_read(
    text: str = Form(""),
    #: A script, as JSON: [{"title": "ឈុតទី១៖ …", "text": "…"}]. The titles are
    #: never spoken — see `Part`. Given instead of `text`, each scene is read
    #: separately and saved separately, but all of them are held to one voice,
    #: one level and one pace.
    parts: str = Form(""),
    #: The id of an earlier read whose voice, level and pace this one should be
    #: held to. This is what makes re-reading a single scene safe: on its own
    #: it would be levelled and paced against its own median and would not
    #: match the scenes either side of it.
    hold_from: str = Form(""),
    voice: str = Form("female"),
    style: str = Form(""),
    energy: int | None = Form(None),
    pace: str = Form(""),
    mastering: str = Form(""),
) -> JSONResponse:
    """Begin a long read and return at once with something to watch."""
    if _status != "ready" or _model is None:
        raise HTTPException(status_code=503, detail=f"Engine not ready ({_status}). {_error_detail}")

    asked: list[Part] = []
    if parts.strip():
        try:
            given = json.loads(parts)
            if not isinstance(given, list):
                raise ValueError("not a list")
        except (ValueError, TypeError) as bad:
            raise HTTPException(status_code=400, detail=f"Could not read the scenes: {bad}")
        for scene in given:
            if not isinstance(scene, dict):
                raise HTTPException(status_code=400, detail="Each scene needs a title and text.")
            words = speakable(str(scene.get("text", "")).strip())
            if words:
                asked.append(Part(title=str(scene.get("title", "")).strip(), text=words))
    else:
        words = speakable(text.strip())
        if words:
            asked.append(Part(title="", text=words))
    if not asked:
        raise HTTPException(status_code=400, detail="No text to speak.")

    with _reads_lock:
        busy = next(
            (r for r in _reads.values() if r.phase not in {"done", "error", "stopped"}), None
        )
    if busy:
        raise HTTPException(
            status_code=409,
            detail=f"A long read is already going ({busy.done} of {busy.total}). "
                   "Stop it first, or wait for it to finish.",
        )

    reference, prompt_text = _voice_reference(voice)
    direction = _direction_for(style, energy, pace, mastering)

    whole = 0.0
    for scene in asked:
        marked, seconds = _plan_read(scene.text, direction.gap_seconds)
        scene.chunks = len(marked)
        whole += seconds
        if seconds > LONG_LIMIT_SECONDS:
            held = LONG_LIMIT_SECONDS // 60
            raise HTTPException(
                status_code=413,
                detail=(
                    f"{scene.title} is about {seconds / 60:.0f} minutes of speech on its own, "
                    f"and one read holds {held}. Split that scene in two."
                    if scene.title
                    else f"That is about {seconds / 60:.0f} minutes of speech, and one read "
                         f"holds {held}. Split it, or head it with scenes and it will be "
                         f"read one scene at a time."
                ),
            )
    if whole > SCRIPT_LIMIT_SECONDS:
        raise HTTPException(
            status_code=413,
            detail=f"That is about {whole / 60:.0f} minutes of speech in one go, past the "
                   f"{SCRIPT_LIMIT_SECONDS // 60} minutes this takes at a time. Read it in halves.",
        )

    carried = Hold()
    if hold_from.strip():
        with _reads_lock:
            earlier = _reads.get(hold_from.strip())
        if not earlier:
            raise HTTPException(
                status_code=404,
                detail="That read is no longer here to match, so this one would not match it. "
                       "Read the scenes you want to match together instead.",
            )
        # A copy: this read must not move the standard the others were held to.
        carried = Hold(
            voice=earlier.hold.voice, lufs=earlier.hold.lufs, rate=earlier.hold.rate
        )
        settled = (
            f"{carried.rate * 1000:.0f} ms a syllable"
            if math.isfinite(carried.rate)
            else "it had settled on nothing yet"
        )
        print(f"[engine] holding this read to {hold_from[:8]} ({settled})", flush=True)

    read = LongRead(
        id=uuid.uuid4().hex,
        chunks=sum(scene.chunks for scene in asked),
        speech_seconds=whole,
        parts=asked,
        total=sum(scene.chunks for scene in asked),
        hold=carried,
    )
    with _reads_lock:
        # Keep the last dozen rather than a handful: each is a few hundred
        # bytes, and one of them is the hold that a scene read again an hour
        # later has to be matched to.
        for old in sorted(_reads.values(), key=lambda r: r.started)[:-12]:
            _reads.pop(old.id, None)
        _reads[read.id] = read

    print(
        f"[engine] long read {read.id[:8]}: {len(asked)} "
        f"{'scene' if len(asked) == 1 else 'scenes'}, {read.chunks} chunks, "
        f"about {whole / 60:.1f} min of speech · voice={voice} · style={direction.style}",
        flush=True,
    )
    threading.Thread(
        target=_speak_long, args=(read, reference, prompt_text, direction), daemon=True
    ).start()

    return JSONResponse(
        {
            "id": read.id,
            "chunks": read.chunks,
            "parts": len(asked),
            "speech_seconds": round(whole, 1),
            "render_seconds": round(whole * RENDER_COST, 0),
            "limit_seconds": LONG_LIMIT_SECONDS,
        }
    )


@app.get("/tts/long/{read_id}")
def long_read_progress(read_id: str) -> JSONResponse:
    """Where a long read has got to, and its clip once there is one."""
    with _reads_lock:
        read = _reads.get(read_id)
        if not read:
            raise HTTPException(status_code=404, detail="No such read.")
        state = {
            "id": read.id,
            "phase": read.phase,
            "done": read.done,
            "total": read.total or read.chunks,
            "saying": read.saying,
            "chunks": read.chunks,
            "part": read.part,
            "parts": len(read.parts),
            "part_title": read.parts[read.part].title if read.parts else "",
            "speech_seconds": round(read.speech_seconds, 1),
            "elapsed_seconds": round((read.finished or time.time()) - read.started, 1),
            "error": read.error,
            # Every scene finished so far, so the app can play them before the
            # rest is done — and keep them if the read is stopped.
            "results": list(read.results),
            "result": read.results[0] if len(read.results) == 1 else None,
        }

    # An estimate measured from this read's own chunks, which is worth far more
    # than the one made before it started — it has this machine, this voice and
    # this script in it. Only during the speaking pass: the passes after it are
    # a different and much cheaper kind of work, and timing them as if they
    # were chunks would make the figure jump about at the very end.
    if read.phase == "speaking" and read.done >= 2 and read.total:
        each = state["elapsed_seconds"] / read.done
        state["eta_seconds"] = round(each * (read.total - read.done), 0)
    return JSONResponse(state)


@app.post("/tts/long/{read_id}/stop")
def stop_long_read(read_id: str) -> JSONResponse:
    """Ask a long read to stop. It stops after the chunk it is on."""
    with _reads_lock:
        read = _reads.get(read_id)
        if not read:
            raise HTTPException(status_code=404, detail="No such read.")
        read.stopping = True
    return JSONResponse({"id": read_id, "stopping": True})


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")
