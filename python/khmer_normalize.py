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
from typing import NamedTuple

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
    # ── Programming, networking and deployment ────────────────────────────
    #
    # Only the ones with a vowel in them need listing. A run of capitals with
    # no vowel is already spelled out by `_VOWEL`, which is why TCP, SSH, SSL,
    # TLS, JWT, XML, SDK, DHCP, CDN, GCP, VPS, VPC, DB, VM, CSV, RSS, SMTP,
    # SNMP, NTP, FTP, SFTP, ICMP, BGP, OSPF, TTL, TLD, FQDN, HSTS, CSRF, XSS,
    # MVC, MVP, TDD, BDD, JDK, JVM, PHP, CSS, HDD, QPS, RPS and CD have never
    # needed an entry and are not given one now.
    #
    # What is here is the other case: a vowel made the shape of a word, so the
    # letters were being title-cased into something nobody says — "Udp",
    # "Cli", "Aws", "Ide", "Orm", "Uuid", "Ssid". In a lesson that is not a
    # mispronunciation, it is a different word, and a learner has no way to
    # know it was ever an initialism.
    #
    # **What is deliberately left out matters as much.** An acronym people say
    # as a word must stay a word, and plenty of the most technical ones are:
    # LAN, WAN, PAN, VLAN, NAT, MAC, NIC, RAID, SAN, NAS, CORS, REST, CRUD,
    # SOAP, YAML, JSON-as-"Jason", DOM, DRY, ASCII, CIDR, IMAP, LDAP, RADIUS,
    # WAF, RBAC, OAuth, MIME, WASM, YARN, ISO, BIOS, UEFI, ARM, RISC, ASIC,
    # SATA, SOC, IANA, ICANN, CNAME, ARP, OOM and IOPS. None of them belongs
    # in this set, and adding one would break a word that is read correctly
    # today.
    "UDP", "CLI", "CI", "QA", "AWS", "IDE", "ORM", "SSO", "IAM", "SRE",
    # Networking
    "URI", "ISP", "SSID", "MTU", "ACL", "OTP", "PKI", "EOL",
    # Programming
    "OOP", "AST", "UUID", "JRE", "ABI", "SPA", "PWA", "DTO", "EOF",
    "UID", "GID", "PID",
    # Deployment, and what a service level is measured in
    "SLA", "SLO", "SLI", "MFA", "ETL", "ASG", "ERP", "RCE", "CVE", "TPU",
    # The cloud services named by their initials
    "ECS", "EKS", "EBS", "EFS", "ECR", "ELB", "ALB", "GKE", "AKS",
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


# ── Units written short ──────────────────────────────────────────────────────
#: Short forms the model spells out, and the word a reader says instead.
#:
#: `MB` is two capitals with no vowel between them, so `_as_word` leaves it
#: alone and the model does what capitals tell it to do: it says *em bee*, in
#: the middle of a Khmer sentence about file sizes. A lesson on storage then
#: has no spoken word for its own subject. Nothing downstream can mend it —
#: by then it is two letters of audio — so the word goes in before the model
#: ever sees the text.
#:
#: Each entry carries both languages, because a unit is said in the language
#: of the sentence around it and the letters it is written with are no guide
#: to that: `MB` in a Khmer sentence is មេកាបៃ. That is also why this runs
#: before the text is cut into script runs — `MB` is a Latin run of its own,
#: however Khmer the sentence holding it is.
#:
#: What is deliberately *not* here:
#:
#: * `Mb`, `Gb`, `Kb` — a lower-case b is a bit and a capital B is a byte,
#:   which is a distinction a networking lesson is often about, and a typist's
#:   casing is not good enough evidence of which they meant. The spellings
#:   that do carry it — `Mbps`, `Mb/s`, `MB/s` — are listed, and the bare
#:   mixed-case pair is left as letters rather than guessed at.
#: * `m`, `g`, `s`, `b` — a single letter is never safely a unit.
#:
#: An entry whose Khmer reading sounds wrong does not need a code change: the
#: expansion happens before `pronounce.py`, so a line in `pronounce.json`
#: mapping the Khmer word to a better spelling fixes it on the next sentence.
class Unit(NamedTuple):
    """How one short form is said, in each language that may be saying it."""

    khmer: str
    english: str
    #: The English plural, where "5 megabyte" would be wrong. Khmer has none.
    plural: str = ""
    #: Expanded on its own, or only with a number beside it. `ms` is
    #: milliseconds after a number and "Ms." in front of a surname; the
    #: capitalised data units need no number, because a card comparing KB
    #: with MB writes neither of them next to one.
    bare: bool = True

    def said(self, khmer: bool, count: str) -> str:
        if khmer:
            return self.khmer
        if not self.plural or count in ("", "1", "1.0"):
            return self.english
        return self.plural


