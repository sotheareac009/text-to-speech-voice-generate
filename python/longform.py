"""
Long-form synthesis for VoxCPM2.

The model generates the whole text in one autoregressive pass, which stays clean
for a sentence or two and then starts to tear, drift or repeat. The fix is to cut
the text into short chunks and synthesise them one at a time.

Doing that naively introduces a second problem: with no reference audio, the
model picks a *different* voice on every call, so the chunks wouldn't match. So
the first chunk's audio is reused as the reference for the rest, which pins the
voice for the whole piece.

The third problem is the voice itself wandering. Each chunk is a separate
generation, and a reference clip steers it without guaranteeing it, so now and
then one sentence comes back sounding like somebody else. Each chunk is
measured against the reference voice and the ones that have drifted are
generated again — see `consistency.py` for what "drifted" means.

A fourth problem shows up on scripts long enough to matter: each chunk is its
own generation, so their levels drift — one sentence lands 4 dB under the next.
`level_match` measures each chunk and pulls them together before they are
joined, which matters most for ad reads where the whole thing gets mastered to
a fixed loudness afterwards.

The fifth problem is the one that decides whether a ten-minute read is usable,
and the first four fixes do not touch it: **time**. A chunk is free to arrive
with any amount of silence on its ends, so the pause a listener hears at a
join is not the gap chosen here; and each chunk is free to be read fast or
slow, so over a hundred of them the pace wanders. `rhythm.py` measures and
fixes both — see `join_pieces` below, and that module's own notes.

    from longform import generate_long
    wav, sr = generate_long(model, text)
    wav, sr = generate_long(model, text, control="(energetic promo voice)")
"""

from __future__ import annotations

import re
import tempfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from consistency import (
    MIN_PRINT_SECONDS,
    VoicePrint,
    drift,
    drift_score,
    has_drifted,
    voice_print,
)
from khmer_normalize import split_scripts
from khmer_repeat import LINK, for_model
from mastering import loudness_lufs
from repeat_tune import tune_repeats
from rhythm import (
    MIN_SYLLABLES,
    RATE_LIMIT,
    RATE_SUSPECT,
    close_links,
    even_the_rate,
    measure_rate,
    missing_words,
    speaking_seconds,
    stretch,
    syllables,
    tighten,
)

# Khmer sentence enders (khan, bariyoosan) plus the Latin ones that are never
# anything else. The full stop is not among them — see `_ends_a_sentence`.
_HARD_END = "។៕!?"

#: Written with a full stop, and not the end of a sentence.
#:
#: Short enough to be worth listing: everything else is caught by the rules in
#: `_ends_a_sentence` without naming it.
_ABBREVIATIONS = frozenset(
    "dr mr mrs ms prof st jr sr vs etc eg ie no fig approx inc ltd co al".split()
)


def _ends_a_sentence(text: str, dot: int) -> bool:
    """Whether the full stop at `dot` is the end of a sentence.

    A full stop used to be treated as one wherever it appeared, and that cut
    words in half. `គ.ម` — how Khmer writes "km" — became `គ.` and `ម`, so a
    narration said only *គ*. Khmer never ends a sentence with a full stop
    anyway; it uses ។. So the stop has to earn it:

    - something other than a space directly after it means it is inside a
      token, not between two sentences: `គ.ម`, `3.5`, `v1.2`, `U.S.A.`;
    - one character before it is an initial or a one-letter abbreviation
      (`ឧ.`, `A. Sok`), never a word;
    - and a known abbreviation before it is a title, not a sentence.
    """
    after = text[dot + 1 :]
    if after and not after[0].isspace():
        return False
    start = dot
    while start > 0 and not text[start - 1].isspace():
        start -= 1
    word = text[start:dot].strip(".").lower()
    if len(word) <= 1:
        return False
    # A dot still inside the word makes it an initialism, not a sentence:
    # the last stop of "U.S.A." looks exactly like the end of one.
    if "." in word:
        return False
    return word not in _ABBREVIATIONS


def _sentences(paragraph: str) -> list[str]:
    """One paragraph cut into sentences, each keeping the mark it ends with."""
    out: list[str] = []
    start = 0
    for i, ch in enumerate(paragraph):
        if ch in _HARD_END or (ch == "." and _ends_a_sentence(paragraph, i)):
            out.append(paragraph[start : i + 1])
            start = i + 1
    out.append(paragraph[start:])
    return [piece.strip() for piece in out if piece.strip()]
# Safe places to break a sentence that is still too long.
_SOFT_BREAK = re.compile(r"(?<=[,，;:៖])\s*")
#: A line break is a paragraph break. In a text box a newline exists only
#: because somebody pressed Enter — the box wraps on its own — so it is a
#: deliberate division of the script, and on a long read it should be heard as
#: one.
_PARAGRAPH = re.compile(r"\n+")

