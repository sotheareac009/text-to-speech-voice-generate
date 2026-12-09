"""
Khmer text normalisation for text-to-speech.

TTS models read characters, not maths — they cannot turn "2026" into
"ពីរពាន់ម្ភៃប្រាំមួយ". Any digits left in the text get mumbled or skipped, which
is why raw news text only comes out partly correct. This module rewrites the
text the way a Khmer speaker would actually say it, before it reaches the model.

Handles: Khmer digits (០-៩) and Arabic digits (0-9), large numbers, ordinals
(ទី12 → ទីដប់ពីរ), years, percentages, currency and decimals. And the
repetition sign ៗ, which stands in for a word the reader is to say twice and
which the model cannot read at all — see `khmer_repeat.py`.

Mixed Khmer/English is normalised run by run, which matters more than it
sounds. Khmer UI copy is full of English product words — "ជ្រើសរើសយក Food &
Drink រួចចុច Button Create my store" — and rewriting a *whole* mixed string as
Khmer turned "Save 50% today" into "Save ហាសិបភាគរយ today": an English
sentence with a Khmer number read out in the middle of it. Each run is now
normalised in its own language, and English shorthand ("&", "u") is spelled
out, because the model mumbles bare symbols and single letters.

    from khmer_normalize import normalize_for_speech
    normalize_for_speech("ថ្ងៃទី12 ខែឧសភា ឆ្នាំ2026")
    # 'ថ្ងៃទីដប់ពីរ ខែឧសភា ឆ្នាំពីរពាន់ម្ភៃប្រាំមួយ'
    normalize_for_speech("ជ្រើសរើសយក Food & Drink")
    # 'ជ្រើសរើសយក Food and Drink'
    normalize_for_speech("គាត់ដើរបន្តិចម្តងៗ។")
    # 'គាត់ដើរបន្តិចម្តង បន្តិចម្តង។'
"""

from __future__ import annotations

import re

from khmer_repeat import expand_repeats

# ── Khmer number vocabulary ──────────────────────────────────────────────────
KHMER_DIGITS = "០១២៣៤៥៦៧៨៩"

# 0–9. Note 6–9 are built base-5 ("five-one", "five-two", …), as Khmer does.
ONES = [
    "សូន្យ", "មួយ", "ពីរ", "បី", "បួន",
    "ប្រាំ", "ប្រាំមួយ", "ប្រាំពីរ", "ប្រាំបី", "ប្រាំបួន",
]

# Multiples of ten. 30–90 are a separate borrowed set, not built from ONES.
TENS = {
    1: "ដប់", 2: "ម្ភៃ", 3: "សាមសិប", 4: "សែសិប", 5: "ហាសិប",
    6: "ហុកសិប", 7: "ចិតសិប", 8: "ប៉ែតសិប", 9: "កៅសិប",
}

# Khmer counts in single units (ម៉ឺន = 10,000), not Western 3-digit groups.
SCALES = [
    (1_000_000_000, "ប៊ីលាន"),
    (1_000_000, "លាន"),
    (100_000, "សែន"),
    (10_000, "ម៉ឺន"),
    (1_000, "ពាន់"),
    (100, "រយ"),
]

UNITS = {"%": "ភាគរយ", "$": "ដុល្លារ", "៛": "រៀល", "°": "អង្សា"}

# ── English runs ─────────────────────────────────────────────────────────────
# Symbols and shorthand the model skips or mumbles. Deliberately short: only
# things with a single unambiguous reading. Digits are left alone — English
# digits are read correctly, and rewriting them is what broke mixed text.
_EN_SYMBOLS = {
    "&": " and ",
    "@": " at ",
    "+": " plus ",
    "=": " equals ",
    "%": " percent ",
}
_EN_WORDS = {
    "u": "you", "ur": "your", "pls": "please", "plz": "please",
    "thx": "thanks", "ty": "thank you", "b4": "before", "ok": "okay",
}
#: "$20" reads as "20 dollars" in English — the opposite order to Khmer.
_EN_CURRENCY = re.compile(r"\$\s*([0-9][0-9,.]*)")

#: Written in capitals and genuinely said one letter at a time.
#:
#: Capitals are how a reader is told "these are initials", and the model obeys:
#: a Khmer lesson that wrote `Comment YES ឬ NO មក។` came back saying *Y-E-S*
#: and *N-O*, letter by letter, in the middle of a Khmer sentence. Nothing in
#: this pipeline put those letters apart — the text reaches the model exactly
#: as typed — so the only thing to change is the shape of the word.
#:
#: Which means the list below is the real decision: everything in it keeps its
#: capitals and gets spelled, and every other capitalised word is handed over
#: as an ordinary word instead. Only initialisms people actually say as letters
#: belong here; an acronym said as a word (PAN, LAN, NASA) does not.
_INITIALISMS = {
    "TV", "API", "URL", "HTTP", "HTTPS", "HTML", "CSS", "JS", "SQL", "JSON",
    "PDF", "USB", "GPS", "CPU", "GPU", "RAM", "SSD", "SMS", "DNS", "VPN",
    "IP", "ID", "AI", "UI", "UX", "FAQ", "CEO", "CTO", "DIY", "PC", "OS",
    "IT", "SIM", "ATM", "PIN", "LED", "USA", "UK", "EU", "AM", "PM", "QR",
}

