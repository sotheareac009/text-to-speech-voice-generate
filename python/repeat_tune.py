"""
The melody of a ៗ.

A person saying យឺតៗ does not say the word twice the same way. Measured on a
recording of one: the first copy falls, the second comes in about 4.5 semitones
above it and 2 dB stronger, and the two take the same time. The model reads both
flat — across ten takes the second copy sat anywhere, most often level with the
first — so it sounds like a word read out twice.

This finds the two copies in the sound and gives them that shape. The pitch is
moved by PSOLA: whole pitch periods are laid closer together or further apart,
so the voice keeps its colour and the words keep their length. When the copies
cannot be found with confidence the audio is returned as it came.
"""

from __future__ import annotations

import traceback

import librosa
import numpy as np

from khmer_repeat import clusters
from mastering import _env_db
from rhythm import ENVELOPE_MS, SPEECH_FLOOR_DB, _spoken, pauses, speech_span

#: How far above the first copy the second sits, and how much stronger.
RISE = 4.5
STRONGER_DB = 2.0
#: The lift when the pitch of one copy cannot be read, as in a breathy ច្បាស់ៗ.
UNSURE_RISE = 3.0
#: Of the lift still needed, how much is the first copy falling.
FALL_SHARE = 0.4
#: Two stretches of sound further apart than this are not taken for the same
#: word. See `_find`.
SAME = 0.16
_STEP = 0.01  # seconds a frame


