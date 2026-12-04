"""
Commercial voice tuner: delivery presets for product promos.

VoxCPM2 takes a control instruction in parentheses at the start of the text and
uses it to steer delivery — emotion, pace, emphasis — while a reference clip
still pins the timbre. So the same voice, built-in or cloned, can read the same
script as a hard-sell retail spot or as a calm premium brand line.

    (energetic upbeat advertising voice, very high energy)Buy one, get one free!

The instruction never gets spoken; it shapes how the rest is read. This module
turns a preset plus two sliders into that string and the matching synthesis
settings. The chunker prepends it to every chunk, so a long script keeps one
performance from start to finish.

    from styles import build_direction
    d = build_direction("promo", energy=4, pace="fast")
    d.instruction   # "(energetic upbeat advertising voice, ...)"
"""

from __future__ import annotations

from dataclasses import dataclass

from mastering import CLEANUP_DEFAULT, DEFAULT_MASTERING


@dataclass(frozen=True)
class Style:
    key: str
    label: str
    blurb: str
    #: Fed to VoxCPM2 as the parenthetical control instruction.
    describe: str
    #: Guidance scale. Higher follows the instruction harder but can get stiff.
    cfg_value: float
    #: Default mastering voicing for this kind of read.
    mastering: str
    #: Where the sliders sit for this style. Pushing a calm style to energy 5
    #: produces a self-contradicting instruction, so each one starts where it
    #: actually reads — the UI snaps the sliders here when the preset changes.
    energy: int
    pace: str
    #: Tempo this style is actually delivered at, on top of the pace control:
    #: below 1 is slower. Multiplied with the pace level's own figure, so a
    #: style can ask for a tempo the three pace levels do not reach.
    speak_rate: float = 1.0


