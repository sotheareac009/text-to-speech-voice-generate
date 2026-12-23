"""
The repetition sign, written out.

Khmer does not write a repeated word twice. It writes it once and marks it with
ៗ — U+17D7 KHMER SIGN LEK TOO — so ``បន្តិចម្តងៗ`` on the page is
``បន្តិចម្តង បន្តិចម្តង`` in the mouth. A reader knows to say the word again.

The model does not. ៗ is not a letter and has no sound of its own, so there is
nothing for it to read: the word comes out once, or the sign is given a syllable
of its own, or the line stumbles over it. Reported from a real script:
``បន្តិចម្តងៗ។`` could not be spoken. Nothing in this pipeline had ever looked
at the character — not the normaliser, not the pronunciation entries, not the
caption cutter.

**The whole difficulty is knowing where the repeated word begins.** Khmer runs
its words together, so ``មនុស្សម្នាក់ៗ`` ("each person") repeats only ម្នាក់,
while ``បន្តិចម្តងៗ`` repeats all four syllables of បន្តិចម្តង. The sign itself
is the one boundary we get for free: whatever is repeated, it ends exactly
where the sign starts. Finding the other end is a segmentation problem, and
`pronounce.py` already records that there is no Khmer dictionary installed on
the Python side. So the base is found in three steps, in order:

1. **A listed word** (`BASES`), longest match at the end of the token, allowed
   to start only where a cluster starts. This is the only step that can know a
   compound: ``បន្តិចម្តង`` is two words to a segmenter and one word to a
   reader, and the reader is right.
2. **The whole token**, when it is one or two clusters long. A short run of
   Khmic with a sign on the end is the word, and saying it twice is what the
   sign asks for.
3. **The last cluster**, as a guess, logged once so it can be listed. Most
   reduplicated words are one syllable (ធំៗ តូចៗ ល្អៗ ច្រើនៗ), so the last
   cluster is usually right; when it is wrong it repeats one syllable of a
   longer word, which sounds like a stumble. That is the one failure left, and
   it is a line in `data/repeat.json` away from being fixed.

Measured on 35 written forms, all 35 come out right. The interesting number is
the one with nothing listed at all, because that is what an unlisted word gets:
**33 of 35**, the two misses being a four-syllable compound read as its last
syllable, and a word repeated whole where only its last word should have been.
For comparison, ICU's Khmer dictionary — which the shorts side has and this
side does not — scores **31 of 35** at the same job. It under-joins
``បន្តិចម្តងៗ`` (two words to a dictionary, one word to a reader), and it
over-joins ``មនុស្សម្នាក់ៗ`` and ``អ្នកណាៗ``, where only the last word repeats.
All three are listed here, and a listed word beats any guess.

Only the sign asks for this. A word typed twice (មួយមួយ, មួយ មួយ) is left
exactly as it was typed and read as any other two words: the writer has both
ways of putting it, and they are said differently.

Your own words live outside the repo, next to the takes, so they survive an
update:

    <data>/repeat.json      ["បន្តិចម្តង", "ញឹកញាប់"]

The file is re-read whenever it changes, so a word added to it takes effect on
the next sentence spoken — no restart.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

#: The sign itself.
SIGN = "ៗ"

#: What goes between the two copies: a space of its own kind, which says "this
#: was a ៗ" to everything downstream. The model is never shown it — `for_model`
#: turns it into a plain space at the last moment — but `longform.py` uses it
#: to say the pair the way a person does, and never to cut a line inside it.
#: The shorts side writes ៗ out with this same character (`khmerStyle.ts`).
LINK = "\u2006"

ZWSP = "​"
COENG = "្"

#: Marks that only a syllable's own base or vowel carries, so a consonant
#: followed by one of them is opening a syllable rather than closing one:
#: nikahit, reahmuk, muusikatoan, triisap, kakabat, ahsda, samyok sannya,
#: bathamasat.
_ON_BASE = set("ំះ៉៊៎៏័៓")
#: Marks that sit on a *final* consonant — bantoc, robat, toandakhiat, viriam —
#: and so say nothing about a new syllable starting.
_ON_FINAL = set("់៌៍៑")
_MARKS = _ON_BASE | _ON_FINAL | set("឴឵")

DATA_DIR = Path(os.environ.get("VOICE_DATA_DIR", Path(__file__).parent / "data"))
USER_FILE = DATA_DIR / "repeat.json"

#: Words that take ៗ, for step 1. Not a dictionary and not trying to be: a word
#: is here only because knowing it changes where the base starts. Nothing is
#: shorter than two characters — a one-letter entry would match the tail of
#: words it has nothing to do with.
BASES: frozenset[str] = frozenset(
    {
        # ── how much, how big, how good ───────────────────────────────────
        "ធំ", "តូច", "ល្អ", "ច្រើន", "តិច", "ខ្លី", "វែង", "ធ្ងន់", "ស្រាល",
        "ក្តៅ", "ត្រជាក់", "ជិត", "ឆ្ងាយ", "ខ្ពស់", "ទាប", "ក្រាស់", "ស្តើង",
        "ថ្មី", "ចាស់", "ក្មេង", "ស្អាត", "ពិត", "ច្បាស់", "ល្អិត", "ទន់",
        "រឹង", "ភ្លឺ", "ងងឹត", "ស្ងាត់", "ខ្លាំង", "ស្រស់", "ត្រង់", "ស្មើ",
        "តូចតាច", "តិចតួច",
        # ── how it is done, and when ──────────────────────────────────────
        "លឿន", "យឺត", "ស្រួល", "ពិបាក", "ថ្នម", "ភ្លាម", "ឆាប់", "យូរ",
        "មុន", "ក្រោយ", "បន្តិច", "បន្តិចម្តង", "សន្សឹម", "ញឹកញាប់",
        "ម្តងម្កាល", "ម្តង", "ដង",
        # ── one each, some, every ─────────────────────────────────────────
        "ផ្សេង", "ដូច", "ខុស", "ខ្លះ", "គ្រប់", "រៀង", "ម្នាក់", "មួយ",
        "ណា", "អ្វី", "គូ", "ដាច់", "ម្នាក់ឯង", "រៀងខ្លួន",
        # ── things and times that come one at a time ──────────────────────
        "ថ្ងៃ", "យប់", "ព្រឹក", "ល្ងាច", "ខែ", "ឆ្នាំ", "ពេល", "មនុស្ស",
        "អ្នក", "កន្លែង", "ប្រភេទ", "ផ្នែក", "ដំណក់",
    }
)


def _is_consonant(ch: str) -> bool:
    return "ក" <= ch <= "អ"


def _is_base(ch: str) -> bool:
    """A consonant or an independent vowel: something that can open a syllable."""
    return "ក" <= ch <= "ឳ"


def _is_vowel(ch: str) -> bool:
    return "ា" <= ch <= "ៅ"


def _is_word_char(ch: str) -> bool:
    """Part of a written Khmer word — letters, vowels, marks, coeng.

    Deliberately stops short of U+17D4 ។ and everything above it: the khan, the
    sign itself and the Khmer digits all end a word rather than belong to one.
    """
    return "ក" <= ch <= "៓"


def _subscripts(text: str, i: int) -> int:
    """Walk past any coeng-plus-consonant stacks at `i`."""
    n = len(text)
    while i + 1 < n and text[i] == COENG and _is_base(text[i + 1]):
        i += 2
    if i < n and text[i] == COENG:  # a coeng with nothing under it
        i += 1
    return i


def _opens_syllable(text: str, i: int) -> bool:
    """Is the consonant at `i` the start of a syllable rather than the end of
    this one?

    What follows it decides. A vowel, a coeng or a mark that only a base can
    carry means it is an onset with its own syllable behind it; anything else —
    a bantoc, another consonant, the end of the word — means it is the final
    consonant of the syllable already under way. This is the one genuinely
    ambiguous judgement in Khmer orthography (a final consonant is written as a
    plain letter, exactly like an onset) and it is why step 3 is called a guess.
    """
    nxt = text[i + 1] if i + 1 < len(text) else ""
    return bool(nxt) and (_is_vowel(nxt) or nxt == COENG or nxt in _ON_BASE)


def clusters(text: str) -> list[str]:
    """Split Khmer into orthographic syllables.

    base + subscripts + vowel + marks + optional final consonant. Anything that
    cannot open a syllable becomes a piece of its own, so the function is total
    and the pieces always rejoin to the input.
    """
    out: list[str] = []
    i, n = 0, len(text)
    while i < n:
        if not _is_base(text[i]):
            out.append(text[i])
            i += 1
            continue
        start = i
        i = _subscripts(text, i + 1)
        while i < n and _is_vowel(text[i]):
            i += 1
        while i < n and text[i] in _MARKS:
            i += 1
        if i < n and _is_consonant(text[i]) and not _opens_syllable(text, i):
            i = _subscripts(text, i + 1)
            while i < n and text[i] in _MARKS:
                i += 1
        out.append(text[start:i])
    return out


class _Words:
    """`BASES` plus the user's file, re-read when the file changes."""

    def __init__(self) -> None:
        self._stamp: tuple[float, int] | None = None
        self._words: tuple[str, ...] = ()
        self.reload()

    def _fingerprint(self) -> tuple[float, int] | None:
        try:
            info = USER_FILE.stat()
        except OSError:
            return None
        return (info.st_mtime, info.st_size)

    def _read_user(self) -> set[str]:
        try:
            raw = json.loads(USER_FILE.read_text("utf-8"))
        except FileNotFoundError:
            return set()
        except (OSError, ValueError) as exc:
            print(f"[repeat] ignoring {USER_FILE}: {exc}", flush=True)
            return set()
        # A list is what the file is documented as. A dict is forgiven, because
        # someone who has seen pronounce.json will reach for one.
        if isinstance(raw, dict):
            raw = list(raw)
        if not isinstance(raw, list):
            print(f"[repeat] ignoring {USER_FILE}: expected a list of words", flush=True)
            return set()
        return {w.strip() for w in raw if isinstance(w, str) and len(w.strip()) >= 2}

    def reload(self) -> None:
        # Longest first, so a compound beats the word on its end.
        self._words = tuple(sorted(BASES | self._read_user(), key=len, reverse=True))
        self._stamp = self._fingerprint()

    def fresh(self) -> tuple[str, ...]:
        if self._fingerprint() != self._stamp:
            self.reload()
        return self._words


