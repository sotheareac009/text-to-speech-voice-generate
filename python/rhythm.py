"""
Rhythm across a long read.

`longform.py` keeps a long script sounding like one *person*: the voice is
pinned by a reference clip, chunks that drift in pitch or timbre are generated
again, and their levels are pulled together. None of that touches the thing a
listener notices first over ten minutes, which is **time**.

Two separate faults break the rhythm of a long read, and they need different
fixes.

**The joins.** Every chunk is its own generation, and each arrives with
whatever leading and trailing silence the model felt like producing — measured
on real takes, anywhere from 30 ms to nearly half a second. The pause a
listener actually hears between two sentences is the first chunk's tail plus
the gap we insert plus the next chunk's head, so inserting a fixed gap does not
produce a fixed pause. Nine sentences in a row land on the beat and the tenth
sits in a hole. `tighten` cuts each piece back to its own speech, so afterwards
the pause between two sentences *is* the gap we chose, every time.

**The pace.** Each chunk is also independently free to be read fast or slow,
and across a hundred of them that wanders: one paragraph canters, the next
trudges. Nothing in the pipeline measured it. `even_the_rate` measures seconds
of speech per syllable for every chunk, takes the median as the read's true
pace, and pulls the outliers onto it — leaving small variation alone, because
flattening every sentence to an identical rate is its own kind of wrong.

Pulling a chunk onto the pace means changing its tempo without moving its
pitch, which is `stretch`: WSOLA, an overlap-add that looks for the next
waveform-similar place to cut before it cuts. A phase vocoder would be fewer
lines and librosa has one, but it smears speech into a metallic ring at
exactly the ±10% ratios this uses, and the point of the exercise is a read
that sounds untouched.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

import librosa
import numpy as np

from khmer_repeat import clusters
from mastering import _env_db

# ── what counts as speech ──────────────────────────────────────────────────
#: Envelope this far below a chunk's own peak is silence, breath or room.
#: Measured against real takes: speech sits within ~25 dB of the peak and the
#: model's dead air lands 50 dB or more below it, so the floor is well clear of
#: both. Too high a floor eats the decay of a final consonant; too low and the
#: model's own noise floor reads as speech and nothing gets trimmed.
SPEECH_FLOOR_DB = -38.0
#: Envelope window. Short enough to find the edge of a word, long enough not
#: to be fooled by a single quiet glottal pulse mid-vowel.
ENVELOPE_MS = 20.0

#: Silence left in front of a piece, and behind it, after tightening. Not zero:
#: a hard cut at the speech edge clips the attack of a plosive and the decay of
#: a final consonant, and both are audible. The tail is the longer of the two
#: because that is where the decay lives.
HEAD_MS = 20.0
TAIL_MS = 45.0
#: Ramp at each edge, so a cut never clicks.
EDGE_FADE_MS = 6.0

# ── what counts as off the pace ────────────────────────────────────────────
#: Inside this much of the median pace, a chunk is left alone. Real speech
#: varies sentence to sentence and some of that variation is the performance,
#: not the model wandering.
RATE_TOLERANCE = 0.06
#: The most a chunk's tempo is moved, whatever its measurement says. A chunk
#: needing more than this is not off the pace, it is a different kind of
#: wrong — a mangled generation, or a measurement thrown off by a word the
#: syllable count can't read — and stretching it that far would be acting on a
#: figure that has stopped meaning anything.
#:
#: It is set by where the stretch itself starts to cost something, which on a
#: real take is further out than expected: at 25% the pitch moves half a
#: semitone and the waveform gains no discontinuity the original did not have.
#: So the limit is the point past which the *measurement* is suspect, not the
#: point past which the processing is — which is why a chunk measured 25% slow
#: now gets corrected in full instead of being left 7% off.
RATE_LIMIT = 0.25
#: Below this a chunk's syllable count is too small for its rate to mean
#: anything, so it is not measured and never stretched.
#:
#: Seconds per syllable is not comparable across utterance lengths, and the
#: threshold has to be where it stops mattering. Measured on a real scene —
#: twenty chunks, one voice, one take — the figure is flat from twelve
#: syllables up and wild below it:
#:
#:     46 syl 0.1172   27 syl 0.1152   17 syl 0.1153   12 syl 0.1175
#:     36 syl 0.1153   23 syl 0.1152   16 syl 0.1163   11 syl 0.1091
#:     28 syl 0.1164   21 syl 0.1090   13 syl 0.1200   10 syl 0.1150
#:                                                     10 syl 0.1775
#:                                                      7 syl 0.1768
#:                                                      5 syl 0.3075
#:                                                      3 syl 0.2933
#:
#: Everything from twelve up sits inside ±3% of 0.116 with no correction at
#: all. Below it the same length gives 0.115 and 0.1775 — a 54% spread on two
#: ten-syllable lines in one read — because the costs that do not scale with
#: length (the onset, the sentence-final fall, the weight a short line is
#: given) are most of a short utterance and a rounding error in a long one. No
#: normalisation fixes that; it is performance, not drift.
#:
#: This was 4, and that is what put "one sentence 113% off the pace" in front
#: of a user: a five-syllable line, "ឈ្មោះគេ ឧត្តម។", read in 1.54s against a
#: median that the narration had set at 0.58s for five syllables. Nothing was
#: wrong with it, and it was sped up 25% for it.
MIN_SYLLABLES = 12

#: Syllables a second past which the audio cannot be saying the words. Khmer
#: narration runs about 8.6 and the fastest plausible delivery is nowhere near
#: this, so a chunk over it is not fast, it is *missing words* — the model
#: returned silence or stopped part-way.
#:
#: Measured on the same scene: a thirteen-syllable sentence came back as 0.25s
#: of audio (52 syl/s) and a twenty-seven-syllable one as 1.1s (24 syl/s).
#: Both were dropped on the floor. Neither was caught, because the only thing
#: measuring them was the pace pass, which reported them as sentences that
#: read "too fast" and time-stretched the silence.
#:
#: Set at twice the fastest read anyone would produce rather than at the edge
#: of the possible, because the two errors cost wildly different amounts: a
#: false alarm is one wasted generation and the original is kept anyway if the
#: new take is no better, while a miss ships a scene with a sentence missing.
FASTEST_SYLLABLES = 18.0

#: Residual a chunk would still be left with after the best stretch `limit`
#: allows. Past this, the stretch cannot bring it in anyway and the figure has
#: stopped describing pace — so the audio is left alone and the chunk is
#: reported as a bad generation instead of quietly processed as a slow one.
#:
#: It is the same 0.08 the read as a whole is judged by, which makes the two
#: agree: anything stretched lands inside the bar, and anything that cannot is
#: named rather than counted against the pace.
RATE_SUSPECT = 0.08

# Khmer base consonants, and the independent vowels that also carry a syllable.
_KHMER_CONSONANT = re.compile(r"[ក-អ]")
_KHMER_INDEPENDENT = re.compile(r"[ឣ-ឳ]")
_COENG = "្"
_LATIN_SYLLABLE = re.compile(r"[aeiouyAEIOUY]+")


def syllables(text: str) -> int:
    """Roughly how many syllables this text is — enough to compare two chunks.

    Not a linguistic analysis, and it does not need to be: it is a denominator,
    used only to put two chunks of the same read on the same scale. Raw
    character count will not do that, because a Khmer syllable can be one
    character or five — the base consonant plus a subscript, a vowel sign and a
    diacritic — so a line dense with marks measures as slow when it is not.

    In Khmer each base consonant opens a syllable unless it follows a coeng, in
    which case it is stacked under the previous one and opens nothing. In Latin
    text a run of vowels is a syllable, which under-counts the odd word and is
    consistent about it.
    """
    count = 0
    previous = ""
    for ch in text:
        if _KHMER_CONSONANT.match(ch):
            if previous != _COENG:
                count += 1
        elif _KHMER_INDEPENDENT.match(ch):
            count += 1
        previous = ch
    count += len(_LATIN_SYLLABLE.findall(text))
    return count


def speech_span(audio: np.ndarray, sample_rate: int) -> tuple[int, int] | None:
    """First and last sample of actual speech, or None if there is none."""
    x = np.asarray(audio, dtype="float64").reshape(-1)
    if x.size == 0 or not np.any(x):
        return None
    env = _env_db(x, sample_rate, window_ms=ENVELOPE_MS)
    loud = np.flatnonzero(env > env.max() + SPEECH_FLOOR_DB)
    if loud.size == 0:
        return None
    return int(loud[0]), int(loud[-1])


def speaking_seconds(audio: np.ndarray, sample_rate: int) -> float:
    """Seconds of speech in this piece, its silences not counted.

    Both the leading and trailing dead air and the pauses inside are excluded,
    because the question this answers is how fast the words were said, and a
    chunk that happened to arrive with 300 ms of silence on the front was not
    read more slowly for it.
    """
    x = np.asarray(audio, dtype="float64").reshape(-1)
    if x.size == 0 or not np.any(x):
        return 0.0
    env = _env_db(x, sample_rate, window_ms=ENVELOPE_MS)
    speaking = int(np.count_nonzero(env > env.max() + SPEECH_FLOOR_DB))
    return speaking / float(sample_rate)


def tighten(
    audio: np.ndarray,
    sample_rate: int,
    head_ms: float = HEAD_MS,
    tail_ms: float = TAIL_MS,
) -> np.ndarray:
    """Cut a piece back to its own speech, with a fixed margin either side.

    This is what makes a join repeatable. Afterwards every piece carries the
    same amount of silence at each end, so the pause a listener hears between
    two of them is the gap the caller chose and nothing else.
    """
    x = np.asarray(audio, dtype="float32").reshape(-1)
    span = speech_span(x, sample_rate)
    if span is None:
        return x
    first, last = span
    head = int(head_ms * sample_rate / 1000.0)
    tail = int(tail_ms * sample_rate / 1000.0)
    start = max(0, first - head)
    end = min(x.size, last + tail + 1)
    out = np.array(x[start:end], dtype="float32")

    fade = min(int(EDGE_FADE_MS * sample_rate / 1000.0), out.size // 2)
    if fade > 1:
        ramp = np.linspace(0.0, 1.0, fade, dtype="float32")
        out[:fade] *= ramp
        out[-fade:] *= ramp[::-1]
    return out


#: A silence between the two copies of a repeated word longer than this is a
#: stop, and is closed to `LINK_GAP`. Taken from a recording of a person saying
#: one: the copies ran on with about 0.1 s between them, most of that the next
#: consonant closing.
LINK_STOP = 0.14
LINK_GAP = 0.08
#: A silence this long beside a comma that has none of its own is only taken for
#: a repeat when the same word is on both sides of it: a line whose start is
#: rushed puts its comma where the repeat was due.
LINK_LONG = 0.4
#: And this long, always. The model also stops dead and adds a stray sound.
LINK_ENDLESS = 1.0
#: Shorter silences than `LINK_STOP` are never closed but still have to be
#: placed: a repeat said properly has one, and overlooking it hands the repeat's
#: place to the comma after it. Most of them are only a consonant closing, so
#: leaving one unplaced costs little.
LINK_NOTICE = 0.07
LINK_NOTICE_REACH = 0.8
#: What it costs to say a comma had no pause. It does happen, and less often
#: than not.
COMMA_MISSED = 0.5
#: How far, in syllables, a silence may sit from its place in the text before
#: it is taken for a pause of the model's own, at no mark at all.
LINK_REACH = 2.0
#: The same word either side of a silence scores under this in `_likeness`.
#: Measured: seven real holes scored 0.04–0.18, six of them under it; other
#: pauses 0.06–0.27. Good evidence and not proof, so it is worth part of a
#: syllable (`LINK_ALIKE_WORTH`) and cannot overrule the text by itself.
LINK_ALIKE = 0.11
LINK_ALIKE_WORTH = 0.75


def _spoken(text: str) -> int:
    """Syllables as written, finals not counted. `syllables` counts មួយ as two,
    which is fine for a rate and too coarse for finding a place."""
    return sum(any("ក" <= ch <= "ឳ" for ch in piece) for piece in clusters(text)) + len(
        _LATIN_SYLLABLE.findall(text)
    )


def _likeness(x: np.ndarray, stop: int, start: int, span: tuple[int, int], sample_rate: int) -> float:
    """How far apart the sounds either side of a silence are; 0 is identical."""
    best = float("inf")
    for seconds in (0.15, 0.20, 0.25):
        size = int(seconds * sample_rate)
        before = x[max(span[0], stop - size) : stop]
        after = x[start : min(span[1] + 1, start + size)]
        if min(before.size, after.size) < 0.08 * sample_rate:
            continue
        shapes = [
            librosa.feature.mfcc(
                y=side, sr=sample_rate, n_mfcc=13, n_fft=1024,
                hop_length=int(0.01 * sample_rate), n_mels=40,
            )[1:]
            for side in (before, after)
        ]
        costs, path = librosa.sequence.dtw(*shapes, metric="cosine")
        best = min(best, float(costs[-1, -1]) / len(path))
    return best


def _line_up(
    where: list[float],
    alike: list[bool],
    reach: list[float],
    places: list[tuple[int, bool]],
    commas: list[bool],
) -> list[tuple[int, int]]:
    """Which silence is at which place in the text, as (silence, place) pairs.

    Both come in the same order, so they are lined up as two sequences, each
    place used once: a silence that could be the repeat or the comma after it
    is settled by the one that follows.
    """
    n, m = len(where), len(places)
    # cost and matches for silences i.. against places j..
    best: list[list[tuple[float, list[tuple[int, int]]]]] = [
        [(0.0, [])] * (m + 1) for _ in range(n + 1)
    ]
    for j in range(m - 1, -1, -1):
        best[n][j] = (best[n][j + 1][0] + COMMA_MISSED * commas[j], [])
    for i in range(n - 1, -1, -1):
        for j in range(m, -1, -1):
            cost, matched = best[i + 1][j]
            options = [(cost + reach[i], matched)]
            if j < m:
                cost, matched = best[i][j + 1]
                options.append((cost + COMMA_MISSED * commas[j], matched))
                cost, matched = best[i + 1][j + 1]
                place, linked = places[j]
                away = abs(where[i] - place)
                # A tie leaves the pause alone.
                away += 0.01 - LINK_ALIKE_WORTH * alike[i] if linked else 0.0
                options.append((cost + away, [(i, j), *matched]))
            best[i][j] = min(options, key=lambda option: option[0])
    return best[0][0][1]


@dataclass
class Pause:
    """A silence in the audio, and the mark in the text it was matched to."""

    stop: int           # sample the speech stops at
    start: int          # and starts again
    place: int          # syllables of text before it
    linked: bool        # inside a repeat, rather than at a comma or a space
    alike: bool         # the same word on both sides


def pauses(audio: np.ndarray, chunk: str, sample_rate: int, link: str) -> list[Pause]:
    """The silences in this audio that can be placed in its text.

    A silence is placed by how much speech comes before it and by whether the
    same word is on both sides.
    """
    x = np.asarray(audio, dtype="float32").reshape(-1)
    span = speech_span(x, sample_rate)
    total = _spoken(chunk)
    if span is None or not total:
        return []
    env = _env_db(x.astype("float64"), sample_rate, window_ms=ENVELOPE_MS)
    loud = env > env.max() + SPEECH_FLOOR_DB
    said = np.cumsum(loud)
    # Inside the span these alternate: speech stops, speech starts.
    edges = np.flatnonzero(np.diff(loud[span[0] : span[1] + 1].astype("int8"))) + span[0] + 1
    holes = [
        (int(stop), int(start))
        for stop, start in zip(edges[0::2], edges[1::2])
        if start - stop > LINK_NOTICE * sample_rate
    ]
    if not holes:
        return []
    alike = [_likeness(x, stop, start, span, sample_rate) < LINK_ALIKE for stop, start in holes]

    places = [
        (_spoken(chunk[:i]), ch == link)
        for i, ch in enumerate(chunk)
        if ch == link or ch.isspace() or ch in "។៕,，;:៖.!?…—"
    ]
    stops = {_spoken(chunk[:i]) for i, ch in enumerate(chunk) if ch in "។៕,，;:៖.!?…—"}
    # A comma and the space after it are one pause, not two.
    places = [p for i, p in enumerate(places) if i == 0 or p != places[i - 1]]
    # The last full stop has the end of the audio, not a pause.
    commas = [place in stops and place < total for place, _ in places]
    matched = _line_up(
        [total * float(said[stop]) / float(said[-1]) for stop, _ in holes],
        alike,
        [
            LINK_REACH if start - stop > LINK_STOP * sample_rate else LINK_NOTICE_REACH
            for stop, start in holes
        ],
        places,
        commas,
    )
    used = {j for _, j in matched}
    found = []
    for i, j in matched:
        pause = Pause(*holes[i], *places[j], alike[i])
        seconds = (pause.start - pause.stop) / sample_rate
        rival = any(
            commas[k] and k not in used for k in (j - 1, j + 1) if 0 <= k < len(places)
        )
        doubtful = seconds >= LINK_ENDLESS or (rival and seconds >= LINK_LONG)
        if not (pause.linked and doubtful and not pause.alike):
            found.append(pause)
    return found


def close_links(
    audio: np.ndarray, chunk: str, sample_rate: int, link: str
) -> np.ndarray:
    """Close the holes the model leaves inside a repeated word.

    `link` marks the joins in `chunk`. The pauses at commas, full stops and
    spaces are meant, and are left as they are.
    """
    x = np.array(audio, dtype="float32").reshape(-1)
    if link not in chunk:
        return x
    keep = int(LINK_GAP * sample_rate)
    fade = int(EDGE_FADE_MS * sample_rate / 1000.0)
    ramp = np.linspace(1.0, 0.0, fade, dtype="float32")
    out: list[np.ndarray] = []
    at = 0
    for pause in pauses(x, chunk, sample_rate, link):
        seconds = (pause.start - pause.stop) / sample_rate
        if not pause.linked or seconds <= LINK_STOP:
            continue
        cut, resume = pause.stop + keep // 2, pause.start - (keep - keep // 2)
        # Cut in near-silence, and faded so that even room tone cannot click.
        x[cut - fade : cut] *= ramp
        x[resume : resume + fade] *= ramp[::-1]
        out.append(x[at:cut])
        at = resume
    return np.concatenate([*out, x[at:]])


def stretch(
    audio: np.ndarray,
    sample_rate: int,
    factor: float,
    window_ms: float = 30.0,
    search_ms: float = 8.0,
) -> np.ndarray:
    """Change tempo by `factor`, pitch untouched. Above 1 is faster.

    WSOLA. The output is built by overlap-adding windowed frames of the input
    at a fixed synthesis hop while reading them at a hop scaled by `factor`;
    the trick that keeps it from buzzing is that each frame is not read where
    arithmetic says, but at the waveform-similar position nearest to it, found
    by cross-correlation against what would have followed the previous frame
    naturally. So consecutive frames stay in phase with each other and a
    vowel's pitch pulses are never cut mid-period.

    That correction must not accumulate, and getting this wrong is silent: at
    the small ratios this is used at, the hop difference is under 3 ms while
    the search window has to be a whole pitch period, 8 ms or so, to be worth
    anything. So the unstretched position is *inside* the search window and is
    a perfect match for the frame it is matched against — the search picks it
    every time, each frame cancels its own stretch, and the output comes back
    the length it went in. Measured: asked to slow a 4.18 s take to 4.92 s, it
    returned 4.17 s. The nominal read position therefore marches at exactly
    the scaled hop and the match only decides where each frame is read from,
    which is what fixes the duration while keeping the phase continuity.
    """
    x = np.asarray(audio, dtype="float32").reshape(-1)
    if x.size == 0 or not np.isfinite(factor) or abs(factor - 1.0) < 1e-3:
        return x

    frame = int(sample_rate * window_ms / 1000.0)
    frame += frame % 2
    if x.size < frame * 2:
        return x
    hop_out = frame // 2
    hop_in = max(1, int(round(hop_out * factor)))
    search = int(sample_rate * search_ms / 1000.0)
    # Periodic Hann: at 50% overlap successive windows sum to exactly 1, so
    # the overlap-add needs no normalisation pass and cannot ripple.
    window = np.hanning(frame + 1)[:frame].astype("float32")

    out = np.zeros(int(x.size / factor) + frame * 2, dtype="float32")
    nominal = 0.0      # marches at hop_in, and is never corrected
    at_in = 0          # where this frame is actually read, match included
    at_out = 0
    written = 0
    while at_in + frame <= x.size and at_out + frame <= out.size:
        out[at_out : at_out + frame] += x[at_in : at_in + frame] * window
        written = at_out + frame
        at_out += hop_out
        # What should follow, if this frame simply carried on.
        wanted = x[at_in + hop_out : at_in + hop_out + frame]
        nominal += hop_in
        ideal = int(round(nominal))
        if wanted.size < frame or ideal + frame > x.size:
            at_in = ideal
            continue
        # Candidates around the nominal position; pick the best match.
        low = max(0, ideal - search)
        high = min(x.size - frame, ideal + search)
        if high <= low:
            at_in = ideal
            continue
        region = np.lib.stride_tricks.sliding_window_view(x[low : high + frame], frame)
        scores = region @ wanted
        # Normalised, so a loud candidate is not preferred over a similar one.
        energy = np.sqrt(np.einsum("ij,ij->i", region, region)) + 1e-9
        at_in = low + int(np.argmax(scores / energy))

    return out[:written]


def measure_rate(pieces: list[np.ndarray], chunks: list[str], sample_rate: int) -> list[float]:
    """Seconds of speech per syllable, chunk by chunk. nan where unmeasurable."""
    rates: list[float] = []
    for piece, chunk in zip(pieces, chunks):
        beats = syllables(chunk)
        spoken = speaking_seconds(piece, sample_rate)
        rates.append(spoken / beats if beats >= MIN_SYLLABLES and spoken > 0 else float("nan"))
    return rates


def missing_words(piece: np.ndarray, chunk: str, sample_rate: int) -> bool:
    """True when this audio is too short to be saying this text.

    An absolute check, and the only one here that needs no yardstick: it asks
    whether the words would physically fit, not whether the chunk matches its
    neighbours. That is what makes it the right test for the failure it
    catches — the model returning silence, or stopping half way — because such
    a chunk has nothing to compare and a median built from its neighbours is
    not needed to know that thirteen syllables cannot be said in a quarter of
    a second.

    Deliberately not symmetrical: a chunk that is too *long* for its words may
    be a repeat, or a drawn-out line, and that call needs the read's pace to
    make. This one is certain on its own.
    """
    beats = syllables(chunk)
    if beats < 4:
        return False
    spoken = speaking_seconds(piece, sample_rate)
    return spoken <= 0.0 or beats / spoken > FASTEST_SYLLABLES


def even_the_rate(
    pieces: list[np.ndarray],
    chunks: list[str],
    sample_rate: int,
    tolerance: float = RATE_TOLERANCE,
    limit: float = RATE_LIMIT,
    target: float = float("nan"),
    suspect: float = RATE_SUSPECT,
    report=None,
) -> tuple[list[np.ndarray], float, dict]:
    """Pull the chunks that are off the read's pace onto it.

    The yardstick is the median of the chunks themselves, for the same reason
    `even_out_voice` uses one for the voice: what a listener notices is one
    sentence out of step with its neighbours, not the whole read sitting a few
    percent off some ideal. It also means a script whose natural pace is brisk
    is not dragged towards a number from somewhere else.

    Pass a `target` to override that — a screenplay read scene by scene has to
    be held to one pace across all of them, not to fifteen local ones. The
    pace actually used is returned, so the first scene can set it for the rest.

    The third return value is what the read came out as: how many chunks were
    moved, how many needed more than `limit` and so are still off, the worst
    deviation left among the ones it accepted, and which chunks it refused to
    touch. A read costs an hour and a half of the machine's time, which is far
    too long to find out by listening that one sentence did not come into line.

    A chunk further off than `suspect` can be brought back from is not
    stretched. The measurement has stopped meaning pace at that distance — it
    means the generation went wrong — and a 25% speed-up neither fixes a
    repeated line nor rescues a dropped one, while on the chance the figure
    was simply bad it damages a sentence that was fine. Those are returned in
    `suspect_at` for the caller to generate again.

    **The three-chunk minimum applies only when the yardstick has to come from
    the chunks themselves.** A median of two is not a pace, so a short read
    with nothing to compare itself to is left alone. A short read with a
    `target` is a different question: one sentence measured against the film's
    settled pace is as meaningful as thirty measured against each other, and
    refusing it is what left a short video — read one scene at a time, a
    sentence a scene — with no pace control at all.
    """
    blank = {"moved": 0, "clamped": 0, "suspect": 0, "worst": 0.0,
             "worst_suspect": 0.0, "measured": 0, "suspect_at": []}
    held = bool(np.isfinite(target) and target > 0)
    if len(pieces) < 3 and not held:
        return pieces, target, blank

    rates = measure_rate(pieces, chunks, sample_rate)
    usable = [r for r in rates if np.isfinite(r)]
    blank["measured"] = len(usable)
    if len(usable) < 3 and not held:
        return pieces, target, blank
    if not held:
        target = float(np.median(usable))
    if not np.isfinite(target) or target <= 0:
        return pieces, target, blank

    out = list(pieces)
    came_out = dict(blank, measured=len(usable), suspect_at=[])
    for index, rate in enumerate(rates):
        if not np.isfinite(rate):
            continue
        factor = rate / target          # over 1 means this chunk reads slow
        # What this chunk will be off by once whatever can be done is done.
        held = float(np.clip(factor, 1.0 - limit, 1.0 + limit))
        left = abs(factor / held - 1.0)
        if left > suspect:
            # Beyond rescue: say so rather than process it into something that
            # is still wrong and no longer original.
            came_out["suspect"] += 1
            came_out["suspect_at"].append(index)
            came_out["worst_suspect"] = max(came_out["worst_suspect"], left)
            continue
        if abs(factor - 1.0) <= tolerance:
            came_out["worst"] = max(came_out["worst"], abs(factor - 1.0))
            continue
        out[index] = stretch(pieces[index], sample_rate, held)
        came_out["moved"] += 1
        if abs(held - factor) > 1e-6:
            came_out["clamped"] += 1
        # Stretching by `held` divides the rate by it, so this is what
        # remains between this chunk and the film's pace.
        came_out["worst"] = max(came_out["worst"], left)
        if report:
            report(index, factor, held)
    return out, target, came_out