_UNITS: dict[str, Unit] = {
    # Size and storage.
    "KB": Unit("គីឡូបៃ", "kilobyte", "kilobytes"),
    "MB": Unit("មេកាបៃ", "megabyte", "megabytes"),
    "GB": Unit("ជីកាបៃ", "gigabyte", "gigabytes"),
    "TB": Unit("តេរាបៃ", "terabyte", "terabytes"),
    # Speed. Bits, not bytes — kept apart from the row above on purpose.
    "Kbps": Unit("គីឡូប៊ីត ក្នុងមួយវិនាទី", "kilobits per second"),
    "Mbps": Unit("មេកាប៊ីត ក្នុងមួយវិនាទី", "megabits per second"),
    "Gbps": Unit("ជីកាប៊ីត ក្នុងមួយវិនាទី", "gigabits per second"),
    "Kb/s": Unit("គីឡូប៊ីត ក្នុងមួយវិនាទី", "kilobits per second"),
    "Mb/s": Unit("មេកាប៊ីត ក្នុងមួយវិនាទី", "megabits per second"),
    "Gb/s": Unit("ជីកាប៊ីត ក្នុងមួយវិនាទី", "gigabits per second"),
    "KB/s": Unit("គីឡូបៃ ក្នុងមួយវិនាទី", "kilobytes per second"),
    "MB/s": Unit("មេកាបៃ ក្នុងមួយវិនាទី", "megabytes per second"),
    "GB/s": Unit("ជីកាបៃ ក្នុងមួយវិនាទី", "gigabytes per second"),
    # Frequency: a WiFi band, and a processor's speed.
    "kHz": Unit("គីឡូហឺត", "kilohertz"),
    "MHz": Unit("មេកាហឺត", "megahertz"),
    "GHz": Unit("ជីកាហឺត", "gigahertz"),
    "Hz": Unit("ហឺត", "hertz", bare=False),
    # Time. Latency is measured in these, and a lesson on it says the word.
    "ms": Unit("មិល្លីវិនាទី", "millisecond", "milliseconds", bare=False),
    # The metric units, whose dotted Khmer spellings are in
    # `_KH_ABBREVIATIONS` above — these are the same units written in Latin.
    "km": Unit("គីឡូម៉ែត្រ", "kilometre", "kilometres", bare=False),
    "cm": Unit("សង់ទីម៉ែត្រ", "centimetre", "centimetres", bare=False),
    "mm": Unit("មិល្លីម៉ែត្រ", "millimetre", "millimetres", bare=False),
    "kg": Unit("គីឡូក្រាម", "kilogram", "kilograms", bare=False),
}

#: "5mb" is typed as often as "5 MB", and no casing of those four means
#: anything else, so the lower-case spellings read the same. Nothing that
#: carries the bit/byte distinction is folded this way: there the capital is
#: the only thing telling the two apart.
for _abbr in ("KB", "MB", "GB", "TB", "Kbps", "Mbps", "Gbps"):
    _UNITS.setdefault(_abbr.lower(), _UNITS[_abbr])