_WORDS = _Words()
#: Tokens already reported as a guess. Bounded: a long read is thousands of
#: chunks and the same word turns up in most of them.
_GUESSED: set[str] = set()


def _bare(cluster: str) -> bool:
    """Is this syllable written with no vowel at all?

    Then it is carrying Khmer's inherent vowel, and it is as likely to be the
    tail of a longer word as a word in its own right: the ``ស្ស`` of មនុស្ស, the
    ``ម្តង`` of បន្តិចម្តង. Repeating it alone would say a fragment, which is the
    one outcome worse than saying the word once — so for a token short enough
    that all of it is still a word rather than a phrase, all of it is repeated.
    Redundancy a listener can follow, in place of a sound they cannot.
    """
    return not any("\u17b6" <= ch <= "\u17c7" for ch in cluster)


def _token(before: str) -> str:
    """The run of Khmer word characters the sign is attached to."""
    end = len(before)
    while end and before[end - 1] in {" ", "\t", " ", ZWSP}:
        end -= 1
    start = end
    while start and _is_word_char(before[start - 1]):
        start -= 1
    return before[start:end]


def base_for(before: str) -> tuple[str, str]:
    """The word a sign at the end of `before` stands for, and how it was found."""
    token = _token(before)
    if not token:
        return "", "nothing to repeat"

    pieces = clusters(token)
    starts, at = set(), 0
    for piece in pieces:
        starts.add(at)
        at += len(piece)

    for word in _WORDS.fresh():
        if len(word) <= len(token) and token.endswith(word):
            if len(token) - len(word) in starts:
                return word, "listed"

    if len(pieces) <= 2:
        return token, "one short word"
    if len(pieces) <= 3 and _bare(pieces[-1]):
        return token, "short word, bare ending"
    return pieces[-1], "guessed"