STYLES: dict[str, Style] = {
    "promo": Style(
        key="promo",
        label="High-energy promo",
        blurb="Retail-ad energy. Launches, discounts, limited offers.",
        describe="energetic upbeat advertising voice, bright and smiling, punchy emphasis",
        cfg_value=2.3,
        mastering="punchy",
        energy=4,
        pace="fast",
    ),
    "premium": Style(
        key="premium",
        label="Premium brand",
        blurb="Calm, low and deliberate. Makes the product sound expensive.",
        describe="calm confident voice, warm and low, cinematic and deliberate, trustworthy",
        cfg_value=2.0,
        mastering="broadcast",
        energy=3,
        pace="slow",
    ),
    "friendly": Style(
        key="friendly",
        label="Friendly explainer",
        blurb="Natural and approachable. Demos, how-it-works, app walkthroughs.",
        describe="friendly conversational voice, natural and approachable, light smile",
        cfg_value=1.9,
        mastering="broadcast",
        energy=3,
        pace="natural",
    ),
    "announcer": Style(
        key="announcer",
        label="Announcer",
        blurb="Bold and urgent. Event spots and anything with a deadline.",
        describe="bold authoritative announcer voice, strong projection, urgent and commanding",
        cfg_value=2.4,
        mastering="punchy",
        energy=5,
        pace="fast",
    ),
    # The five presets above are all advertising reads, which left anything
    # that is simply *told* — a story, a report, a piece of news, a personal
    # account — with no setting that fits. Every option pushed a sell onto
    # copy that was not selling anything, so the honest answer to "which one
    # should I use" was "none of them". These two close that gap.
    "narrative": Style(
        key="narrative",
        label="Storyteller",
        blurb="Telling, not selling. Stories, reports, explanation, news.",
        describe="measured storytelling voice, natural and expressive, unhurried and clear",
        cfg_value=1.9,
        mastering="broadcast",
        energy=3,
        pace="natural",
    ),
    # Reading aloud to a child, which is not the same as narrating. The
    # storyteller preset is "unhurried" and still lands at about nine
    # syllables a second, because that is the pace the model reads Khmer at
    # and the instruction barely moves it. A bedtime read wants about seven,
    # and it wants the pauses to be long enough to look at the picture: the
    # silence between sentences is as much of the effect as the voice.
    "fairytale": Style(
        key="fairytale",
        label="Fairy tale",
        blurb="Reading a story aloud, slowly. Children's tales, folklore, bedtime.",
        describe=(
            "gentle fairy-tale storyteller reading aloud to a child, "
            "warm and soft, unhurried, full of quiet wonder"
        ),
        cfg_value=1.8,
        # Its own voicing: soft, dark and quiet. A dense forward read is the
        # opposite of this, and the compression that makes an ad land flattens
        # the hush this needs.
        mastering="fairytale",
        energy=2,
        pace="slow",
        # With the slow pace's own 0.88 this delivers about 0.86 — roughly
        # seven and a quarter syllables a second against the model's usual
        # eight and a half.
        #
        # This was 0.90, giving a combined 0.79 and 6.7 syllables a second,
        # and in use that read as a drag rather than as calm: slow enough that
        # the listener starts waiting for the end of the sentence, which is
        # attention, not rest. The pauses are doing more of the settling than
        # the tempo is, so the tempo can afford to sit closer to natural.
        speak_rate=0.98,
    ),
    "heartfelt": Style(
        key="heartfelt",
        label="Heartfelt",
        blurb="Gentle and sincere, with weight. Difficult or moving subjects.",
        describe="gentle sincere voice, warm and unhurried, quietly emotional, thoughtful",
        cfg_value=1.8,
        # Light, not broadcast: compressing an emotional read flattens the very
        # dynamics that carry the feeling.
        mastering="light",
        energy=2,
        pace="slow",
    ),
    # Telling someone something delightful, not performing a joke. The read
    # that makes a fun fact land is a smile you can hear and a beat before the
    # surprising part — the "wait till you hear this" voice. An ad read fights
    # it: promo sells the fact, which is exactly what kills it.
    "funny": Style(
        key="funny",
        label="Fun fact",
        blurb="Playful and amused, like telling a friend something they won't believe.",
        # Rewritten after listening to the first video made with it.
        #
        # "a grin in the voice" and "light and animated" were read by the model
        # as instructions to *perform*: it laughed over its own words and raced
        # through the line — a 59-character Khmer sentence came out in 2.9s,
        # about twenty characters a second, where this voice reads fourteen or
        # fifteen. Rushed and laughing is not funny, it is unintelligible.
        #
        # So the amusement is still asked for, but as a quality of the person
        # rather than a performance, and clarity is now stated outright.
        describe=(
            "amused friendly voice, warm and smiling, sharing something "
            "surprising with a friend, unhurried and clear, every word distinct, "
            "dry understated humour, never laughing over the words"
        ),
        # Base, before energy 4 adds its own +0.2 — which lands the read at
        # 2.2: above the storyteller's 1.9 so the playfulness is actually
        # followed, below the promo's 2.5 where everything becomes a sell.
        cfg_value=2.0,
        # Broadcast, not punchy: punchy flattens the lift and drop that carries
        # the joke. Not light either — a short has music under it.
        mastering="broadcast",
        energy=4,
        # Slow, not natural. The first version used natural and the read came
        # out 20% shorter than the words needed. Slow adds "slower, deliberate
        # pace" to the instruction and 0.30s between sentences — which is both
        # the brake this read needs and the beat a punchline lands on.
        pace="slow",
    ),
    "testimonial": Style(
        key="testimonial",
        label="Testimonial",
        blurb="Sincere and unpolished, like a real customer talking.",
        describe="sincere natural voice, relaxed and unhurried, speaking from experience",
        cfg_value=1.8,
        mastering="light",
        energy=2,
        pace="natural",
    ),
}

DEFAULT_STYLE = "promo"