#: A unit, with the number in front of it when there is one.
#:
#: The left guard lets "5MB" through and keeps the "MB" out of a word like
#: "AMB"; the right one keeps "MBs" and "GBit" out. Longest key first, so
#: "MB/s" is matched before the "MB" inside it and "Mbps" before "ms" could
#: ever reach it.
_UNIT_RE = re.compile(
    r"(?<![A-Za-z])(?:(?P<n>[0-9០-៩][0-9០-៩,.]*)\s*)?"
    r"(?P<u>"
    + "|".join(re.escape(k) for k in sorted(_UNITS, key=len, reverse=True))
    + r")(?![A-Za-z0-9])"
)


def expand_units(text: str, khmer: bool) -> str:
    """Short units written out as the words they stand for. See `_UNITS`."""
    if not text:
        return text

    def repl(match: re.Match) -> str:
        unit = _UNITS[match.group("u")]
        count = match.group("n") or ""
        # No number beside it, and not a form that is safe on its own.
        if not count and not unit.bare:
            return match.group(0)
        word = unit.said(khmer, count)
        return f"{count} {word}" if count else word

    return _UNIT_RE.sub(repl, text)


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


#: The Khmer word for a decimal point, and the one place it belongs.
#:
#: "1.5" is a Khmer number and ចុច is how a Khmer speaker reads its point —
#: "មួយចុចប្រាំ", one point five. Nothing technical about it.
DOT = "ចុច"

#: The dot inside a technical name, which is an English word even in Khmer.
#:
#: ".com" is not a decimal point with a word after it, it is a keyword, and
#: the keyword is "dot com". Reported from a lesson on domain names, where
#: ចុច was both wrong and confusing: a learner being taught to read a domain
#: has to hear the thing they will type and hear other people say. The same
#: goes for the dots of an address and a version — "192 dot 168 dot 0 dot
#: 123", ".co.kh", "docker-compose dot yml".
#:
#: It is written as the Latin word so the model says it in English, the way
#: it already says "router", "packet" and "google" inside a Khmer sentence.
DOT_EN = "dot"


def _spell_number(raw: str) -> str:
    """Turn one numeric token (may contain , . digits) into Khmer words.

    Three shapes, not two. A decimal has one dot and a fraction read digit by
    digit; an address or a version has two or more and every part is a number
    of its own, the way anyone reads 192.168.0.123 out loud: "192 dot 168 dot
    zero dot 123".

    The third shape used to fall through the second and come out as nonsense.
    `partition` splits on the *first* dot only, so "192.168.0.123" left
    "168.0.123" as the fraction, and the loop that reads a fraction digit by
    digit called `_digits_to_int` on each character including the dots. That
    function returns 0 for a string with no digits in it, and `ONES[0]` is
    "zero" — so every dot after the first was spoken as the word zero.

        192.168.0.123 -> one hundred ninety-two DOT one six eight ZERO ZERO
                         ZERO one two three

    Reported from a finished lesson, where it is worse than wrong: a learner
    being taught to read an IP address was read a different address. Versions
    were hit too (1.2.3 came out as "one dot two zero three") and so was every
    octet that is genuinely 0, which is most of them.
    """
    raw = raw.replace(",", "")
    parts = raw.split(".")
    if len(parts) > 2:
        # An address or a version: each part is its own number, and the dots
        # between them are the technical word, not a decimal point.
        return f" {DOT_EN} ".join(
            number_to_khmer(_digits_to_int(p)) for p in parts if p != ""
        )
    if len(parts) == 2 and parts[1]:
        whole, frac = parts
        # A decimal, read digit by digit after the point. Only digits: anything
        # else here is punctuation that the token picked up, and feeding it to
        # `_digits_to_int` is what produced the spoken zeroes.
        return number_to_khmer(_digits_to_int(whole)) + DOT + "".join(
            ONES[int(d)] for d in frac if d.isdigit()
        )
    return number_to_khmer(_digits_to_int(raw))


# Any run of Khmer or Arabic digits, optionally with thousands separators/decimals
_NUMBER = re.compile(r"[0-9០-៩][0-9០-៩,.]*")