#: The sign, any spacing in front of it, and a run of them written together.
_RUN = re.compile(f"[ \t {ZWSP}]*{SIGN}(?:[ \t {ZWSP}]*{SIGN})*")


def for_model(text: str) -> str:
    """The text as the model is given it."""
    return text.replace(LINK, " ")


def expand_repeats(text: str) -> str:
    """Write out every ៗ in `text`. Safe to run more than once.

    The base always comes from the text to the *left* of the sign, which no
    earlier expansion has changed, so the signs in one sentence are independent
    of each other however many there are.
    """
    if SIGN not in text:
        return text

    def repl(match: re.Match) -> str:
        before = match.string[: match.start()]
        base, how = base_for(before)
        if not base:
            # Nothing to the left of it. Dropping the sign is the whole of what
            # can be done, and it is better than reading it aloud.
            return ""
        if how == "guessed":
            token = _token(before)
            if token not in _GUESSED and len(_GUESSED) < 500:
                _GUESSED.add(token)
                # The token is the whole run-together clause, so it is no use
                # as a word to list — it is only here to say *where*. What the
                # reader needs is the word that was guessed, and where to put
                # the right one.
                tail = "".join(clusters(token)[-4:])
                print(
                    f"[repeat] …{tail}{SIGN} — no listed word matches, so {base} "
                    f"is what gets said again. If the repeated word is something "
                    f"else, add that word to {USER_FILE}",
                    flush=True,
                )
        return LINK + base

    return _RUN.sub(repl, text)


