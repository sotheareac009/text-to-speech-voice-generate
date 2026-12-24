/**
 * A story formula of somebody's own, in two parts: the story as steps, and
 * the people in it with a voice each.
 *
 * Closing it with something typed asks first, and a click outside does
 * nothing: this is the one dialog on the page that holds real writing.
 *
 * The chrome is the voice dialog's, as in CreateCastDialog.tsx.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { nameFor, usualVoice } from "./castVoices.ts";
import { CastFull } from "./CastFull";
import { Dropdown, type Option } from "./Dropdown";
import { useWriting, WritingButtons } from "./PauseWriting";
import { Stopped, type Hold, type OwnFormula, type Sound, type SuggestedFormula } from "./shortsApi";
import { shrink } from "./shrink.ts";
import { stepsOf, storyOf } from "./storyText.ts";
import { newStep, StorySteps } from "./StorySteps";
import { useNewVoices, type NewVoices } from "./useNewVoices.ts";

/** As the engine allows. */
const MOST_PEOPLE = 6;

/** As the engine allows, for the whole story. */
const STORY_MAX = 4000;

const START = [
  "Hook: one surprising sentence.",
  "Setting: where we are, and who wants what.",
  "Gets worse: every answer makes the trouble bigger.",
  "Surprise: something happens that changes everything.",
  "Twist: a short, funny last line.",
];

/** As the engine allows. */
const MOST_PICTURES = 4;

/** What somebody's new voice is called until it is saved. */
const fresh = (who: string) => `new:${who}`;

/** Who is in the Test formula, to start from. */
const TEST_PEOPLE = [
  { name: "Nephew (ក្មួយ)", about: "Young relative from Phnom Penh. Doubts everything old, likes new things." },
  { name: "Village chief (មេភូមិ)", about: "Proper. Worries about how the village looks." },
  { name: "Villager (អ្នកស្រុក)", about: "Loud and funny. Quick to laugh." },
];

/** Who reads the script aloud. */
const TELLINGS = [
  { narrated: false, label: "Everybody talks", note: "The narrator tells the story, and each person's words are in the voice you choose for them. The script stays plain, with no [names] in it." },
  { narrated: true, label: "One storyteller", note: "The narrator's voice reads everything, what people say included. The voices of the people are not used." },
];

/** How a story can feel, for the AI. */
const MOODS = ["Funny", "Sad", "Heart-warming", "Scary", "Surprising", "Teaches something"];

interface Row {
  key: string;
  name: string;
  about: string;
  voice: string;
}

/** The first letter somebody would read, which in Khmer can be several characters. */
const initial = (name: string): string => {
  const said = nameFor(name).trim();
  // With the marks on it, and any letter written under it.
  return said.match(/^\P{M}(?:\u17d2\p{L}|\p{M})*/u)?.[0].toUpperCase() ?? "?";
};

export const Spark = () => (
  <svg className="own-spark" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M11 3l1.9 5.6a3 3 0 0 0 1.9 1.9L20.4 12.4l-5.6 1.9a3 3 0 0 0-1.9 1.9L11 21.8l-1.9-5.6a3 3 0 0 0-1.9-1.9L1.6 12.4l5.6-1.9a3 3 0 0 0 1.9-1.9zM19 2l.8 2.2L22 5l-2.2.8L19 8l-.8-2.2L16 5l2.2-.8z" />
  </svg>
);

/** What is saved: the formula, and each person's voice by their key. */
export interface Written {
  formula: OwnFormula;
  voices: Record<string, string>;
  /** The idea it was written from, when AI wrote it. */
  idea: string;
}

export interface FormulaDialogProps {
  /** The one to change, or nobody's yet. */
  was?: OwnFormula;
  /** The voices its people have now, `main` and `narrator` included. */
  voices: Record<string, string>;
  /** Who the page's main character is, for a formula that names none. */
  called: string;
  /** Drawings of the people who have one, by their key. */
  pictures: Record<string, string>;
  /** What the narrator speaks with when nothing is chosen here. */
  narrator: string;
  options: Option[];
  search: (text: string) => Promise<Option[]>;
  /** Has AI write one. */
  onSuggest: (idea: string, moods: string[], pictures: string[], lead?: { name: string; look: string }, hold?: Hold) => Promise<SuggestedFormula>;
  onSave: (written: Written) => Promise<void>;
  onDelete: () => Promise<void>;
  onClose: () => void;
}