#: A word has to have one of these to be a word rather than a run of initials.
_VOWEL = re.compile(r"[AEIOUY]")

#: Khmer abbreviations written with dots, and the words they stand for.
#:
#: `គ.ម` is how Khmer writes "km", and the model read a video's narration as
#: just *គ* — the first letter and nothing after it. The dot is why: Khmer
#: ends a sentence with ។, never with a full stop, so a full stop inside Khmer
#: is always part of something, but the chunker counted it as a sentence end
#: and cut `គ.ម` into `គ.` and `ម`. The first became the tail of one chunk and
#: the second a chunk one character long.
#:
#: Expanding them here fixes both halves at once: the model is given the word
#: a reader actually says, and the dot that caused the cut is gone before
#: anything downstream sees it. Longest first, so `អ.ស.ប` is matched before
#: the `ស.ប` inside it.
#:
#: Only abbreviations whose expansion is not in doubt belong here. Anything
#: else — a company's initials, a local shorthand — is a line in
#: `pronounce.json`, which is read after this and needs no code change.
_KH_ABBREVIATIONS: dict[str, str] = {
    "អ.ស.ប": "អង្គការសហប្រជាជាតិ",   # the United Nations
    "គ.ម": "គីឡូម៉ែត្រ",                # kilometre
    "ស.ម": "សង់ទីម៉ែត្រ",               # centimetre
    "ម.ម": "មិល្លីម៉ែត្រ",               # millimetre
    "គ.ក": "គីឡូក្រាម",                 # kilogram
    "ព.ស": "ពុទ្ធសករាជ",                # Buddhist era
    "គ.ស": "គ្រិស្តសករាជ",              # Christian era
    "ឧ.": "ឧទាហរណ៍",                   # for example
}

#: Built once, longest key first, so a shorter abbreviation cannot eat the
#: start of a longer one.
_KH_ABBREVIATION_RE = re.compile(
    "|".join(re.escape(k) for k in sorted(_KH_ABBREVIATIONS, key=len, reverse=True))
)


def _as_word(token: str) -> str:
    """Capitals the model should read as a word, written as a word.

    Left alone: anything in `_INITIALISMS`, anything with no vowel in it at
    all (SMS, HTML — nobody says those as words), and anything that is not
    entirely capitals, which covers every ordinary English word already.
    """
    if len(token) < 2 or not token.isupper() or not token.isalpha():
        return token
    if token in _INITIALISMS or not _VOWEL.search(token):
        return token
    return token.capitalize()


def _below_hundred(n: int) -> str:
    if n < 10:
        return ONES[n]
    tens, ones = divmod(n, 10)
    return TENS[tens] + (ONES[ones] if ones else "")


def number_to_khmer(n: int) -> str:
    """Write an integer the way it is spoken in Khmer."""
    if n < 0:
        return "ដក" + number_to_khmer(-n)
    if n < 100:
        return _below_hundred(n)

    for value, word in SCALES:
        if n >= value:
            count, remainder = divmod(n, value)
            head = number_to_khmer(count) + word
            return head + (number_to_khmer(remainder) if remainder else "")
    return ONES[n]  # unreachable


def _digits_to_int(text: str) -> int:
    """Accept Khmer or Arabic digits."""
    out = []
    for ch in text:
        if ch in KHMER_DIGITS:
            out.append(str(KHMER_DIGITS.index(ch)))
        elif ch.isdigit():
            out.append(ch)
    return int("".join(out)) if out else 0


def _spell_number(raw: str) -> str:
    """Turn one numeric token (may contain , . digits) into Khmer words."""
    raw = raw.replace(",", "")
    if "." in raw:
        whole, _, frac = raw.partition(".")
        spoken = number_to_khmer(_digits_to_int(whole)) + "ចុច"
        # decimals are read digit by digit
        spoken += "".join(ONES[_digits_to_int(d)] for d in frac if d.strip())
        return spoken
    return number_to_khmer(_digits_to_int(raw))


# Any run of Khmer or Arabic digits, optionally with thousands separators/decimals
_NUMBER = re.compile(r"[0-9០-៩][0-9០-៩,.]*")