# Energy 1–5: how hard the read pushes. Each step is (UI label, phrase added to
# the instruction, nudge to the guidance scale). Level 3 adds nothing — the
# style's own wording stands.
ENERGY_LEVELS: dict[int, tuple[str, str, float]] = {
    1: ("Understated", "understated and calm", -0.4),
    2: ("Gentle", "gently expressive", -0.2),
    3: ("As written", "", 0.0),
    4: ("Strong", "strongly expressive, clear emphasis", 0.2),
    5: ("Full tilt", "very high energy, excited", 0.4),
}

# Pace: (UI label, phrase for the model, pause between sentences, tempo).
#
# The tempo is the fourth figure and it is the one that does the work. Asking
# the model for a "slower, deliberate pace" in Khmer changes the delivery a
# little and the speed hardly at all — measured across four full takes of one
# scene, every one came back between 8.5 and 9.0 syllables a second whatever
# the instruction said. So the pause was all "Slow" really moved, and a reader
# who wanted slower *speech* did not get it.
#
# The tempo is applied to the finished pieces with the same pitch-preserving
# stretch the pace evening uses, which is reliable where the instruction is
# not: 0.88 is 12% slower, and the pitch moves under a quarter of a semitone.
#
# Only "slow" carries one. "fast" is left at 1.0 deliberately: the instruction
# measurably does speed the model up (-8% on a Khmer sentence, three runs), so
# a tempo on top would be charging twice for the same thing and would land the
# read further out than the control says. The asymmetry is the measurement's,
# not a preference — the model obeys "faster" and ignores "slower".
PACE_LEVELS: dict[str, tuple[str, str, float, float]] = {
    "slow": ("Slow", "slower, deliberate pace", 0.30, 0.88),
    "natural": ("Natural", "", 0.18, 1.00),
    "fast": ("Fast", "slightly faster pace", 0.10, 1.00),
}

#: Bounds on the delivered tempo. The stretch is clean well past these, but a
#: read moved further than this is no longer the performance that was directed.
SLOWEST, FASTEST = 0.70, 1.30

DEFAULT_ENERGY = 4
DEFAULT_PACE = "natural"


@dataclass(frozen=True)
class Direction:
    """Everything the engine needs to perform one take."""

    style: str
    energy: int
    pace: str
    #: "(...)" to prepend to each chunk, or "" for an undirected read.
    instruction: str
    cfg_value: float
    gap_seconds: float
    #: Tempo the finished read is delivered at; below 1 is slower.
    speak_rate: float
    mastering: str


def build_direction(
    style: str = DEFAULT_STYLE,
    energy: int | None = None,
    pace: str | None = None,
    mastering: str | None = None,
) -> Direction:
    """Turn a preset and the two sliders into a concrete direction.

    `energy`, `pace` and `mastering` fall back to the preset's own settings, so
    picking a style alone already gives a coherent read.
    """
    preset = STYLES.get(style) or STYLES[DEFAULT_STYLE]
    energy = int(energy) if energy in ENERGY_LEVELS else preset.energy
    pace = pace if pace in PACE_LEVELS else preset.pace

    _, energy_phrase, cfg_shift = ENERGY_LEVELS[energy]
    _, pace_phrase, gap, tempo = PACE_LEVELS[pace]

    parts = [preset.describe, energy_phrase, pace_phrase]
    instruction = "(" + ", ".join(p for p in parts if p) + ")"

    return Direction(
        style=preset.key,
        energy=energy,
        pace=pace,
        instruction=instruction,
        # Keep guidance in the range the model behaves in: below ~1.4 it wanders
        # off the instruction, above ~3.0 it goes flat and clipped.
        cfg_value=round(min(3.0, max(1.4, preset.cfg_value + cfg_shift)), 2),
        gap_seconds=gap,
        # The style's tempo and the pace control's multiply, so "Fairy tale"
        # at "Slow" is slower than either asks for on its own, and moving the
        # pace control off slow still leaves the style sounding like itself.
        speak_rate=round(min(FASTEST, max(SLOWEST, tempo * preset.speak_rate)), 3),
        mastering=mastering if mastering is not None else preset.mastering,
    )