#: What separates one chunk from the next, smallest pause to largest. The kind
#: is what makes a join sound like the thing it actually is: before this
#: existed every join got the same pause, so a break in the middle of a clause
#: landed as a full stop and a new paragraph landed as another sentence.
WORD, CLAUSE, SENTENCE, PARAGRAPH = "word", "clause", "sentence", "paragraph"

DEFAULT_MAX_CHARS = 90          # ~6–8s of Khmer speech per chunk

#: How long a *single sentence* may get before it is broken up. Larger than
#: `DEFAULT_MAX_CHARS` on purpose: that limit exists to stop the voice drifting
#: across a long script, which is a per-chunk problem, while breaking inside a
#: sentence causes a different and worse one. Each chunk is generated on its
#: own, so a piece ending mid-clause still gets utterance-final intonation and
#: a full pause — the reader hears a full stop where the grammar has none.
#: A 137-character Khmer sentence rendered cleanly as a single chunk, so the
#: old limit was splitting sentences that never needed splitting.
SENTENCE_MAX_CHARS = 160

GAP_SECONDS = 0.18              # pause inserted between sentences
#: Added to the sentence gap at a paragraph break, where a reader takes a
#: breath. Scaled with the sentence gap rather than fixed, so the pace control
#: still moves the whole read together.
PARAGRAPH_EXTRA = 0.34
#: Pause used when a break falls *inside* a sentence. Measured on a real Khmer
#: paragraph, the old code gave a mid-clause break 0.22 s against 0.27 s for a
#: real sentence end — indistinguishable to a listener, so the sentence
#: appeared to stop in the middle. This keeps the join audible as a breath
#: rather than as a full stop.
MID_SENTENCE_GAP = 0.06
LEVEL_MATCH_LIMIT_DB = 6.0      # most we'll shift one chunk to match the rest
#: Re-rolls allowed per chunk when the voice has drifted. Each one costs a
#: whole extra generation, so this is deliberately small — it is there to catch
#: the occasional stray sentence, not to grind until perfect.
VOICE_RETRIES = 1
#: Attempts allowed on a chunk the model got *wrong* — silence where a
#: sentence should be, or a line said twice. More than a voice wobble gets,
#: because a wobble is a blemish and a dropped sentence makes the scene
#: unusable: no amount of levelling or pacing can put words back, and the
#: alternative is the user finding out by listening to an hour of audio.
REDO_TRIES = 3

#: Share of a read's chunks that may be re-rolled for voice drift, and the
#: floor below which the share doesn't apply. Each re-roll is a whole extra
#: generation, so on a ten-minute script — well over a hundred chunks — an
#: unbounded pass could quietly double a half-hour render. The budget is spent
#: worst-first, so what it buys is the sentences a listener would actually
#: notice, and a read where everything drifts a little is left alone rather
#: than ground over.
REROLL_SHARE = 0.15
REROLL_FLOOR = 4


class Cancelled(RuntimeError):
    """Raised when the caller asked for the read to stop part-way."""


@dataclass
class Tally:
    """What a read actually came out as, so it can be checked without hearing it.

    A nineteen-minute script is an hour and a half of the machine's time. Going
    through it afterwards by ear to find the one sentence that did not come
    into line is not a reasonable thing to ask of anybody, and "it sounded
    fine to me" is not a thing worth knowing anyway. Every pass that could
    leave something off its mark records it here instead.
    """

    chunks: int = 0
    #: Chunks regenerated because the voice had wandered, and chunks that had
    #: wandered and were left alone because the re-roll budget ran out.
    rerolled: int = 0
    drifted: int = 0
    #: Chunks whose tempo was moved onto the film's pace, and chunks that
    #: needed more than the limit allows and so are still a little off.
    paced: int = 0
    clamped: int = 0
    #: The worst any chunk the pace pass *accepted* is still off, as a
    #: fraction — 0.04 is 4%. Sentences it refused to touch are `misread`.
    pace_worst: float = 0.0
    #: Chunks the model got wrong rather than merely read off the pace: the
    #: audio cannot be saying the words, or it is further off than any stretch
    #: could bring back. `redone` were generated again; `misread` still look
    #: wrong afterwards, and mean the scene needs doing over.
    redone: int = 0
    misread: int = 0
    #: Delivered loudness and pace, measured on the finished audio.
    lufs: float = float("nan")
    rate: float = float("nan")

    @property
    def clean(self) -> bool:
        """Whether everything in this read came into line."""
        # `clamped` is not in here: a clamped chunk is one the pace pass
        # brought to within the same 0.08 the read is judged by, so it met the
        # bar. Counting it as a fault is what reported five acceptable
        # sentences as a warning.
        return self.drifted == 0 and self.misread == 0 and self.pace_worst <= 0.08