#: The suffixes a dot belongs to, rather than a sentence.
#:
#: Reported from a finished lesson: ".com" was read as "com", and the Khmer
#: word in front of it came out wrong as well. One fault, two symptoms. The
#: script splitter leaves a leading dot on the end of the Khmer run it follows
#: — "កន្ទុយ .com" splits into "កន្ទុយ ." and "com" — so the model reads a
#: full stop, drops it, and ends the sentence early on the word before it.
#: This is the same fault `_KH_ABBREVIATIONS` was written for: "the dot was
#: being read as the end of a sentence".
#:
#: A reader says "dot com", in English, inside a Khmer sentence — so that is
#: what is written. The dot stops being punctuation, the Khmer word in front
#: of it stops being the end of a sentence, and "example.com" is said the way
#: it is read and typed: "example dot com". See `DOT_EN`.
#:
#: Both halves of the list are things people read aloud as a suffix. The top
#: names a site, the bottom names a file, and a lesson about deployment says
#: both in the same breath — "push it to example.com, the config is in
#: docker-compose.yml". A dot in front of anything *not* listed here is left
#: alone, because it is far more likely to be the end of a sentence than a
#: suffix nobody has heard of.
_SUFFIXES = (
    # Sites
    "com org net io dev app co kh edu gov mil int info biz me ai xyz cloud "
    "tech online site store shop blog news tv uk us asia eu jp cn in sg th "
    "vn kr au ca de fr pro name"
    " "
    # Files
    "json yaml yml env ts tsx js jsx py go rs rb java php html htm css scss "
    "md txt csv xml sql log lock toml ini conf cfg pdf png jpg jpeg gif svg "
    "webp mp3 mp4 wav zip tar gz exe dll iso bat ps1"
).split()

#: Longest first, so ".jpeg" is not matched as ".jpg" would never be, and
#: ".yaml" wins over nothing at all. The guard on the end stops ".com"
#: matching the start of ".community".
_SUFFIX_RE = re.compile(
    r"\.(" + "|".join(sorted(set(_SUFFIXES), key=len, reverse=True)) + r")(?![A-Za-z0-9])",
    re.IGNORECASE,
)

#: A number standing on its own, with no letter glued to either end.
#:
#: Used on a Khmer line *before* the scripts are split, because the split sends
#: every Latin run to the English normaliser and the English normaliser leaves
#: numbers as digits — correctly, since an English sentence is read by an
#: English voice that knows what to do with them.
#:
#: A Khmer line is not read by an English voice. One Khmer voice reads the
#: whole of it, and a digit has no pronunciation of its own, so "port 8080" and
#: "version 1.2.3" reached the model as digits purely because the word next to
#: them happened to be Latin. "លេខ 1.2.3" was read properly; "version 1.2.3"
#: was not, in the same sentence.
#:
#: The guard on both ends is what keeps this from touching a name that has a
#: digit inside it: S3, EC2, IPv4, H2O, Web3, v18.20.1 all have a letter
#: against the digits and are left exactly as typed, for the model to say as
#: the names they are. A dot counts as a letter for that purpose, or the tail
#: of a version would be picked up after its head was skipped: "v18.20.1" came
#: out as "v18. twenty dot one", which is worse than leaving it alone.
_LONE_NUMBER = re.compile(r"(?<![0-9A-Za-z.០-៩])[0-9][0-9,.]*(?![0-9A-Za-z])")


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


def _spell_lone(match: "re.Match[str]") -> str:
    """One matched number, as Khmer words, keeping any punctuation it caught."""
    token = match.group(0).rstrip(".,")
    return _spell_number(token) + match.group(0)[len(token):]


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

    return _tidy(_NUMBER.sub(_spell_lone, text))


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


# ── Latin letters, said by a Khmer voice ────────────────────────────────────