def plain_direction(mastering: str = CLEANUP_DEFAULT, pace: str = "natural") -> Direction:
    """An undirected read — the tuner switched off — optionally paced.

    Still mastered. Switching off the *performance* is a reasonable thing to
    want; shipping an uncleaned read is not, so this defaults to the cleanup
    voicing rather than to no processing. "off" remains available explicitly.

    Wanting to slow a read down without also making it sound like an advert is
    an ordinary thing to want, so `pace` is honoured here as well. It is the
    one tuner control that still means something with no style attached, and
    it works on two levels:

    * **"natural" sends no instruction at all.** That is what keeps the
      default path undirected in the strict sense, which matters because an
      instruction and a reference transcript cannot be combined — the moment
      there is one, continuation cloning is dropped and the voice holds less
      steadily (113 Hz spread undirected against 138 Hz directed).
    * **"fast" sends the pace phrase on its own.** That measurably speeds the
      read up (-8% on a Khmer sentence, three runs each), at the cost of the
      continuation cloning above. It is the smallest instruction that can do
      the job: it directs the speed without dictating a performance the copy
      may not want.
    * **"slow" sends the same kind of phrase, but do not expect much of it.**
      VoxCPM2 does not obey it in Khmer. Measured over three runs each on one
      sentence, against a 3.52 s baseline:

          (slower, deliberate pace)                 3.47 s   -1.5%
          (speaking very slowly)                    3.36 s   -4.5%
          (slow unhurried delivery, taking time)    3.57 s   +1.5%
          (slower, deliberate pace) at cfg 2.6      3.63 s   +3.0%
          (speaking very slowly) at cfg 2.6         3.41 s   -3.0%

      Every one of those is smaller than the run-to-run spread, so there is no
      wording here worth preferring — the model simply does not slow down for
      Khmer.

    So the pace control no longer relies on the instruction for its speed. It
    carries a tempo, applied after the read is made with the same
    pitch-preserving stretch the pace evening uses, and that is what actually
    delivers a slower read. The instruction above is kept because it still
    changes the *delivery* — the phrasing and the weight — which is worth
    having even when it leaves the speed where it was.

    The inter-sentence gap follows the pace too, since that needs no
    instruction at all, and it is the part that always worked in both
    directions.
    """
    pace = pace if pace in PACE_LEVELS else "natural"
    _, phrase, gap, tempo = PACE_LEVELS[pace]
    return Direction(
        style="none", energy=DEFAULT_ENERGY, pace=pace,
        instruction=f"({phrase})" if phrase else "",
        cfg_value=2.0, gap_seconds=gap, speak_rate=tempo, mastering=mastering,
    )


def style_catalog() -> list[dict]:
    """The presets as plain data, for the UI."""
    return [
        {
            "key": s.key,
            "label": s.label,
            "blurb": s.blurb,
            "describe": s.describe,
            "mastering": s.mastering,
            "energy": s.energy,
            "pace": s.pace,
        }
        for s in STYLES.values()
    ]


def tuner_catalog() -> dict:
    """Everything the UI needs to build the tuner panel."""
    from mastering import mastering_catalog

    return {
        "styles": style_catalog(),
        "mastering": mastering_catalog(),
        # `phrase` is exactly what gets added to the instruction, so the UI can
        # preview the real thing rather than an approximation of it.
        "energy": [
            {"value": v, "label": label, "phrase": phrase}
            for v, (label, phrase, _) in sorted(ENERGY_LEVELS.items())
        ],
        "pace": [
            {"value": k, "label": label, "phrase": phrase, "speak_rate": tempo}
            for k, (label, phrase, _, tempo) in PACE_LEVELS.items()
        ],
        "defaults": {
            "style": DEFAULT_STYLE,
            "energy": DEFAULT_ENERGY,
            "pace": DEFAULT_PACE,
            "mastering": DEFAULT_MASTERING,
            # What still runs when the tuner is switched off.
            "cleanup": CLEANUP_DEFAULT,
        },
    }
