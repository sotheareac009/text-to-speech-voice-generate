"""
A short story from each voice, to hear before choosing it.

Made by the voice itself, in the way it will be used, rather than played from
the recording it was cloned from: that can be minutes long, in another
language, and is not what comes out. Made once and kept. Every voice says the
same words the same way, so that only the voice is being compared.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

TEXT = (
    "សួស្ដី នេះគឺជាសំឡេងរបស់ខ្ញុំ។ ថ្ងៃនេះ ខ្ញុំមានរឿងល្អមួយ ចង់និទានឱ្យអ្នកស្ដាប់។ "
    "ព្រឹកមួយ មានបុរសម្នាក់បាំងឆ័ត្រដើរទៅផ្សារ ទាំងមេឃស្រឡះ។ អ្នកភូមិឃើញហើយ ក៏សើចសួរថា ថ្ងៃនេះមានភ្លៀងឯណា។ "
    "មិនទាន់និយាយចប់ផង ភ្លៀងក៏ធ្លាក់មកមួយមេធំ។ ចុះអ្នកវិញ ចូលចិត្តសំឡេងរបស់ខ្ញុំទេ។"
)
# The least a demo lasts, in seconds, and what a voice too quick for that says as well.
LEAST = 12.0
MORE = "បើចូលចិត្ត សូមជ្រើសរើសខ្ញុំ ហើយយើងនឹងនិទានរឿងថ្មីៗជាមួយគ្នា។"
READ = {"style": "friendly", "energy": 3, "pace": "natural", "mastering": "broadcast"}


def _safe(voice: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "", voice)


def file_for(folder: Path, voice: str, reference: str) -> Path:
    """Where this voice's demo is kept. Another name once the voice, the words or the read change."""
    clip = Path(reference).stat()
    told = f"{TEXT}|{MORE}|{sorted(READ.items())}|{Path(reference).name}|{clip.st_size}|{int(clip.st_mtime)}"
    return folder / f"{_safe(voice)}.{hashlib.sha1(told.encode()).hexdigest()[:10]}.wav"


def forget(folder: Path, voice: str, keep: Path | None = None) -> None:
    """Drop what a voice said before it was changed or deleted."""
    if not _safe(voice):
        return
    for old in folder.glob(f"{_safe(voice)}.*.wav"):
        if old != keep:
            old.unlink(missing_ok=True)