@dataclass
class Hold:
    """What a read is held to: one voice, one level, one pace.

    Every evening pass in here works off the median of the chunks in front of
    it, which is right for a single read and wrong for a screenplay. Fifteen
    scenes read as fifteen separate pieces would each be levelled and paced
    against their own median, so each would be internally consistent and no
    two would match — the thing the whole exercise is for.

    So the first read fills this in and every read after it is held to the
    same figures. It is deliberately mutable and deliberately passed by the
    caller: the caller is the one that knows which reads belong to the same
    film.
    """

    #: The voice the film settled on, as `consistency.voice_print` measures it.
    voice: VoicePrint | None = None
    #: Delivery loudness, LUFS.
    lufs: float = float("nan")
    #: Pace, in seconds of speech per syllable.
    rate: float = float("nan")

    @property
    def settled(self) -> bool:
        return self.voice is not None

#: Shortest script run worth giving its own generation. Below this the model
#: pads or loops instead of saying the words: splitting "Food and Drink" (14
#: chars) out on its own produced near-silence, and a 6-character Khmer run
#: produced a repeat. Measured on mixed Khmer/English UI copy.
MIN_SCRIPT_RUN = 20


def split_mixed_scripts(chunk: str, min_run: int = MIN_SCRIPT_RUN) -> list[str]:
    """Split a chunk at Khmer/English boundaries — but only where it is safe.

    A single generation containing both scripts has to code-switch mid-utterance,
    and the losing language comes out in the other one's phonetics: "Food and
    Drink" inside Khmer was transcribed by a Khmer recogniser as "ហ្វួត អ៊នរីង".
    Giving each language its own generation fixes the phonetics — a Khmer
    recogniser started reading the English as English — while the reference clip
    keeps it the same voice throughout.

    The catch is length. Runs shorter than `min_run` render badly on their own,
    so they are merged back into whichever neighbour is longer, and a chunk
    whose runs are all short is left mixed. Densely interleaved copy — a couple
    of English words per Khmer phrase — therefore stays as it was, because
    splitting it would trade an accent problem for a worse one.
    """
    runs = [(is_khmer, seg) for is_khmer, seg in split_scripts(chunk) if seg.strip()]
    if len(runs) < 2:
        return [chunk.strip()] if chunk.strip() else []

    # Merge each too-short run into the longer of its neighbours, repeatedly:
    # one merge can leave the result still short.
    while len(runs) > 1:
        shortest = min(range(len(runs)), key=lambda i: len(runs[i][1].strip()))
        if len(runs[shortest][1].strip()) >= min_run:
            break
        if shortest == 0:
            target = 1
        elif shortest == len(runs) - 1:
            target = shortest - 1
        else:
            target = shortest - 1 if len(runs[shortest - 1][1]) >= len(runs[shortest + 1][1]) else shortest + 1
        low, high = min(shortest, target), max(shortest, target)
        merged = (runs[target][0], runs[low][1] + runs[high][1])
        runs = runs[:low] + [merged] + runs[high + 1:]

    return [seg.strip() for _, seg in runs if seg.strip()]


def split_marked(
    text: str,
    max_chars: int = DEFAULT_MAX_CHARS,
    sentence_max_chars: int = SENTENCE_MAX_CHARS,
) -> list[tuple[str, str]]:
    """Cut text into chunks, each tagged with the kind of break that follows it.

    The tag is what lets a join sound like what it actually is: a chunk that
    ends a sentence is followed by a sentence-sized pause, one that stops
    mid-clause gets a breath, one that ends a paragraph gets the longer pause a
    reader takes there, and a chunk split off only because the language changed
    gets no pause at all — nothing happened at that boundary that a listener
    should hear. Without the tag every join sounded like a full stop, including
    the ones in the middle of a thought.

    A sentence is only broken up once it passes `sentence_max_chars`, which is
    deliberately higher than `max_chars` — see the note on that constant.
    """
    text = text.strip()
    if not text:
        return []

    chunks: list[tuple[str, str]] = []
    paragraphs = [p for p in _PARAGRAPH.split(text) if p.strip()]
    for number, paragraph in enumerate(paragraphs):
        here: list[tuple[str, str]] = []
        for sentence in _sentences(paragraph):
            if not sentence:
                continue
            if len(sentence) <= sentence_max_chars:
                here.append((sentence, SENTENCE))
                continue

            # Too long even for one sentence: try commas, then fall back to
            # spaces, which in Khmer separate phrases rather than words and so
            # are a real phrase boundary, not an arbitrary cut.
            buffer = ""
            parts: list[str] = []
            pieces = [piece for piece in _SOFT_BREAK.split(sentence) if piece]
            if len(pieces) == 1:
                pieces = sentence.split(" ")
            for piece in pieces:
                candidate = f"{buffer} {piece}".strip() if buffer else piece
                if len(candidate) <= max_chars:
                    buffer = candidate
                else:
                    if buffer:
                        parts.append(buffer)
                    buffer = piece
            if buffer:
                parts.append(buffer)
            # Only the final piece carries the sentence's own ending; the rest
            # stop mid-clause and are joined as such.
            here.extend(
                (part, SENTENCE if i == len(parts) - 1 else CLAUSE)
                for i, part in enumerate(parts)
            )

        if here and number < len(paragraphs) - 1:
            here[-1] = (here[-1][0], PARAGRAPH)
        chunks.extend(here)

    # Finally, separate the languages where the runs are long enough to stand
    # on their own, so no single generation has to code-switch. These splits
    # are inside a chunk: the last piece keeps the chunk's own break and the
    # seams between them are not breaks at all.
    out: list[tuple[str, str]] = []
    for chunk, join in chunks:
        if not chunk.strip():
            continue
        runs = split_mixed_scripts(chunk)
        out.extend(
            (run, join if i == len(runs) - 1 else WORD) for i, run in enumerate(runs)
        )
    return out