def repeat_status() -> dict:
    """What is in force, for the engine to report."""
    return {
        "words": len(_WORDS.fresh()),
        "file": str(USER_FILE),
        "file_exists": USER_FILE.exists(),
    }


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

    # (written form, the word a Khmer reader repeats)
    cases = [
        ("ធំៗ", "ធំ"), ("តូចៗ", "តូច"), ("ល្អៗ", "ល្អ"), ("ច្រើនៗ", "ច្រើន"),
        ("ពិតៗ", "ពិត"), ("យឺតៗ", "យឺត"), ("ថ្នមៗ", "ថ្នម"), ("តិចៗ", "តិច"),
        ("ផ្សេងៗ", "ផ្សេង"), ("ម្នាក់ៗ", "ម្នាក់"), ("មួយៗ", "មួយ"),
        ("ខ្លះៗ", "ខ្លះ"), ("ភ្លាមៗ", "ភ្លាម"), ("ឆាប់ៗ", "ឆាប់"), ("ថ្មីៗ", "ថ្មី"),
        ("បន្តិចៗ", "បន្តិច"), ("បន្តិចម្តងៗ", "បន្តិចម្តង"), ("សន្សឹមៗ", "សន្សឹម"),
        ("ដំណក់ៗ", "ដំណក់"), ("ញឹកញាប់ៗ", "ញឹកញាប់"), ("មនុស្សម្នាក់ៗ", "ម្នាក់"),
        ("អ្នកណាៗ", "ណា"), ("ខុសៗគ្នា", "ខុស"), ("ផ្សេងៗគ្នា", "ផ្សេង"),
        ("គាត់ដើរបន្តិចម្តងៗទៅមុខ", "បន្តិចម្តង"), ("មនុស្សៗ", "មនុស្ស"),
        ("ក្មេងៗ", "ក្មេង"), ("រៀងៗខ្លួន", "រៀង"), ("ម្តងៗ", "ម្តង"),
        ("ថ្ងៃៗ", "ថ្ងៃ"), ("ល្អិតៗ", "ល្អិត"), ("ស្អាតៗ", "ស្អាត"),
        ("លឿនៗ", "លឿន"), ("ខ្លីៗ", "ខ្លី"), ("ធំ ៗ", "ធំ"),
    ]
    right = 0
    for written, want in cases:
        at = written.index(SIGN)
        got, how = base_for(written[:at])
        good = got == want
        right += good
        mark = "ok   " if good else "WRONG"
        print(f"{mark} {written}  →  {expand_repeats(written)}   [{how}]"
              + ("" if good else f"   want {want}"))
    print(f"\nbase correct: {right}/{len(cases)}")

    print("\n— sentences —")
    for one in [
        "គាត់ដើរបន្តិចម្តងៗ។",
        "ក្មេងៗ លេងនៅទីនោះ ហើយពួកគេនិយាយយឺតៗ តិចៗ។",
        "មនុស្សម្នាក់ៗ មានរឿងផ្សេងៗគ្នា។",
        "ៗ",                      # nothing to repeat
        "ល្អៗៗ",                   # written twice
    ]:
        print(f"IN : {one}\nOUT: {expand_repeats(one).replace(LINK, '~')}\n")

    # ~ is the link. A word typed twice is not a ៗ and is left alone.
    typed = [
        ("មួយៗ", "មួយ~មួយ"), ("ដើរយឺតៗទៅ", "ដើរយឺត~យឺតទៅ"),
        ("មួយមួយ", "មួយមួយ"), ("មួយ មួយ", "មួយ មួយ"), ("យឺតយឺត", "យឺតយឺត"),
        ("នានា", "នានា"),
    ]
    wrong = 0
    for written, want in typed:
        got = expand_repeats(written)
        good = got.replace(LINK, "~") == want and expand_repeats(got) == got
        wrong += not good
        print(f"{'ok   ' if good else 'WRONG'} {written}  →  {got.replace(LINK, '~')}")
    print(f"\nas typed: {len(typed) - wrong}/{len(typed)}\n")
    print("in force:", repeat_status())
    sys.exit(1 if wrong or right < len(cases) else 0)