def has_khmer(text: str) -> bool:
    """True if the text contains Khmer script, so we only apply Khmer number
    words to Khmer text (an English sentence must keep its own numbers)."""
    return any("ក" <= ch <= "៿" for ch in text)


def _is_khmer_letter(ch: str) -> bool:
    return "ក" <= ch <= "៿"


def _is_latin_letter(ch: str) -> bool:
    return ("a" <= ch <= "z") or ("A" <= ch <= "Z")


def split_scripts(text: str) -> list[tuple[bool, str]]:
    """Break text into runs of [(is_khmer, segment), ...].

    Digits, spaces, punctuation and symbols carry no script of their own, so
    each joins the run it sits in — the script of the nearest letter before it,
    or of the first letter in the text when it comes first. That is what keeps
    "50%" Khmer in "តម្លៃ 50%" and English in "Save 50% today".
    """
    if not text:
        return []

    first = next(
        (_is_khmer_letter(c) for c in text if _is_khmer_letter(c) or _is_latin_letter(c)),
        None,
    )
    if first is None:
        return [(True, text)]        # no letters at all, so script is moot

    runs: list[tuple[bool, str]] = []
    current, buffer = first, []
    for ch in text:
        if _is_khmer_letter(ch) or _is_latin_letter(ch):
            script = _is_khmer_letter(ch)
            if script != current and buffer:
                runs.append((current, "".join(buffer)))
                buffer = []
            current = script
        buffer.append(ch)
    if buffer:
        runs.append((current, "".join(buffer)))
    return runs


def _tidy(text: str) -> str:
    """Collapse whitespace, and never leave a space before punctuation. The
    khan (។) stays put: it is what makes the model pause."""
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    text = re.sub(r"\s+([។៕,.?!])", r"\1", text)
    return text.strip()


def normalize_khmer(text: str) -> str:
    """Rewrite one Khmer run the way a Khmer speaker would say it."""
    if not text:
        return text

    # The repeated word written out, before anything else looks at the text:
    # everything downstream — the chunker, the syllable count, the captions —
    # should be reading the words that will actually be spoken.
    text = expand_repeats(text)

    # Dotted abbreviations, before anything counts a full stop as punctuation:
    # គ.ម → គីឡូម៉ែត្រ. See `_KH_ABBREVIATIONS`.
    text = _KH_ABBREVIATION_RE.sub(lambda m: _KH_ABBREVIATIONS[m.group(0)], text)

    # Units attached to a number: 50% → ហាសិបភាគរយ
    for symbol, word in UNITS.items():
        text = text.replace(symbol, word)

    def repl(match: re.Match) -> str:
        token = match.group(0).rstrip(".,")
        trailing = match.group(0)[len(token):]
        return _spell_number(token) + trailing

    return _tidy(_NUMBER.sub(repl, text))


def normalize_english(text: str) -> str:
    """Spell out the symbols and shorthand an English run hides.

    Digits stay digits: the model reads English numbers correctly on its own.
    """
    if not text:
        return text

    text = _EN_CURRENCY.sub(lambda m: f" {m.group(1)} dollars ", text)
    for symbol, word in _EN_SYMBOLS.items():
        text = text.replace(symbol, word)

    def word_repl(match: re.Match) -> str:
        word = match.group(0)
        whole = match.string
        before = whole[match.start() - 1] if match.start() else ""
        after = whole[match.end()] if match.end() < len(whole) else ""
        then = whole[match.end() + 1] if match.end() + 1 < len(whole) else ""
        # A single letter between dots is one letter of an initialism, not a
        # word: "U.S.A." must not come out as "You.S.A.". A dot that ends the
        # sentence instead ("I love u.") leaves the shorthand alone to work,
        # which is why the character after the dot has to be a letter.
        dotted = before == "." or (after == "." and then.isalpha())
        if dotted:
            return word
        spelled = _EN_WORDS.get(word.lower())
        if spelled is None:
            # Not shorthand, so the only question left is whether its capitals
            # are telling the model to spell it out. See `_as_word`.
            return _as_word(word)
        return spelled.capitalize() if word[0].isupper() else spelled

    return _tidy(re.sub(r"[A-Za-z0-9]+", word_repl, text))