def gap_for(join: str, sentence_gap: float = GAP_SECONDS) -> float:
    """How long a pause follows a chunk, by the kind of break after it."""
    if join == WORD:
        return 0.0
    if join == CLAUSE:
        return MID_SENTENCE_GAP
    if join == PARAGRAPH:
        return sentence_gap + PARAGRAPH_EXTRA
    return sentence_gap


def split_text(text: str, max_chars: int = DEFAULT_MAX_CHARS) -> list[str]:
    """Cut text into chunks short enough for the model to render cleanly."""
    return [chunk for chunk, _ in split_marked(text, max_chars)]


def match_levels(
    pieces: list[np.ndarray], sample_rate: int, hold: Hold | None = None
) -> list[np.ndarray]:
    """Pull chunk loudnesses together so the read doesn't step up and down.

    Each chunk is matched to the median of them all, by at most
    LEVEL_MATCH_LIMIT_DB — enough to fix generation drift without flattening a
    deliberately quiet line. Given a `hold` that has already settled, they are
    matched to the film's level instead of this read's own — and then one
    chunk is enough, because it is being measured against the film rather than
    against a median of itself.
    """
    measured = [loudness_lufs(p, sample_rate) for p in pieces]
    usable = [m for m in measured if np.isfinite(m)]
    # Settling what the film's level is and pulling chunks onto it are two
    # questions. The first needs one measurement; the second needs either two
    # of them to average, or a film that has already answered the first.
    if hold is not None and not np.isfinite(hold.lufs) and usable:
        hold.lufs = float(np.median(usable))
    held = hold is not None and np.isfinite(hold.lufs)
    if len(usable) < (1 if held else 2):
        return pieces

    target = hold.lufs if held else float(np.median(usable))
    out = []
    for piece, level in zip(pieces, measured):
        if not np.isfinite(level):
            out.append(piece)
            continue
        gain_db = float(np.clip(target - level, -LEVEL_MATCH_LIMIT_DB, LEVEL_MATCH_LIMIT_DB))
        out.append((piece * 10.0 ** (gain_db / 20.0)).astype("float32"))
    return out


def _consensus(prints: list[VoicePrint]) -> VoicePrint:
    """The voice the chunks agree on: element-wise median of their prints."""
    return VoicePrint(
        f0_hz=float(np.median([p.f0_hz for p in prints])),
        mfcc=np.median(np.stack([p.mfcc for p in prints]), axis=0).astype("float32"),
        voiced_ratio=float(np.median([p.voiced_ratio for p in prints])),
    )