export function FormulaDialog({
  was, voices, called, pictures, narrator, options, search, onSuggest, onSave, onDelete, onClose,
}: FormulaDialogProps) {
  const [first] = useState(() => ({
    name: was?.name ?? "",
    narrated: !!was?.narrated,
    steps: (was ? stepsOf(was.story) : START).map(newStep),
    main: was?.main ?? "",
    mainName: was?.mainName ?? "",
    mainLook: was?.mainLook ?? "",
    mainVoice: voices.main ?? usualVoice(0),
    teller: voices.narrator ?? "",
    rows: (was?.people ?? [{ key: "p1", name: "", about: "" }]).map(
      (one, n): Row => ({ ...one, voice: voices[one.key] ?? usualVoice(n + 1) }),
    ),
  }));
  const [now, setNow] = useState(first);
  const [part, setPart] = useState<"story" | "people">("story");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idea, setIdea] = useState("");
  const [moods, setMoods] = useState<string[]>([]);
  /** The AI's box, which is out of the way once it has been used. */
  const [asking, setAsking] = useState(!was);
  const [writing, setWriting] = useState(false);
  const pen = useWriting();
  // Closed on it: nobody is left to read what it writes.
  const { cancel } = pen;
  useEffect(() => cancel, [cancel]);
  /** The main character somebody typed, whom the AI keeps. One it made up is made up again. */
  const [typedLead, setTypedLead] = useState(false);
  /** How it was before the AI wrote over it. */
  const [before, setBefore] = useState<{ form: typeof first; voices: NewVoices } | null>(null);
  /** Who is in it, in pictures. */
  const [seen, setSeen] = useState<string[]>([]);
  const chooser = useRef<HTMLInputElement>(null);
  /** What each had before their new voice, which only takes the place of that. */
  const stood = useRef<Record<string, string>>({});
  const made = useNewVoices((who) =>
    setNow((old) =>
      who === "main"
        ? { ...old, mainVoice: old.mainVoice === stood.current.main ? fresh(who) : old.mainVoice }
        : { ...old, rows: old.rows.map((one) => (one.key === who && one.voice === stood.current[who] ? { ...one, voice: fresh(who) } : one)) },
    ),
  );
  const player = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState("");
  const locked = busy || writing;
  /** As tall as what is in it, up to where its styles stop it and it scrolls. */
  const ideaBox = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const at = ideaBox.current;
    if (!at) return;
    at.style.height = "auto";
    at.style.height = `${at.scrollHeight + 2}px`;
  }, [idea, asking, part]);
  /** What was left out, once somebody tried to go on without it. */
  const [lacks, setLacks] = useState(false);
  /** What a second press is wanted for. */
  const [sure, setSure] = useState<"" | "close" | "delete">("");
  const change = (part: Partial<typeof first>) => {
    setNow((old) => ({ ...old, ...part }));
    setError("");
    setSure("");
  };
  const row = (at: number, part: Partial<Row>) =>
    change({ rows: now.rows.map((one, n) => (n === at ? { ...one, ...part } : one)) });

  /** Keys are never used twice, so a new person does not get a removed one's voice. */
  const next = (rows: Row[]) =>
    `p${Math.max(0, ...[...rows, ...(was?.people ?? [])].map((one) => Number(one.key.slice(1)) || 0)) + 1}`;
  const add = (people: { name: string; about: string }[], onto: Row[]) => {
    const rows = [...onto];
    for (const one of people) rows.push({ ...one, key: next(rows), voice: usualVoice(rows.length + 1) });
    change({ rows });
  };

  const touched = writing || !!idea.trim() || !!seen.length || JSON.stringify(now) !== JSON.stringify(first);
  const close = useCallback(() => {
    if (busy) return;
    if (touched && sure !== "close") setSure("close");
    else onClose();
  }, [busy, touched, sure, onClose]);

  /** The person being looked at full screen, over this. */
  const [full, setFull] = useState<{ image: string; name: string } | null>(null);
  const closeFull = useCallback(() => setFull(null), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // A picture over this closes first, and by itself.
      if (full) return;
      // An open list of voices closes first.
      if (document.querySelector(".dd-list")) return;
      event.stopPropagation();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [close, full]);

  // A row nobody typed in is not a person.
  const people = now.rows.filter((one) => one.name.trim() || one.about.trim());
  const story = storyOf(now.steps.map((one) => one.text));
  const noName = !now.name.trim();
  const noStory = !story ? "Add at least one step." : story.length > STORY_MAX ? "The story is too long. Shorten a few steps." : "";
  const noPerson = people.find((one) => !one.name.trim());

  const body = useRef<HTMLDivElement>(null);
  /** To the other part, from its top. */
  const turn = (to: typeof part) => {
    setPart(to);
    setLacks(false);
    setError("");
    body.current?.scrollTo({ top: 0 });
  };
  /** Show what is missing and go to it, rather than leave a button that does nothing. */
  const point = (to: typeof part) => {
    setPart(to);
    setLacks(true);
    requestAnimationFrame(() => {
      const at = body.current?.querySelector<HTMLElement>("[aria-invalid=true], .own-lacks");
      at?.scrollIntoView({ block: "nearest" });
      at?.focus();
    });
  };
  const onward = () => (noName || noStory ? point("story") : turn("people"));

  async function look(files: File[]) {
    const pictures = files.filter((one) => !one.type || one.type.startsWith("image/"));
    if (!pictures.length || locked) return;
    setError("");
    try {
      const got = await Promise.all(pictures.slice(0, MOST_PICTURES).map(shrink));
      setSeen((old) => [...old, ...got].slice(0, MOST_PICTURES));
      if (seen.length + pictures.length > MOST_PICTURES) setError(`At most ${MOST_PICTURES} pictures.`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** The whole form filled in from an idea. What was there can be had back. */
  async function suggest() {
    if ((!idea.trim() && !seen.length) || locked) return;
    setWriting(true);
    setError("");
    setSure("");
    try {
      const name = now.mainName.trim();
      const got = await onSuggest(idea.trim(), moods, seen, typedLead && name ? { name, look: now.mainLook.trim() } : undefined, pen.start());
      const rows: Row[] = [];
      const sounds: Record<string, Sound> = {};
      // A new voice that is not saved is about to go.
      const mainVoice = got.mainVoice || (now.mainVoice === fresh("main") ? usualVoice(0) : now.mainVoice);
      stood.current = { main: mainVoice };
      if (got.mainSound) sounds.main = got.mainSound;
      for (const [n, { name, about, voice: key, sound }] of got.people.entries()) {
        const one = { key: next(rows), name, about, voice: key || usualVoice(n + 1) };
        rows.push(one);
        stood.current[one.key] = one.voice;
        if (sound) sounds[one.key] = sound;
      }
      setBefore({ form: now, voices: made.all });
      made.start(sounds);
      setNow({
        ...now,
        name: got.name,
        steps: got.steps.map(newStep),
        main: got.main,
        mainName: got.mainName || now.mainName,
        mainLook: got.mainLook || now.mainLook,
        mainVoice,
        rows,
      });
      setAsking(false);
      setLacks(false);
      body.current?.scrollTo({ top: 0 });
    } catch (e) {
      if (!(e instanceof Stopped)) setError((e as Error).message);
    } finally {
      setWriting(false);
    }
  }

  async function save() {
    if (locked) return;
    if (noName || noStory) return point("story");
    if (noPerson) return point("people");
    setBusy(true);
    setError("");
    try {
      // Only the new voices somebody ended up with are saved.
      const keep = async (who: string, name: string, key: string) =>
        key === fresh(who) ? ((await made.keep(who, name)) ?? stood.current[who] ?? usualVoice(0)) : key;
      const kept: Record<string, string> = { main: await keep("main", now.mainName.trim() || called, now.mainVoice) };
      for (const one of people) kept[one.key] = await keep(one.key, one.name.trim(), one.voice);
      await onSave({
        formula: {
          id: was?.id ?? "",
          created: was?.created ?? Date.now(),
          name: now.name.trim(),
          story,
          main: now.main.trim(),
          ...(now.mainName.trim() && { mainName: now.mainName.trim(), mainLook: now.mainLook.trim() }),
          people: people.map(({ key, name, about }) => ({ key, name: name.trim(), about: about.trim() })),
          ...(now.narrated && { narrated: true }),
        },
        voices: {
          narrator: now.teller,
          ...kept,
        },
        idea: before ? idea.trim() : "",
      });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function drop() {
    setBusy(true);
    try {
      await onDelete();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setSure("");
    }
  }

  const making = Object.values(made.all).filter((one) => one.state === "waiting" || one.state === "making").length;

  const play = (who: string, url: string) => {
    const at = player.current;
    if (!at) return;
    if (playing === who) return at.pause();
    at.src = url;
    at.play().then(() => setPlaying(who), () => setError("That voice could not be played."));
  };

  const voice = (label: string, value: string, onPick: (key: string) => void, all = options, who = "") => {
    const extra: Option[] = made.all[who]?.made
      ? [{ key: fresh(who), label: "New, from the picture", note: made.all[who].sound.describe }]
      : [];
    const find = async (text: string) => {
      const mine = extra.filter((one) => `${one.label} ${one.note}`.toLowerCase().includes(text.toLowerCase()));
      return [...mine, ...(await search(text))];
    };
    return (
      <div className="own-field">
        <span aria-hidden="true">Voice</span>
        <Dropdown label={label} options={[...extra, ...all]} value={[value]} disabled={locked} search={find} onPick={onPick} />
      </div>
    );
  };
  /** How the voice made for somebody in a picture is coming along. */
  const heard = (who: string, name: string) => {
    const one = made.all[who];
    if (!one) return null;
    const wait = one.state === "waiting" || one.state === "making";
    return (
      <div className="own-heard wide" aria-busy={one.state === "making"}>
        {one.made && (
          <button
            type="button" className="own-play" aria-label={`${playing === who ? "Stop" : "Listen to"} the new voice of ${name}`}
            onClick={() => play(who, one.made!.url)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={playing === who ? "M7 6h3.5v12H7zM13.5 6H17v12h-3.5z" : "M8 5.5v13l10.5-6.5z"} />
            </svg>
          </button>
        )}
        <span role="status">
          <b>
            {one.state === "making" ? "Making a voice for this face…" : one.state === "waiting" ? "New voice: next in line" : one.state === "failed" ? "No new voice yet" : "New voice from the picture"}
          </b>
          <small>{one.why || one.sound.describe}</small>
        </span>
        {!wait && (
          <button type="button" className="btn ghost tiny" disabled={locked} onClick={() => made.again(who)}>
            {one.made ? "Make another" : "Try again"}
          </button>
        )}
      </div>
    );
  };
  const face = (key: string, name: string, nth: number) =>
    pictures[key] && (key !== "main" || now.mainName.trim() === first.mainName) ? (
      <button
        type="button" className="own-face own-see" title="See full screen" aria-label={`See ${name || "this person"} full screen`}
        onClick={() => setFull({ image: pictures[key], name: name || "No name yet" })}
      >
        <img src={pictures[key]} alt="" />
      </button>
    ) : (
      <i className={`own-face tone-${nth % 4}`} aria-hidden="true">
        {initial(name)}
      </i>
    );

  return (
    <div className="vd-shade">
      <div className="vd-box own-box" role="dialog" aria-modal="true" aria-label={was ? "Edit formula" : "Create formula"}>
        <div className="vd-head">
          <div>
            <strong>{was ? "Edit formula" : "Create formula"}</strong>
            <p>{part === "story" ? "First, what happens in your stories, from start to end." : "Now, who is in your stories, and how they sound."}</p>
          </div>
          <button type="button" className="pick-x" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="own-tabs" role="tablist" aria-label="Parts of the formula">
          <button type="button" role="tab" aria-selected={part === "story"} onClick={() => turn("story")}>
            <b>1</b> Story
          </button>
          <button type="button" role="tab" aria-selected={part === "people"} disabled={writing} onClick={onward}>
            <b>2</b> People and voices
          </button>
        </div>

        <div className="sheet-body own" ref={body}>
          {part === "story" ? (
            <>
              {asking ? (
                <section
                  className="own-ai" aria-label="Let AI write it" aria-busy={writing}
                  onPaste={(e) => {
                    const files = [...e.clipboardData.files];
                    if (!files.length) return;
                    e.preventDefault();
                    void look(files);
                  }}
                >
                  <strong>
                    <Spark /> Let AI write it
                  </strong>
                  <textarea
                    ref={ideaBox} rows={2} autoFocus={!was} value={idea} disabled={locked}
                    aria-label="Your idea"
                    placeholder="Your idea, in Khmer or English. For example: a fish seller who always gets caught lying. It can be as long as you like."
                    onChange={(e) => setIdea(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter is a new line, for somebody writing more than one.
                      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
                      e.preventDefault();
                      void suggest();
                    }}
                  />
                  <div className="own-seen">
                    {seen.map((one, n) => (
                      <span key={one}>
                        <img src={one} alt={`Picture ${n + 1}`} />
                        <button
                          type="button" disabled={locked} aria-label={`Remove picture ${n + 1}`}
                          onClick={() => setSeen(seen.filter((_, at) => at !== n))}
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                    {seen.length < MOST_PICTURES && (
                      <button type="button" className={seen.length ? "own-look more" : "own-look"} disabled={locked} aria-label={seen.length ? "Add another picture" : undefined} onClick={() => chooser.current?.click()}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          {seen.length ? <path d="M12 5v14M5 12h14" /> : <path d="M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9.5h.01" />}
                        </svg>
                        {!seen.length && (
                          <span>
                            <b>Add a picture of your characters</b>
                            <small>The first picture is your main character. AI reads each face and makes a voice to match</small>
                          </span>
                        )}
                      </button>
                    )}
                    <input
                      ref={chooser} type="file" accept="image/*" multiple hidden
                      onChange={(e) => {
                        const files = [...(e.target.files ?? [])];
                        e.target.value = "";
                        void look(files);
                      }}
                    />
                  </div>
                  <div className="own-moods" role="group" aria-label="How it should feel">
                    {MOODS.map((mood) => {
                      const on = moods.includes(mood);
                      return (
                        <button
                          key={mood} type="button" className={on ? "steps-block on" : "steps-block"} aria-pressed={on} disabled={locked}
                          onClick={() => setMoods(on ? moods.filter((one) => one !== mood) : [...moods, mood])}
                        >
                          {mood}
                        </button>
                      );
                    })}
                  </div>
                  <div className="own-ai-go">
                    <span role="status">
                      {writing && pen.paused
                        ? "Paused. Resume carries on writing."
                        : writing
                        ? `${seen.length ? "Looking at the picture and writing" : "Writing"} the story, the people and their voices. This can take a minute.`
                        : seen.length
                          ? `The person in the ${seen.length > 1 ? "first picture" : "picture"} becomes the main character.`
                          : "Your main character is made from your idea too. Then change what you like."}
                    </span>
                    {writing && <WritingButtons writing={pen} />}
                    {!(writing && pen.paused) && (
                      <button type="button" className="btn primary" disabled={locked || (!idea.trim() && !seen.length)} onClick={suggest}>
                        {writing ? "Writing…" : "Write it for me"}
                      </button>
                    )}
                  </div>
                </section>
              ) : (
                <div className="own-ai small">
                  <Spark />
                  <span role="status">
                    {making
                      ? `AI filled in the story and the people. Making ${making === 1 ? "a new voice" : `${making} new voices`}: listen under People and voices.`
                      : before ? "AI filled in the story, the people and their voices. Change anything you like." : "AI can write this from an idea."}
                  </span>
                  {before && (
                    <button
                      type="button" className="btn ghost tiny" disabled={locked}
                      onClick={() => {
                        change(before.form);
                        made.restore(before.voices);
                        setBefore(null);
                        setAsking(true);
                      }}
                    >
                      Undo
                    </button>
                  )}
                  <button type="button" className="btn ghost tiny" disabled={locked} onClick={() => setAsking(true)}>
                    {before ? "Try again" : "Use AI"}
                  </button>
                </div>
              )}
              <label className="field">
                <span>Formula name</span>
                <input
                  type="text" maxLength={60} value={now.name} disabled={locked}
                  aria-invalid={lacks && noName}
                  placeholder="For example: Market fight" onChange={(e) => change({ name: e.target.value })}
                />
              </label>
              {lacks && noName && <p className="own-lacks">Give the formula a name.</p>}
              <div className="own-top">
                <strong>How it is told</strong>
              </div>
              <div className="own-moods" role="group" aria-label="How it is told">
                {TELLINGS.map((one) => (
                  <button
                    key={one.label} type="button" className={now.narrated === one.narrated ? "steps-block on" : "steps-block"}
                    aria-pressed={now.narrated === one.narrated} disabled={locked} onClick={() => change({ narrated: one.narrated })}
                  >
                    {one.label}
                  </button>
                ))}
              </div>
              <p className="hint muted">{TELLINGS.find((one) => one.narrated === now.narrated)?.note}</p>
              <div className="own-top">
                <strong>What happens, step by step</strong>
                <small>Khmer or English</small>
              </div>
              {lacks && noStory && <p className="own-lacks">{noStory}</p>}
              <StorySteps steps={now.steps} disabled={locked} onSteps={(steps) => change({ steps })} />
            </>
          ) : (
            <>
              <div className="own-card">
                {face("main", now.mainName.trim() || called, 0)}
                <label className="own-field">
                  <span>Main character</span>
                  <input
                    type="text" maxLength={40} value={now.mainName} disabled={locked}
                    placeholder="For example: Dara (តារា)"
                    onChange={(e) => {
                      setTypedLead(true);
                      change({ mainName: e.target.value });
                    }}
                  />
                </label>
                {voice("Voice for the main character", now.mainVoice, (key) => change({ mainVoice: key }), options, "main")}
                {heard("main", now.mainName.trim() || called)}
                {!now.mainName.trim() && (
                  <p className="hint muted wide">Leave it empty to use {called}, the one chosen under Character.</p>
                )}
                <label className="own-field wide">
                  <span>How they behave</span>
                  <input
                    type="text" maxLength={600} value={now.main} disabled={locked}
                    placeholder="For example: calm, says little, always right"
                    onChange={(e) => change({ main: e.target.value })}
                  />
                </label>
                {now.mainName.trim() && (
                  <label className="own-field wide">
                    <span>How they look</span>
                    <input
                      type="text" maxLength={600} value={now.mainLook} disabled={locked}
                      placeholder="For example: a girl of ten, short hair, red dress"
                      onChange={(e) => {
                        setTypedLead(true);
                        change({ mainLook: e.target.value });
                      }}
                    />
                  </label>
                )}
              </div>
              {now.rows.map((one, n) => {
                const who = one.name.trim() || `person ${n + 1}`;
                const lacking = lacks && !one.name.trim() && !!one.about.trim();
                return (
                  <div className="own-card" key={one.key}>
                    {face(one.key, one.name.trim(), n + 1)}
                    <label className="own-field">
                      <span>Name</span>
                      <input
                        type="text" maxLength={40} value={one.name} disabled={locked} aria-invalid={lacking}
                        placeholder="For example: Auntie (មីង)"
                        onChange={(e) => row(n, { name: e.target.value })}
                      />
                    </label>
                    {voice(`Voice for ${who}`, one.voice, (key) => row(n, { voice: key }), options, one.key)}
                    <button
                      type="button" className="take-drop own-drop" disabled={locked}
                      title="Remove this person" aria-label={`Remove ${who}`}
                      onClick={() => {
                        change({ rows: now.rows.filter((other) => other !== one) });
                        made.drop(one.key);
                      }}
                    >
                      ✕
                    </button>
                    {heard(one.key, who)}
                    {lacking && <p className="own-lacks wide">Give this person a name.</p>}
                    <label className="own-field wide">
                      <span>Who they are, and how they behave</span>
                      <input
                        type="text" maxLength={600} value={one.about} disabled={locked}
                        placeholder="For example: sells fish, loud, never gives up"
                        onChange={(e) => row(n, { about: e.target.value })}
                      />
                    </label>
                  </div>
                );
              })}
              <div className="own-adds">
                <button
                  type="button" className="steps-add" disabled={locked || now.rows.length >= MOST_PEOPLE}
                  onClick={() => add([{ name: "", about: "" }], now.rows)}
                >
                  {now.rows.length >= MOST_PEOPLE ? `That is the most, ${MOST_PEOPLE} people` : "+ Add person"}
                </button>
                {!was && !people.length && (
                  <button type="button" className="steps-add" disabled={locked} onClick={() => add(TEST_PEOPLE, [])}>
                    Use ក្មួយ, មេភូមិ and អ្នកស្រុក
                  </button>
                )}
              </div>
              <div className="own-card">
                <i className="own-face teller" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M4 10v4h3l5 4V6L7 10H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></svg>
                </i>
                <div className="own-field">
                  <span>Narrator</span>
                  <strong className="own-fixed">Tells the story, never seen</strong>
                </div>
                {voice("Voice for the narrator", now.teller, (key) => change({ teller: key }), [
                  { key: "", label: `${narrator} (Voice setting)`, note: "Changes when the Voice setting changes", hear: options.find((one) => one.label === narrator)?.key },
                  ...options,
                ])}
              </div>
              <p className="hint muted">
                {now.narrated && "One storyteller is chosen under Story, so only the narrator's voice is heard. "}
                Write a name both ways, like Auntie (មីង), and each language uses its own. Choose the drawings for
                these people under Character.
              </p>
            </>
          )}
        </div>

        <audio ref={player} onPause={() => setPlaying("")} onEnded={() => setPlaying("")} />
        {error && <div className="alert own-alert">{error}</div>}
        <div className="vd-foot own-foot">
          {sure ? (
            <>
              <span>{sure === "delete" ? "Delete this formula for good?" : "Close without saving?"}</span>
              <button type="button" className="btn ghost" autoFocus disabled={busy} onClick={() => setSure("")}>
                {sure === "delete" ? "Keep it" : "Keep writing"}
              </button>
              <button type="button" className="btn danger" disabled={busy} onClick={sure === "delete" ? drop : onClose}>
                {sure === "delete" ? "Delete" : "Close"}
              </button>
            </>
          ) : (
            <>
              {was ? (
                <button type="button" className="btn ghost own-delete" disabled={locked} onClick={() => setSure("delete")}>
                  Delete
                </button>
              ) : (
                part === "people" && (
                  <button type="button" className="btn ghost" disabled={locked} onClick={() => turn("story")}>
                    Back
                  </button>
                )
              )}
              <span>{making && part === "people" ? "Saving now keeps the voices picked so far." : ""}</span>
              <button type="button" className="btn ghost" disabled={busy} onClick={close}>
                Cancel
              </button>
              {!was && part === "story" ? (
                <button type="button" className="btn primary" disabled={locked} onClick={onward}>
                  Next: people
                </button>
              ) : (
                <button type="button" className="btn primary" disabled={locked} onClick={save}>
                  {busy ? "Saving…" : was ? "Save" : "Create formula"}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {full && <CastFull {...full} onClose={closeFull} />}
    </div>
  );
}