def normalize_for_speech(text: str) -> str:
    """Normalise text of any script mix, each run in its own language."""
    if not text:
        return text
    parts = [
        normalize_khmer(segment) if is_khmer else normalize_english(segment)
        for is_khmer, segment in split_scripts(text)
    ]
    return _tidy(" ".join(part for part in parts if part))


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

    samples = [
        # Invented on purpose: these samples are printed, and a self-test log
        # is not the place for real copy. What it has to keep is the shape —
        # a day and a year in Latin digits, the double space, an ordinal in
        # Khmer digits, and a long Khmer run around them.
        "កម្មវិធីបណ្តុះបណ្តាលជំនាញកុំព្យូទ័រ នឹងចាប់ផ្តើមនៅព្រឹកថ្ងៃទី12 ខែឧសភា "
        "ឆ្នាំ2026  ហើយនេះជាការបើកវគ្គសិក្សាលើកទី១១ សម្រាប់សិស្សនៅសាលាក្នុងស្រុក។",
        "ថ្ងៃទី1 ខែមករា ឆ្នាំ2000",
        "តម្លៃ 1,250 ដុល្លារ និង 50% នៃចំណូល",
    ]
    samples += [
        "ចំណែងកន្លែង What do u sell? ជ្រើសរើសយក Food & Drink រួចចុច Button Create my store ជាការស្រេច",
        "Save 50% today ជាការស្រេច",
        "តម្លៃ 50% និង Costs $20 only",
    ]
    samples += [
        "គាត់ដើរបន្តិចម្តងៗ។",
        "ក្មេងៗ និយាយយឺតៗ នៅថ្ងៃទី12 ខែឧសភា",
    ]
    for s in samples:
        print("IN :", s)
        print("OUT:", normalize_for_speech(s))
        print()
    for n in [0, 5, 7, 10, 11, 12, 20, 26, 45, 99, 100, 111, 1000, 2026, 10000, 100000, 1000000]:
        print(f"{n:>9} -> {number_to_khmer(n)}")

    # Capitals: a word, or initials? The model reads capitals as initials, so
    # the ones that are words have to stop being written as capitals. These
    # are checked rather than printed, because the only way to notice the
    # failure in the output is to listen to a finished video.
    said_as_words = [
        ("Comment YES ឬ NO មក។", "Comment Yes ឬ No មក។"),
        ("ចម្លើយគឺ YES។", "ចម្លើយគឺ Yes។"),
        ("វាជា Network តូចមួយហៅថា PAN។", "វាជា Network តូចមួយហៅថា Pan។"),
        ("PAN នៅជុំវិញខ្លួនអ្នក LAN នៅក្នុងផ្ទះ", "Pan នៅជុំវិញខ្លួនអ្នក Lan នៅក្នុងផ្ទះ"),
    ]
    said_as_letters = [
        "ទូរស័ព្ទ Laptop និង Smart TV។",   # TV: initials, and people say them
        "មើល API និង URL",                  # likewise
        "ផ្ញើ SMS",                         # no vowel, so no word to say
        "HTML និង CSS",
        "Open the Laptop and press Start",  # ordinary English, already fine
        "YouTube is a Network",
    ]
    for typed, spoken in said_as_words:
        got = normalize_for_speech(typed)
        assert got == spoken, f"{typed!r} -> {got!r}, wanted {spoken!r}"
    for typed in said_as_letters:
        got = normalize_for_speech(typed)
        assert got == typed, f"{typed!r} should be untouched, got {got!r}"
    assert _as_word("I") == "I" and _as_word("A") == "A"
    assert normalize_for_speech("ចុច OK") == "ចុច Okay"
    print(f"capitals: {len(said_as_words) + len(said_as_letters) + 3} checks pass")

    # Khmer abbreviations written with dots. `គ.ម` is "km"; the model said
    # only *គ*, because the dot was being read as the end of a sentence.
    abbreviated = [
        ("ចម្ងាយ 314 គ.ម", "ចម្ងាយ បីរយដប់បួន គីឡូម៉ែត្រ"),
        ("ទម្ងន់ 10 គ.ក", "ទម្ងន់ ដប់ គីឡូក្រាម"),
        ("កម្ពស់ 5 ស.ម និង 3 ម.ម", "កម្ពស់ ប្រាំ សង់ទីម៉ែត្រ និង បី មិល្លីម៉ែត្រ"),
        ("ឆ្នាំ 2026 គ.ស", "ឆ្នាំ ពីរពាន់ម្ភៃប្រាំមួយ គ្រិស្តសករាជ"),
        ("អ.ស.ប បានប្រកាស", "អង្គការសហប្រជាជាតិ បានប្រកាស"),
    ]
    for typed, spoken in abbreviated:
        got = normalize_for_speech(typed)
        assert got == spoken, f"{typed!r} -> {got!r}, wanted {spoken!r}"
    # The longest match wins, or អ.ស.ប would be eaten by the ស.ប inside it.
    assert "សង់ទីម៉ែត្រ" not in normalize_for_speech("អ.ស.ប")
    # A letter inside an initialism is a letter, not shorthand for a word.
    assert normalize_for_speech("U.S.A. is big") == "U.S.A. is big"
    # But a full stop that ends the sentence leaves the shorthand working.
    assert normalize_for_speech("I love u.") == "I love you."
    print(f"abbreviations: {len(abbreviated) + 3} checks pass")