def even_out_voice(
    render, chunks, pieces, sample_rate, retries, progress=None, should_stop=None,
    hold: Hold | None = None, tally: Tally | None = None,
) -> list[np.ndarray]:
    """Regenerate the sentences that don't sound like the rest of the read.

    The yardstick is the median of the chunks themselves, not the reference
    clip. Measured on a real eight-sentence script, every chunk sits some way
    off the reference and fairly uniformly so — what a listener actually
    notices is one sentence not matching its neighbours, and that is what the
    median catches. It also means a mediocre reference doesn't condemn the
    whole read to being re-rolled against it.

    Only outliers cost anything; the rest are returned untouched, and on a long
    read only the worst `REROLL_SHARE` of them are paid for.

    Three measurable chunks is the least a median means anything with, so a
    shorter read with nothing to compare itself to is left alone. Once a
    `hold` has settled there is no median to build: the film has already said
    who this is, and a single sentence can be measured against that. Which is
    the whole of the short-video case — a scene a sentence, each in its own
    request — where before this nothing was checked at all.
    """
    prints = [voice_print(piece, sample_rate) for piece in pieces]
    usable = [index for index, p in enumerate(prints) if p.usable]
    # With three or more measurable chunks the median is its own safeguard and
    # every one of them is judged, exactly as before. With fewer there is no
    # averaging to lean on, so a print counts only if it was taken on enough
    # speech to mean anything — see `MIN_PRINT_SECONDS`. That is the whole of
    # the short-video case: one sentence, in its own request.
    judged = usable if len(usable) >= 3 else [
        index for index in usable
        if speaking_seconds(pieces[index], sample_rate) >= MIN_PRINT_SECONDS
    ]
    if not judged:
        return pieces

    # One voice for the whole film: the first read decides what that is and
    # every read after it is measured against the same person, not against its
    # own neighbours. The deciding happens here even on a read too short to
    # check anything itself, because otherwise a film of one-sentence scenes
    # would never settle on a voice and every scene would be held to nothing.
    if hold is not None and hold.voice is None:
        hold.voice = _consensus([prints[index] for index in judged])
    held = hold is not None and hold.voice is not None
    if not held and len(judged) < 3:
        return pieces

    consensus = hold.voice if held else _consensus([prints[index] for index in judged])
    drifted = [
        (drift_score(consensus, prints[index]), index)
        for index in judged
        if has_drifted(consensus, prints[index])
    ]
    if not drifted:
        return pieces
    budget = max(REROLL_FLOOR, int(np.ceil(REROLL_SHARE * len(pieces))))
    drifted.sort(reverse=True)                 # worst first, so the budget buys the most
    unreached = 0
    if len(drifted) > budget:
        unreached = len(drifted) - budget
        print(
            f"[longform] {len(drifted)} chunks drifted; re-rolling the worst {budget}",
            flush=True,
        )
        drifted = drifted[:budget]
    if tally is not None:
        tally.rerolled = len(drifted)

    out = list(pieces)
    still = 0
    for done, (_, index) in enumerate(drifted, 1):
        if should_stop and should_stop():
            raise Cancelled("stopped while evening out the voice")
        if progress:
            progress(done, len(drifted), chunks[index], "voice")
        current = prints[index]
        pitch, timbre = drift(consensus, current)
        print(
            f"[longform] sentence {index + 1} is {pitch:.1f} semitones off the rest "
            f"(timbre {timbre:.3f}) — regenerating",
            flush=True,
        )
        best, best_score = pieces[index], drift_score(consensus, current)
        for _ in range(retries):
            take = render(chunks[index])
            score = drift_score(consensus, voice_print(take, sample_rate))
            if score < best_score:
                best, best_score = take, score
            if best_score <= 1.0:          # inside the limits — good enough
                break
        out[index] = best
        kept = "re-roll" if best is not pieces[index] else "original (closest)"
        print(f"[longform]   kept the {kept}", flush=True)
        # Whether it actually came into line, which is a different question
        # from whether we spent a generation on it. Counting only the ones the
        # budget never reached reported "2 sentences still off the voice" on a
        # scene that had four — the two it never looked at, and not the two it
        # re-rolled and failed to fix.
        if has_drifted(consensus, voice_print(best, sample_rate)):
            still += 1

    if tally is not None:
        tally.drifted = unreached + still
    return out


def redo_misread(
    render,
    chunks: list[str],
    pieces: list[np.ndarray],
    sample_rate: int,
    retries: int = REDO_TRIES,
    target: float = float("nan"),
    progress=None,
    should_stop=None,
    tally: "Tally | None" = None,
) -> tuple[list[np.ndarray], float]:
    """Generate again the chunks the model got wrong, not merely uneven.

    This is a different question from the two passes around it. `even_out_voice`
    asks whether a chunk sounds like the same person and `even_the_rate` asks
    whether it keeps the read's pace; both assume the chunk *says its line*.
    Nothing asked that, and the model does not always: on a real scene it
    returned a quarter of a second of audio for a thirteen-syllable sentence
    and stopped a twenty-seven-syllable one a third of the way through. Both
    went out. The pace pass had seen both — it reported them as sentences
    reading "too fast" and time-stretched the silence to fit.

    Two things mark a chunk as wrong here. One is absolute: the audio is too
    short to be saying the words at any speed a voice can manage, which needs
    no yardstick and is never a false alarm. The other is relative: it sits
    further from the read's pace than the stretch could ever bring it back
    from, which on a long chunk usually means the line was said twice.

    The take kept is whichever says its words closest to the read's pace, so a
    re-roll can only improve the thing it was called for. When none of them is
    right the best is kept anyway and counted in `tally.misread`, because the
    scene still has to be delivered and the one thing that must not happen is
    it going out looking fine.
    """
    if not pieces:
        return pieces, target

    rates = measure_rate(pieces, chunks, sample_rate)
    usable = [r for r in rates if np.isfinite(r)]
    if (not np.isfinite(target) or target <= 0) and len(usable) >= 3:
        target = float(np.median(usable))

    def wrongness(piece: np.ndarray, chunk: str) -> float:
        """How wrong this take looks. 0 is right; 10 is words missing."""
        if missing_words(piece, chunk, sample_rate):
            return 10.0
        if not np.isfinite(target) or target <= 0:
            return 0.0
        rate = measure_rate([piece], [chunk], sample_rate)[0]
        if not np.isfinite(rate):
            return 0.0            # too short to judge — and so never stretched
        factor = rate / target
        held = float(np.clip(factor, 1.0 - RATE_LIMIT, 1.0 + RATE_LIMIT))
        left = abs(factor / held - 1.0)
        return left if left > RATE_SUSPECT else 0.0

    wrong = [
        (score, index)
        for index, (piece, chunk) in enumerate(zip(pieces, chunks))
        if (score := wrongness(piece, chunk)) > 0.0
    ]
    if not wrong:
        return pieces, target

    budget = max(REROLL_FLOOR, int(np.ceil(REROLL_SHARE * len(pieces))))
    wrong.sort(reverse=True)                   # worst first
    unreached = 0
    if len(wrong) > budget:
        unreached = len(wrong) - budget
        print(
            f"[longform] {len(wrong)} chunks came out wrong; redoing the worst {budget}",
            flush=True,
        )
        wrong = wrong[:budget]

    out = list(pieces)
    still = 0
    for done, (score, index) in enumerate(wrong, 1):
        if should_stop and should_stop():
            raise Cancelled("stopped while redoing misread sentences")
        if progress:
            progress(done, len(wrong), chunks[index], "redo")
        beats = syllables(chunks[index])
        spoken = speaking_seconds(pieces[index], sample_rate)
        print(
            f"[longform] sentence {index + 1} did not come out: "
            f"{beats} syllables in {spoken:.2f}s of speech"
            + (" (words missing)" if score >= 10.0 else f" ({score * 100:.0f}% beyond the pace)")
            + " — generating it again",
            flush=True,
        )
        best, best_score = pieces[index], score
        for _ in range(retries):
            take = render(chunks[index])
            fresh = wrongness(take, chunks[index])
            if fresh < best_score:
                best, best_score = take, fresh
            if best_score <= 0.0:
                break
        out[index] = best
        if best_score > 0.0:
            still += 1
            print("[longform]   still not right after every attempt", flush=True)
        else:
            print("[longform]   the new take says the line", flush=True)

    if tally is not None:
        tally.redone = len(wrong)
        # Everything still wrong, the ones the budget never reached included.
        tally.misread = still + unreached
    return out, target