#: How a Khmer speaker says each letter of the Latin alphabet.
#:
#: Measured, not assumed. On a finished lesson the two slowest lines in the
#: film were the two carrying the most initialisms — "HTTP សុំទំព័រ TCP
#: ធានាថាមិនបាត់ IP នាំទៅដល់ឧបករណ៍" read at 10.6 characters a second and the
#: question naming three protocols at 10.1, against a median of 13.9 for the
#: other seventeen. The engine's own checker flagged both, and one of them it
#: marked as words missing or said twice even after three takes.
#:
#: The cause is that the Khmer voice is handed four Latin capitals and has to
#: decide what to do with them. Written in Khmer, it has nothing to decide:
#: it reads the letter names the way a teacher in Phnom Penh reads them, at
#: the speed it reads everything else.
#:
#: These are transliterations of the English letter names as they are said in
#: Khmer, which is how Cambodians read HTTP, TCP and IP — not the names of
#: the Khmer consonants. Any one of them can be overridden without touching
#: this file: put the initialism and what it should sound like in
#: `pronounce.json` and it wins, because that runs after this.
_LETTER_NAMES_KH: dict[str, str] = {
    "A": "អេ",   "B": "ប៊ី",  "C": "ស៊ី",  "D": "ឌី",   "E": "អ៊ី",
    "F": "អេហ្វ", "G": "ជី",   "H": "អេច",  "I": "អាយ",  "J": "ជេ",
    "K": "ខេ",   "L": "អែល",  "M": "អឹម",  "N": "អិន",  "O": "អូ",
    "P": "ភី",   "Q": "ឃ្យូ",  "R": "អា",   "S": "អេស",  "T": "ធី",
    "U": "យូ",   "V": "វី",   "W": "ដាប់ប៊ែលយូ",        "X": "អិច",
    "Y": "វ៉ាយ",  "Z": "ហ្សិត",
}

#: Two or more capitals in a row, dots allowed between them, as one token.
#:
#: Latin lookarounds rather than `\b`, because Khmer letters are word
#: characters: `\bIP\b` does not match the IP in "IPនេះ", which is exactly
#: where it needs to.
_CAPS_RUN = re.compile(
    r"(?<![A-Za-z])(?:[A-Z]\.){2,}[A-Z]?(?![A-Za-z])"
    r"|(?<![A-Za-z])[A-Z]{2,}(?![A-Za-z])"
)

#: One capital standing on its own — the A, B and C of a multiple choice.
#: Not a letter inside a word, and not one being used as an initial with a
#: dot after it, which `_CAPS_RUN` has already had its turn at.
_LONE_CAP = re.compile(r"(?<![A-Za-z.])([A-Z])(?![A-Za-z.])")


def _spell_in_khmer(letters: str) -> str:
    """"HTTP" → "អេច ធី ធី ភី"."""
    return " ".join(_LETTER_NAMES_KH.get(c, c) for c in letters if c.isalpha())


def say_latin_in_khmer(text: str) -> str:
    """Write the initialisms of a Khmer sentence in Khmer.

    Only initialisms and lone capitals. A Latin *word* is left exactly as it
    is: the voice reads "Protocol", "Samsung" and "server" at its ordinary
    pace already, and respelling them would be inventing a Khmer spelling for
    a brand, which is a different and much worse mistake than reading one
    slowly.
    """
    if not text:
        return text

    def caps(match: re.Match) -> str:
        token = match.group(0).replace(".", "")
        # A run of capitals that is a word — DRAFT, OK — is a word. An
        # initialism either has no vowel in it or is one this file knows.
        if len(token) > 1 and _VOWEL.search(token) and token not in _INITIALISMS:
            return match.group(0)
        return _spell_in_khmer(token)

    text = _CAPS_RUN.sub(caps, text)
    return _LONE_CAP.sub(lambda m: _spell_in_khmer(m.group(1)), text)