def _shapes(x: np.ndarray, sr: int) -> np.ndarray:
    shapes = librosa.feature.mfcc(
        y=x, sr=sr, n_mfcc=13, n_fft=1024 * max(1, sr // 24000),
        hop_length=int(_STEP * sr), n_mels=40,
    )[1:]
    # Silence has no shape at all, and the angle to nothing is not a number: on
    # some computers it comes out as exactly nought, and the read was lost to it.
    # A trace of something in every frame makes silence like silence and unlike
    # speech, and is far too small to change how speech compares.
    return np.vstack([shapes, np.full((1, shapes.shape[1]), 1e-3, dtype=shapes.dtype)])


def _word(before: str, after: str) -> str:
    """The repeated word: the longest thing both sides of the link share."""
    left, right = clusters(before), clusters(after)
    for size in range(min(len(left), len(right)), 0, -1):
        if left[-size:] == right[:size]:
            return "".join(right[:size])
    return ""


def _find(
    x: np.ndarray, sr: int, chunk: str, at: int, link: str
) -> tuple[float, float, float] | None:
    """Start of the first copy, start of the second, end of it. In seconds."""
    word = _word(chunk[:at].replace(link, " "), chunk[at + 1 :].replace(link, " "))
    span, total = speech_span(x, sr), _spoken(chunk)
    if not word or span is None or not total:
        return None
    env = _env_db(x.astype("float64"), sr, window_ms=ENVELOPE_MS)
    loud = env > env.max() + SPEECH_FLOOR_DB
    said = np.cumsum(loud) / sr
    # Speech is not evenly paced, but the silences already placed in the text
    # are fixed points, and between two of them it is even enough.
    marks = [(0.0, 0.0), (float(total), float(said[-1]))]
    exact = None
    here = _spoken(chunk[:at])
    for pause in pauses(x, chunk, sr, link):
        marks.append((float(pause.place), float(said[pause.stop])))
        if pause.linked and pause.place == here:
            exact = (pause.stop / sr, pause.start / sr)
    marks = sorted(dict(marks).items())
    texts, sounds = [m[0] for m in marks], [m[1] for m in marks]
    beats = max(1, _spoken(word))
    began, turn, ended = np.interp([here - beats, here, here + beats], texts, sounds)
    due = float(np.searchsorted(said, turn)) / sr
    size = float(ended - began) / 2
    beat = size / beats
    if size <= 0:
        return None
    if exact is not None:
        # The gap between the copies is there to be seen. Each runs from it to
        # the nearest silence, or for as long as the word should take.
        stop, start = exact
        quiet = ~loud
        before = np.flatnonzero(quiet[: int((stop - 0.6 * size) * sr)]) if stop > 0.6 * size else []
        after = np.flatnonzero(quiet[int((start + 0.6 * size) * sr) :])
        began = max(stop - 1.2 * size, before[-1] / sr if len(before) else span[0] / sr)
        ended = min(
            start + 1.2 * size,
            start + 0.6 * size + after[0] / sr if len(after) else span[1] / sr,
        )
        return began, start, ended

    shapes = _shapes(x, sr)
    first, last = span[0] / sr / _STEP, span[1] / sr / _STEP
    reach = beat + 0.05
    sizes = sorted({int(round(size * k / _STEP)) for k in (0.7, 0.85, 1.0, 1.2, 1.45, 1.7)})
    best: tuple[float, float, float, float] | None = None
    for c in range(int((due - reach) / _STEP), int((due + reach) / _STEP) + 1, 2):
        for one in sizes:
            for two in sizes:
                if min(one, two) < 8 or c - one < first - 3 or c + two > last + 3:
                    continue
                a, b = shapes[:, max(0, c - one) : c], shapes[:, c : c + two]
                if min(a.shape[1], b.shape[1]) < 8:
                    continue
                costs, path = librosa.sequence.dtw(a, b, metric="cosine")
                score = float(costs[-1, -1]) / len(path)
                # Of equal matches, the one nearest its place and its size.
                biased = (
                    score
                    + 0.08 * abs(c * _STEP - due) / beat
                    + 0.02 * abs(one + two - 2 * size / _STEP) / (size / _STEP)
                )
                if score <= SAME and (best is None or biased < best[0]):
                    best = (biased, max(0, c - one) * _STEP, c * _STEP, (c + two) * _STEP)
    return best[1:] if best else None


def _pitch(x: np.ndarray, sr: int) -> np.ndarray:
    """Hz every `_STEP`, nan where there is no voice."""
    low = librosa.resample(x, orig_sr=sr, target_sr=16000)
    return librosa.pyin(
        low, fmin=65, fmax=500, sr=16000, frame_length=2048, hop_length=int(_STEP * 16000)
    )[0]


def _bend(x: np.ndarray, sr: int, f0: np.ndarray, lift: np.ndarray) -> np.ndarray:
    """Move the pitch by `lift` semitones, frame by frame. Same length out."""
    out = x.copy()
    voiced = np.isfinite(f0) & (np.abs(lift[: f0.size]) > 0.05)
    edges = np.flatnonzero(np.diff(np.concatenate([[0], voiced.astype("int8"), [0]])))
    for a, b in zip(edges[0::2], edges[1::2]):
        if b - a < 4:
            continue
        lo, hi = int(a * _STEP * sr), min(x.size, int(b * _STEP * sr))
        frames = np.arange(a, b)

        def period(at: float) -> float:
            return sr / float(np.interp(at / sr / _STEP, frames, f0[a:b]))

        # One mark a period, on the same peak of the wave each time.
        head = x[lo : lo + int(1.2 * period(lo))]
        if head.size < 8:
            continue
        sign = 1.0 if x[lo:hi].max() >= -x[lo:hi].min() else -1.0
        marks = [lo + int(np.argmax(sign * head))]
        while True:
            step = period(marks[-1])
            left, right = int(marks[-1] + 0.8 * step), int(marks[-1] + 1.2 * step)
            if right >= hi:
                break
            marks.append(left + int(np.argmax(sign * x[left:right])))
        if len(marks) < 4:
            continue
        at_marks = np.array(marks)

        laid, weight = np.zeros(x.size), np.zeros(x.size)
        spot = float(marks[0])
        while spot <= marks[-1]:
            near = int(at_marks[np.argmin(np.abs(at_marks - spot))])
            size = int(period(near))
            here = int(spot)
            back, ahead = min(size, near, here), min(size, x.size - near, x.size - here)
            window = np.hanning(2 * size + 1)[size - back : size + ahead]
            laid[here - back : here + ahead] += x[near - back : near + ahead] * window
            weight[here - back : here + ahead] += window
            up = float(np.interp(spot / sr / _STEP, np.arange(lift.size), lift))
            spot += period(spot) / 2.0 ** (up / 12.0)

        # In over the first period and out over the last, so no seam is heard.
        blend = np.zeros(x.size)
        blend[marks[0] : marks[-1]] = 1.0
        edge = int(period(marks[0]))
        blend[marks[0] : marks[0] + edge] = np.linspace(0, 1, edge)[: x.size - marks[0]]
        blend[marks[-1] - edge : marks[-1]] = np.linspace(1, 0, edge)
        blend[weight < 0.2] = 0.0
        out = (out * (1 - blend) + blend * laid / np.maximum(weight, 0.2)).astype("float32")
    return out


def tune_repeats(audio: np.ndarray, chunk: str, sample_rate: int, link: str) -> np.ndarray:
    """Say every ៗ in this chunk with the second copy above the first.

    A finish, and never worth the read: whatever goes wrong in here, the words
    were spoken, so they are returned as they came.
    """
    x = np.asarray(audio, dtype="float32").reshape(-1)
    try:
        out = _tune(x, chunk, sample_rate, link)
    except Exception:  # noqa: BLE001
        print("[engine] a ៗ was left as it was spoken:\n" + traceback.format_exc(), flush=True)
        return x
    return out if out.size == x.size and np.isfinite(out).all() else x


def _tune(x: np.ndarray, chunk: str, sample_rate: int, link: str) -> np.ndarray:
    ats = [i for i, ch in enumerate(chunk) if ch == link]
    if not ats or x.size < 0.3 * sample_rate:
        return x
    pairs = [found for at in ats if (found := _find(x, sample_rate, chunk, at, link))]
    if not pairs:
        return x

    f0 = _pitch(x, sample_rate)
    times = np.arange(f0.size) * _STEP
    lift, louder = np.zeros(f0.size), np.zeros(f0.size)
    done = 0.0
    for start, second, end in sorted(pairs):
        if start < done - 0.05:
            continue  # two repeats cannot share a word
        done = end
        one = f0[(times >= start) & (times < second)]
        two = f0[(times >= second) & (times < end)]
        one, two = one[np.isfinite(one)], two[np.isfinite(two)]
        now = 12.0 * np.log2(np.median(two) / np.median(one)) if min(one.size, two.size) >= 5 else 99.0
        # Further than this is the tracker jumping an octave, not the voice.
        # Not knowing, take the usual flat reading and give it part of the lift.
        need = float(np.clip(RISE - now, 0.0, RISE)) if abs(now) <= 9 else UNSURE_RISE
        if need < 0.5:
            continue
        # The falls are gradual and the rise comes in with the word, so the
        # middle of each copy — what the ear takes as its pitch — gets it all.
        third = (end - second) / 4
        lift += np.interp(
            times,
            [start, start + (second - start) / 3, second - 0.01, second + 0.01, second + third,
             end - 0.03, end + 0.06],
            np.array([0, -FALL_SHARE, -FALL_SHARE, 0.3, 1 - FALL_SHARE, 1 - FALL_SHARE, 0]) * need,
        )
        level = [
            20 * np.log10(np.sqrt(np.mean(x[int(a * sample_rate) : int(b * sample_rate)] ** 2)) + 1e-9)
            for a, b in ((start, second), (second, end))
        ]
        more = float(np.clip(STRONGER_DB - (level[1] - level[0]), 0.0, STRONGER_DB))
        louder += np.interp(times, [second - 0.02, second + 0.03, end - 0.03, end + 0.06], [0, more, more, 0])

    if not lift.any():
        return x
    out = _bend(x, sample_rate, f0, lift)
    gain = np.interp(np.arange(x.size) / sample_rate, times, louder)
    return (out * 10.0 ** (gain / 20.0)).astype("float32")