def generate_long(
    model,
    text: str,
    reference_wav: str | None = None,
    prompt_text: str | None = None,
    max_chars: int = DEFAULT_MAX_CHARS,
    cfg_value: float = 2.0,
    inference_timesteps: int = 10,
    control: str = "",
    gap_seconds: float = GAP_SECONDS,
    speak_rate: float = 1.0,
    level_match: bool = True,
    retries: int = VOICE_RETRIES,
    even_rate: bool = True,
    hold: Hold | None = None,
    tally: Tally | None = None,
    progress=None,
    should_stop=None,
) -> tuple[np.ndarray, int]:
    """Synthesise `text` of any length, keeping one consistent voice throughout.

    `control` is a VoxCPM2 instruction in parentheses, e.g.
    ``"(energetic upbeat advertising voice)"``. It is prepended to every chunk
    so the performance holds for the whole script, and it is added *after*
    splitting so it never eats into `max_chars` or gets cut in half.

    `prompt_text` must be the real transcript of `reference_wav`. Given one,
    the model clones by continuation ("ultimate cloning"), which holds the
    voice markedly steadier across chunks — measured on an eight-sentence
    script, the pitch spread fell from 113 Hz to 79 Hz. A wrong transcript
    makes it worse, so pass it only when it is certain.

    **`control` and `prompt_text` cannot be combined.** In continuation mode the
    model treats the text as following on from the prompt transcript, and the
    parenthetical instruction stops being an instruction: it gets read out loud,
    once per chunk. The same eight-sentence script came back as 90 seconds of
    audio instead of 19. So when `control` is set the prompt is dropped and the
    voice is held by the reference plus the re-rolls below, which is also why
    those matter most on a directed read — directing it measurably *widens* the
    spread (113 Hz undirected, 138 Hz directed).

    `progress(done, total, chunk, phase)` is called as the read is built, where
    phase is "speaking", "voice" or "pace" — a ten-minute script is around a
    hundred and thirty generations and half an hour of waiting, so a caller
    needs to be able to say where it has got to. `should_stop()` is checked at
    every chunk, and raises `Cancelled` when it returns true: nobody should
    have to sit out the other twenty minutes of a read they already know is
    wrong.

    `tally`, given one, is filled in with what the read came out as — see
    `Tally`. Nothing in here fails because a chunk could not be brought all
    the way into line; the tally is how the caller finds out that one wasn't.

    `hold` makes several reads one performance. Each evening pass normally
    measures its yardstick from the chunks in front of it, which is right for
    one read and wrong for a screenplay: fifteen scenes read separately would
    each be held to their own median and no two would match. Pass the same
    `Hold` to every scene and the first one sets the voice, the level and the
    pace that all of them are held to.
    """
    sample_rate = model.tts_model.sample_rate
    marked = split_marked(text, max_chars)
    if not marked:
        return np.zeros(0, dtype="float32"), sample_rate
    chunks = [chunk for chunk, _ in marked]
    joins = [join for _, join in marked]

    temp_dir = Path(tempfile.mkdtemp(prefix="voxcpm_ref_"))
    # Mutable so `render` below picks up the seed adopted after the first chunk.
    voice = {"ref": reference_wav, "prompt": prompt_text}

    def render(chunk: str) -> np.ndarray:
        kwargs = dict(
            text=f"{control}{for_model(chunk)}" if control else for_model(chunk),
            cfg_value=cfg_value,
            inference_timesteps=inference_timesteps,
        )
        if voice["ref"]:
            kwargs["reference_wav_path"] = voice["ref"]
            # Only a transcript we can vouch for is usable as a prompt: a wrong
            # one makes the continuation worse, not better. And never alongside
            # a control instruction — see the note on `control` below.
            if voice["prompt"] and not control:
                kwargs["prompt_wav_path"] = voice["ref"]
                kwargs["prompt_text"] = voice["prompt"]
        audio = np.asarray(model.generate(**kwargs), dtype="float32")
        # Here rather than after the passes below, so that every re-roll they
        # ask for is put right as well.
        return close_links(audio, chunk, sample_rate, LINK) if LINK in chunk else audio

    pieces: list[np.ndarray] = []
    for index, chunk in enumerate(chunks):
        if should_stop and should_stop():
            raise Cancelled(f"stopped after {index} of {len(chunks)} chunks")
        if progress:
            progress(index + 1, len(chunks), chunk, "speaking")
        audio = render(chunk)
        pieces.append(audio)

        # No reference given: adopt the first chunk's voice for the remainder.
        if not voice["ref"]:
            seed = temp_dir / "voice_seed.wav"
            sf.write(seed, audio, sample_rate)
            voice["ref"] = str(seed)
            voice["prompt"] = None     # we don't have a verified transcript

    if tally is not None:
        tally.chunks = len(chunks)

    # Before anything is measured against anything else: a chunk that is not
    # saying its line poisons every median built from it, so the repair comes
    # first and the evening passes then work off takes that are all real.
    # Every pass below is gated on there being audio at all, and nothing more.
    # Each one knows for itself how many chunks its own yardstick needs and how
    # few it needs when the `hold` brings one — a decision that cannot be made
    # out here, and that being made out here is what left a one-sentence scene
    # with no checking whatsoever.
    if even_rate and pieces:
        pieces, _ = redo_misread(
            render,
            chunks,
            pieces,
            sample_rate,
            target=hold.rate if hold else float("nan"),
            progress=progress,
            should_stop=should_stop,
            tally=tally,
        )

    if retries > 0 and pieces:
        pieces = even_out_voice(
            render, chunks, pieces, sample_rate, retries, progress, should_stop, hold, tally
        )

    if level_match and pieces:
        pieces = match_levels(pieces, sample_rate, hold)

    if even_rate and pieces:
        def moved(index: int, measured: float, applied: float) -> None:
            print(
                f"[longform] sentence {index + 1} reads "
                f"{abs(1.0 - measured) * 100:.0f}% {'slow' if measured > 1 else 'fast'} "
                f"against the rest — {'speeding' if applied > 1 else 'easing'} it "
                f"{abs(1.0 - applied) * 100:.0f}%",
                flush=True,
            )
            if progress:
                progress(index + 1, len(pieces), chunks[index], "pace")

        pieces, pace, came_out = even_the_rate(
            pieces,
            chunks,
            sample_rate,
            target=hold.rate if hold else float("nan"),
            report=moved,
        )
        if hold is not None and not np.isfinite(hold.rate):
            hold.rate = pace
        if tally is not None:
            tally.paced = came_out["moved"]
            tally.clamped = came_out["clamped"]
            tally.pace_worst = came_out["worst"]
            # Anything the pace pass still refuses to touch survived a redo,
            # so it is a sentence the model never got right — not a pace fault.
            tally.misread = max(tally.misread, came_out["suspect"])

    # The read's own pace, taken before any deliberate slow-down. That keeps
    # it comparable with the film's held pace, which is measured at the same
    # point, so asking for a slower delivery does not make every scene report
    # itself as off the film it is part of.
    beats = sum(syllables(chunk) for chunk in chunks)
    spoken = sum(speaking_seconds(piece, sample_rate) for piece in pieces)
    rate = spoken / beats if beats else float("nan")

    # A film read a sentence at a time never reaches the three chunks a median
    # needs, so its pace would never settle and every scene after the first
    # would be held to nothing. The read's own measured pace is a real
    # measurement and the best yardstick available, so it settles the film —
    # but only above `MIN_SYLLABLES`, because seconds-per-syllable is not
    # scale-invariant and below that it is noise, which as a film's pace would
    # be worse than having none.
    if (
        hold is not None
        and not np.isfinite(hold.rate)
        and np.isfinite(rate)
        and beats >= MIN_SYLLABLES
    ):
        hold.rate = rate

    # After every pass that compares one chunk with another: the second copy of a
    # ៗ is meant to stand out, and must not be heard as the voice drifting.
    pieces = [
        tune_repeats(piece, chunk, sample_rate, LINK) if LINK in chunk else piece
        for piece, chunk in zip(pieces, chunks)
    ]

    # One deliberate tempo for the whole read, and the last thing done to the
    # speech. On the pieces rather than the finished read, because stretching
    # the joined audio would stretch the pauses with it — and the pause is set
    # separately and already follows the pace. Every piece, measurable or not:
    # a scene whose narration slowed while its short lines stayed where they
    # were would be worse than one that did not slow at all.
    if abs(speak_rate - 1.0) > 1e-3:
        print(
            f"[longform] delivering at {speak_rate:.2f}× "
            f"({abs(1 - speak_rate) * 100:.0f}% {'slower' if speak_rate < 1 else 'faster'})",
            flush=True,
        )
        pieces = [stretch(piece, sample_rate, speak_rate) for piece in pieces]

    read = join_pieces(pieces, joins, sample_rate, gap_seconds)

    if tally is not None:
        tally.lufs = loudness_lufs(read, sample_rate)
        tally.rate = rate
    return read, sample_rate