def normalize_for_speech(text: str) -> str:
    """Normalise text of any script mix, each run in its own language."""
    if not text:
        return text
    # Units first, and in one decision for the whole text rather than per run:
    # a unit is said in the language of the sentence, and "MB" is a Latin run
    # of its own however Khmer that sentence is. See `_UNITS`.
    khmer = has_khmer(text)
    text = expand_units(text, khmer)
    # Initialisms before the scripts are split, so what was a Latin run
    # becomes part of the Khmer run around it and is read as Khmer. See
    # `_LETTER_NAMES_KH`.
    if khmer:
        text = say_latin_in_khmer(text)
        # And the numbers, for the same reason and before the same split: a
        # Khmer line's numbers are Khmer numbers wherever in the line they sit.
        # See `_LONE_NUMBER`.
        text = _LONE_NUMBER.sub(_spell_lone, text)
        # A dot that belongs to ".com" rather than to the sentence, before the
        # splitter can hand it to the Khmer run in front of it. See `_SUFFIX_RE`.
        text = _SUFFIX_RE.sub(lambda m: f" {DOT_EN} {m.group(1)}", text)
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
    # Initials inside a Khmer sentence are written in Khmer, so the Khmer
    # voice reads the letter names instead of deciding what to do with four
    # Latin capitals. It used to leave them alone, and the cost of that was
    # measurable: on a finished lesson the two lines carrying the most
    # initialisms were the two slowest in the film by a third, and the engine
    # marked one of them as words missing after three takes. The intent of
    # these cases has not changed — TV is still said as letters and not as a
    # word — only which alphabet those letters are written in.
    said_as_letters = [
        ("ទូរស័ព្ទ Laptop និង Smart TV។", "ទូរស័ព្ទ Laptop និង Smart ធី វី។"),
        ("មើល API និង URL", "មើល អេ ភី អាយ និង យូ អា អែល"),
        ("ផ្ញើ SMS", "ផ្ញើ អេស អឹម អេស"),          # no vowel, so no word to say
        ("HTML និង CSS", "អេច ធី អឹម អែល និង ស៊ី អេស អេស"),
        # An initialism against Khmer with no space between them.
        ("IPនេះ", "អាយ ភីនេះ"),
        # A question's options, which is where it shows most.
        ("A HTTP, B TCP ឬ C DNS", "អេ អេច ធី ធី ភី, ប៊ី ធី ស៊ី ភី ឬ ស៊ី ឌី អិន អេស"),
    ]
    # What a teaching video gets wrong in a way a learner cannot recover from.
    #
    # An address read aloud with the wrong digits in it teaches the wrong
    # address, and the reported fault did exactly that: every dot after the
    # first was spoken as the word "zero", because the fraction of a decimal is
    # read digit by digit and `_digits_to_int(".")` is 0. See `_spell_number`.
    technical = [
        # The reported case. Each part is a number of its own, the dots between
        # them are the English word, and a real zero is still a zero.
        ("IP នេះគឺ 192.168.0.123។",
         "អាយ ភី នេះគឺ មួយរយកៅសិបពីរ dot មួយរយហុកសិបប្រាំបី dot សូន្យ dot មួយរយម្ភៃបី។"),
        # A version is the same shape and was broken the same way.
        ("លេខ 1.2.3 នេះ", "លេខ មួយ dot ពីរ dot បី នេះ"),
        # A decimal is the one dot that is *not* technical: it is a Khmer number
        # and a Khmer speaker says its point in Khmer. It must not change.
        ("តម្លៃ 1.5 ដុល្លារ", "តម្លៃ មួយចុចប្រាំ ដុល្លារ"),
        # A number next to a Latin word is still a Khmer number, because one
        # Khmer voice reads the whole line. See `_LONE_NUMBER`.
        ("ប្រើ port 8080 នេះ", "ប្រើ port ប្រាំបីពាន់ប៉ែតសិប នេះ"),
        # The line the domain fault was reported from. The dot was landing on
        # "កន្ទុយ" as a full stop, so the suffix lost its dot *and* the Khmer
        # word in front of it was read as the end of a sentence. See
        # `_SUFFIX_RE`, and `DOT_EN` for why it is English.
        ("google កន្ទុយ .com ឯ wikipedia កន្ទុយ .org",
         "google កន្ទុយ dot com ឯ wikipedia កន្ទុយ dot org"),
        ("គេហទំព័រ google.com នេះ", "គេហទំព័រ google dot com នេះ"),
        # A second-level domain has two of them.
        ("គេហទំព័រ example.co.kh នេះ", "គេហទំព័រ example dot co dot kh នេះ"),
        # A file is read the same way, and a lesson on deployment says a domain
        # and a file in one breath.
        ("ឯកសារ config.json នេះ", "ឯកសារ config dot json នេះ"),
        ("ប្រើ docker-compose.yml នេះ", "ប្រើ docker-compose dot yml នេះ"),
        # And a Khmer sentence still ends where it says it ends.
        ("នេះជាចុងបញ្ចប់។", "នេះជាចុងបញ្ចប់។"),
        # A name with a digit welded into it is a name, not a number.
        ("node v18.20.1 នេះ", "node v18.20.1 នេះ"),
        ("IPv4 នេះ", "IPv4 នេះ"),
        ("Web3 នេះ", "Web3 នេះ"),
        # Initialisms a vowel used to disguise as words: "Udp", "Cli", "Aws".
        ("ប្រើ UDP នេះ", "ប្រើ យូ ឌី ភី នេះ"),
        ("ប្រើ CLI នេះ", "ប្រើ ស៊ី អែល អាយ នេះ"),
        ("ប្រើ AWS នេះ", "ប្រើ អេ ដាប់ប៊ែលយូ អេស នេះ"),
        ("ប្រើ IDE នេះ", "ប្រើ អាយ ឌី អ៊ី នេះ"),
        # An acronym said as a word is still said as a word.
        ("ប្រើ LAN នេះ", "ប្រើ Lan នេះ"),
    ]
    # English sentences are read by an English voice and want none of this.
    untouched_english = [
        "Open the Laptop and press Start",
        "YouTube is a Network",
        "The HTTP request failed",
        "Send an SMS to me",
    ]
    for typed, spoken in said_as_words:
        got = normalize_for_speech(typed)
        assert got == spoken, f"{typed!r} -> {got!r}, wanted {spoken!r}"
    for typed, spoken in said_as_letters:
        got = normalize_for_speech(typed)
        assert got == spoken, f"{typed!r} -> {got!r}, wanted {spoken!r}"
    for typed in untouched_english:
        got = normalize_for_speech(typed)
        assert got == typed, f"{typed!r} should be untouched, got {got!r}"
    for typed, spoken in technical:
        got = normalize_for_speech(typed)
        assert got == spoken, f"{typed!r} -> {got!r}, wanted {spoken!r}"

    # The two halves of the initialism decision, checked as sets rather than
    # one case each: everything a lesson spells out must come back as Khmer
    # letter names, and everything a lesson says as a word must not. The
    # second half is the one that catches a careless addition — putting LAN or
    # RAID in `_INITIALISMS` breaks a word that is read correctly today.
    spelled = (
        "API URL HTTP HTTPS HTML CSS JS SQL JSON DNS VPN IP TCP UDP SSH SSL TLS JWT XML "
        "SDK DHCP CDN GCP VPS VPC DB VM CLI CI CD QA AWS IDE ORM SSO IAM SRE URI ISP "
        "SSID MTU ACL OTP PKI EOL OOP AST UUID JRE ABI SPA PWA DTO EOF UID GID PID SLA "
        "SLO SLI MFA ETL ASG ERP RCE CVE TPU ECS EKS EBS EFS ECR ELB ALB GKE AKS"
    ).split()
    as_words = (
        "LAN WAN PAN VLAN NAT MAC NIC RAID SAN NAS CORS REST CRUD SOAP YAML DOM ASCII "
        "CIDR IMAP LDAP WAF RBAC MIME WASM YARN ISO BIOS UEFI ARM RISC ASIC SATA IANA "
        "ICANN CNAME ARP OOM IOPS"
    ).split()
    for word in spelled:
        got = normalize_for_speech(f"ប្រើ {word} នេះ")
        assert word not in got, f"{word} reached the Khmer voice as Latin capitals: {got!r}"
        assert word.title() not in got, f"{word} was read as the word {word.title()!r}"
    for word in as_words:
        got = normalize_for_speech(f"ប្រើ {word} នេះ")
        assert word.title() in got, f"{word} is said as a word, but came back as {got!r}"
    print(
        f"technical: {len(technical)} checks, {len(spelled)} spelled out, "
        f"{len(as_words)} kept as words"
    )
    assert _as_word("I") == "I" and _as_word("A") == "A"
    # Two capitals with a vowel are a word, not initials, in either alphabet.
    assert normalize_for_speech("ចុច OK") == "ចុច Okay"
    assert normalize_for_speech("ហៅថា PAN។") == "ហៅថា Pan។"
    print(
        f"capitals: {len(said_as_words) + len(said_as_letters)}"
        f" + {len(untouched_english)} + 4 checks pass"
    )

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

    # Units written short. "MB" is two capitals with no vowel, so the model
    # spelled it — *em bee* — in the middle of a Khmer sentence about sizes.
    # Checked rather than printed, for the same reason as the capitals above:
    # the only other way to notice is to listen to a finished video.
    units = [
        ("ឯកសារនេះមានទំហំ 5 MB។", "ឯកសារនេះមានទំហំ ប្រាំ មេកាបៃ។"),
        # Bare, with no number beside it: a card comparing two sizes.
        ("MB ធំជាង KB", "មេកាបៃ ធំជាង គីឡូបៃ"),
        # Bits, not bytes — the distinction a networking lesson turns on.
        ("ល្បឿន 100 Mbps", "ល្បឿន មួយរយ មេកាប៊ីត ក្នុងមួយវិនាទី"),
        ("ទាញយក 12 MB/s", "ទាញយក ដប់ពីរ មេកាបៃ ក្នុងមួយវិនាទី"),
        # No space, as it is typed on a slide.
        ("ទំហំ 512MB", "ទំហំ ប្រាំរយដប់ពីរ មេកាបៃ"),
        ("ទំហំ 2gb", "ទំហំ ពីរ ជីកាបៃ"),
        # A WiFi band, and a latency.
        ("រលកសញ្ញា 2.4 GHz", "រលកសញ្ញា ពីរចុចបួន ជីកាហឺត"),
        ("ការពន្យារពេល 50 ms។", "ការពន្យារពេល ហាសិប មិល្លីវិនាទី។"),
        # The same units in an English sentence are English words, and the
        # plural follows the number rather than being guessed.
        ("about 5 MB in size", "about 5 megabytes in size"),
        ("It is 1 MB, not 1 GB.", "It is 1 megabyte, not 1 gigabyte."),
    ]
    untouched = [
        # The "ms" inside SMS is not a unit; the initialism itself is now
        # spelled in Khmer, which is checked with the other capitals above.
        "Ms. Sok is here.",        # "ms" with no number is a title
        "GBit is not a unit",      # a letter after it, so not a unit either
        "ចុច Combine រួចរក្សាទុក",   # "mb" inside a word
    ]
    for typed, spoken in units:
        got = normalize_for_speech(typed)
        assert got == spoken, f"{typed!r} -> {got!r}, wanted {spoken!r}"
    for typed in untouched:
        got = normalize_for_speech(typed)
        assert got == typed, f"{typed!r} should be untouched, got {got!r}"
    # Mb against MB is a bit against a byte, and casing is not evidence
    # enough of which was meant: the bare mixed-case form is left alone.
    assert normalize_for_speech("ទំហំ 5 Mb") == "ទំហំ ប្រាំ Mb"
    print(f"units: {len(units) + len(untouched) + 1} checks pass")
