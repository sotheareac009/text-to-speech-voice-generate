"""
Telling the model where the words are.

Khmer is written without spaces between words inside a phrase. A reader knows
where one word ends because they know the words; a TTS model has to work it
out, and when it guesses wrong the reading is wrong in a way no amount of
pacing or mastering can rescue — it is saying a different word.

Measured on a real nineteen-minute screenplay: 959 Khmer runs, 740 of them
four syllables or longer, and **not one zero-width space in the file**. So the
model was guessing every boundary in the script. Most guesses are right, which
is why it mostly sounds fine; the ones that are wrong sound like a mistake
rather than an accent, because they are.

The reported case: ``សុខលាម្តាយ`` — "Sok says goodbye to his mother" — came out
with លា read as the *donkey* លា rather than the leave-taking one. They are the
same three letters. Nothing about the spelling can tell them apart, so nothing
about a respelling can fix it; what settles it is where the word ends and what
sits either side of it. Marking the boundaries is the fix, and it is also just
correct Khmer typography: U+200B ZERO WIDTH SPACE is the Khmer word separator,
which is why it is invisible and why no other part of this pipeline notices it
(verified: it survives normalisation untouched, is not matched by ``\\s``, is
not removed by ``strip()``, and does not change a syllable count).

Entries are written with ``|`` where a word ends, because an invisible
character is not something anyone can edit with confidence:

    "សុខលាម្តាយ": "សុខ|លា|ម្តាយ"

**Why there is no general word list.** The obvious next idea is to list words
and mark their boundaries everywhere they appear. It cannot be done safely by
substring: លា is also the first half of លាក់ ("to hide"), which occurs in this
very screenplay, and a boundary inside it would break a word that was right.
Real Khmer segmentation needs a dictionary and longest-match parsing, and no
such library is installed here. So entries match a whole written form, exactly
and literally — predictable, and incapable of damaging a phrase nobody listed.

Your own entries live outside the repo, in the data directory next to the
takes, so they survive an update:

    <data>/pronounce.json      {"សុខលាម្តាយ": "សុខ|លា|ម្តាយ"}

That file is re-read whenever it changes, so an entry takes effect on the next
sentence spoken — no restart.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

from khmer_normalize import normalize_for_speech

#: The Khmer word separator. Invisible, and the correct character for the job.
ZWSP = "​"

#: Where a word ends, as written in an entry. Never occurs in Khmer text.
BOUNDARY = "|"

DATA_DIR = Path(os.environ.get("VOICE_DATA_DIR", Path(__file__).parent / "data"))
USER_FILE = DATA_DIR / "pronounce.json"

#: Shipped entries. Deliberately only what has actually been heard to be
#: wrong: a guess added here is a guess applied to every read.
DEFAULTS: dict[str, str] = {
    # "Sok takes leave of his mother" — លា was read as the animal.
    "សុខលាម្តាយ": "សុខ|លា|ម្តាយ",
}


def _split_value(value: str) -> str:
    """Turn an entry's `|` marks into real word separators."""
    parts = [p for p in value.split(BOUNDARY) if p]
    return ZWSP.join(parts)


class Lexicon:
    """The entries in force, reloaded when the user's file changes.

    Holds a compiled pattern rather than looping over the entries per call: a
    ten-minute read is a hundred and thirty chunks and the table is consulted
    for every one of them.
    """

    def __init__(self) -> None:
        self._stamp: tuple[float, int] | None = None
        self._table: dict[str, str] = {}
        self._pattern: re.Pattern | None = None
        self.reload()

    def _read_user(self) -> dict[str, str]:
        try:
            raw = json.loads(USER_FILE.read_text("utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as exc:
            print(f"[pronounce] ignoring {USER_FILE}: {exc}", flush=True)
            return {}
        if not isinstance(raw, dict):
            print(f"[pronounce] ignoring {USER_FILE}: expected an object", flush=True)
            return {}
        return {
            str(k): str(v)
            for k, v in raw.items()
            if isinstance(k, str) and isinstance(v, str) and k
        }

    def _fingerprint(self) -> tuple[float, int] | None:
        try:
            info = USER_FILE.stat()
        except OSError:
            return None
        return (info.st_mtime, info.st_size)

    def reload(self) -> None:
        entries = {**DEFAULTS, **self._read_user()}
        self._table = {key: _split_value(value) for key, value in entries.items()}
        # Longest first, so a listed phrase beats a listed word inside it.
        keys = sorted(self._table, key=len, reverse=True)
        self._pattern = (
            re.compile("|".join(re.escape(k) for k in keys)) if keys else None
        )
        self._stamp = self._fingerprint()

    def fresh(self) -> None:
        """Re-read the user's file if it has changed since last time."""
        if self._fingerprint() != self._stamp:
            self.reload()

    def apply(self, text: str) -> str:
        self.fresh()
        if not text or self._pattern is None:
            return text
        # One left-to-right pass, so a replacement can never be rewritten by
        # another entry matching inside what was just put down.
        return self._pattern.sub(lambda m: self._table[m.group(0)], text)

    @property
    def entries(self) -> dict[str, str]:
        return dict(self._table)


_LEXICON = Lexicon()


def pronounce(text: str) -> str:
    """Apply the pronunciation entries to already-normalised text."""
    return _LEXICON.apply(text)


def speakable(text: str) -> str:
    """Everything done to text before the model sees it.

    Normalisation first — numbers become words, symbols get spelled out — then
    the pronunciation entries, so an entry can match the text as it will
    actually be said rather than as it was typed.
    """
    return pronounce(normalize_for_speech(text))


def lexicon_status() -> dict:
    """What is in force, for the engine to report."""
    _LEXICON.fresh()
    return {
        "entries": len(_LEXICON.entries),
        "file": str(USER_FILE),
        "file_exists": USER_FILE.exists(),
    }


if __name__ == "__main__":
    checks = [
        # The reported case.
        "ព្រឹកស្អែកឡើង មុនថ្ងៃរះ សុខលាម្តាយ និងប្អូនស្រីដែលកំពុងដេកឈឺ",
        # Must be left alone: លា is the start of លាក់, a different word.
        "ដោយលាក់អាថ៌កំបាំងរបស់គ្រូយ៉ាងជ្រៅនៅក្នុងចិត្ត។",
        # Normalisation still runs underneath.
        "ឆ្នាំ1968 សុខលាម្តាយ",
    ]
    for one in checks:
        out = speakable(one)
        print("IN :", one)
        print("OUT:", out.replace(ZWSP, "·"), f"  [{out.count(ZWSP)} boundaries marked]")
        print()
    print("in force:", lexicon_status())