def join_pieces(
    pieces: list[np.ndarray],
    joins: list[str],
    sample_rate: int,
    gap_seconds: float = GAP_SECONDS,
) -> np.ndarray:
    """Put the chunks together on one rhythm.

    Every piece is tightened to a fixed margin first, which is what makes the
    join repeatable: afterwards the pause between two chunks is the gap chosen
    for that kind of break and nothing else, instead of the gap plus however
    much silence those two generations happened to come with (measured across
    real takes: a 130 ms spread, half the length of the pause it was
    disturbing).

    The pace is evened before this, by the caller, and that order matters. A
    stretched piece carries a few milliseconds of overlap-add ramp at each
    end, and that ramp should land in the dead air the model generated rather
    than on the first consonant of a word — which it would, if the piece had
    already been trimmed back to its speech.
    """
    if not pieces:
        return np.zeros(0, dtype="float32")

    pieces = [tighten(piece, sample_rate) for piece in pieces]

    out: list[np.ndarray] = []
    for index, piece in enumerate(pieces):
        if index:
            # The pause belongs to the join, so it is the one named by the
            # *previous* chunk's break.
            seconds = gap_for(joins[index - 1], gap_seconds)
            if seconds > 0:
                out.append(np.zeros(int(sample_rate * seconds), dtype="float32"))
        out.append(piece)
    return np.concatenate(out)


if __name__ == "__main__":
    # Everything below prints Khmer. Windows Python encodes stdout in the
    # machine's legacy code page — cp1252 on an English install, which has no
    # Khmer in it — so ask for UTF-8 before the first print rather than let a
    # passing self-test die on the way to reporting itself.
    import sys

    for _stream in (sys.stdout, sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, OSError, ValueError):
            pass

    demo = (
        # Invented on purpose — see the note in khmer_normalize.py. Already
        # normalised, the way split_text receives it in a real job.
        "កម្មវិធីបណ្តុះបណ្តាលជំនាញកុំព្យូទ័រ នឹងចាប់ផ្តើមនៅព្រឹកថ្ងៃទីដប់ពីរ ខែឧសភា "
        "ឆ្នាំពីរពាន់ម្ភៃប្រាំមួយ ហើយនេះជាការបើកវគ្គសិក្សាលើកទីដប់មួយ "
        "សម្រាប់សិស្សនៅសាលាក្នុងស្រុក ដែលចង់រៀនប្រើកុំព្យូទ័រ "
        "សម្រាប់ការងារផ្ទាល់ខ្លួនរបស់ពួកគេ។"
    )
    for i, c in enumerate(split_text(demo), 1):
        print(f"{i}. ({len(c):3d} chars) {c}")

    # A full stop is a sentence end only when it really is one. It used to be
    # counted as one everywhere, which cut `គ.ម` into `គ.` and `ម` and left a
    # narration saying only *គ*.
    whole = [
        "ចម្ងាយ បីរយដប់បួន គីឡូម៉ែត្រ",   # expanded upstream: nothing to cut
        "ទម្ងន់ ដប់ គ.ជ",                 # an abbreviation nobody listed
        "ចម្ងាយ បីចុចប្រាំ គីឡូម៉ែត្រ",     # a decimal, already words
        "លោក Dr. Sok មកដល់",
        "U.S.A. is a country",
        "Version 1.2 is out",
    ]
    for one in whole:
        got = _sentences(one)
        assert got == [one], f"{one!r} was cut into {got!r}"
    cut = [
        ("ចម្ងាយ ដប់ គីឡូម៉ែត្រ។ វាយូរណាស់។", 2),
        ("This is good. And this is next.", 2),
        ("Really? Yes! Of course.", 3),
    ]
    for one, pieces in cut:
        got = _sentences(one)
        assert len(got) == pieces, f"{one!r} became {got!r}"
    # The mark the sentence ends with is kept, because the pause depends on it.
    assert _sentences("ល្អ។ មិនល្អ។") == ["ល្អ។", "មិនល្អ។"]
    print(f"sentences: {len(whole) + len(cut) + 1} checks pass")
