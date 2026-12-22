> Engineering notes: why things work the way they do. To run the app, start with the [README](../README.md) or the [full guide](GUIDE.md). "Voice Studio" is the old name of Throughline.

# Voice Studio

A desktop app that speaks typed text in a chosen or cloned voice — **entirely on
your own machine**. Nothing is uploaded. Khmer is fully supported. Built for
product promos: the **commercial voice tuner** directs the read like an ad and
masters it for delivery.
```ssh
./scripts/build-dmg.sh           # build at the current version

./scripts/build-dmg.sh 0.3.0     # set the version first, then build
```

- **UI:** React + TypeScript (Vite)
- **Shell:** Tauri (Rust) — starts/stops the engine, bundles the app
- **Engine:** Python (FastAPI) running **VoxCPM2**

```
React UI  ──HTTP──▶  Python engine (127.0.0.1:8008)  ──▶  VoxCPM2
   ▲                         ▲
   └── Tauri (Rust) starts & stops the engine ──┘
```

## What it does

- **30 languages including Khmer** — the language is detected from the text, so
  there's nothing to select.
- **Eight built-in lead voices** — "main character" rather than utility
  announcer: designed from a description, then cached so the same voice comes
  back every time. One female and seven male registers, from Authority
  (80–130 Hz) to Bright (125–190 Hz).
- **Voice cloning** from a 20–30s clip. A saved clone is offered in the picker
  beside the built-in voices and can be used by anything that drives the
  engine, including Shorts Studio's renders and dubs.
- **Khmer number normalisation** — `ថ្ងៃទី12` → `ថ្ងៃទីដប់ពីរ`,
  `ឆ្នាំ2026` → `ឆ្នាំពីរពាន់ម្ភៃប្រាំមួយ`. Without this, digits come out garbled.
- **Mixed Khmer/English** — each script run is normalised in its own language,
  and the languages are given separate generations where they're long enough to
  stand alone. See [Mixed Khmer and English](#mixed-khmer-and-english).
- **Long-form synthesis** — long text is split into sentence-sized chunks so the
  voice doesn't tear or drift, with the voice pinned across all chunks.
- **Commercial voice tuner** — see below.
- **Share to Telegram and Messenger** — see
  [Sharing to a chat app](#sharing-to-a-chat-app).
- **One short, several languages** — tick the languages you want and the short
  comes out once per language, each with its own script, voice, captions,
  title and hashtags, over one set of pictures. See
  [One short in several languages](#one-short-in-several-languages).
- **Publish to Facebook and TikTok** — neither has an upload API an individual
  can reach, so the engine opens a browser window, you pick the account in it,
  and it attaches, captions, schedules and posts for you. See
  [Facebook and TikTok](#facebook-and-tiktok).
- **Publish a short to YouTube** — connect a Google account once, then review
  the title and description the script already carries and press upload. Send it
  now, or hand it to YouTube with a time to go public — a batch can be spread a
  day or a week apart. See [Publishing to YouTube](#publishing-to-youtube).
- **48 kHz** output.
- **Apache-2.0 model** — commercial use allowed.

## Commercial voice tuner

Two things turn a correct-but-flat read into something you can put behind a
product video.

**Direction.** VoxCPM2 takes a control instruction in parentheses at the start
of the text and uses it to steer delivery while the reference clip still pins
the timbre — so the same voice, built-in or cloned, can read the same line as a
retail spot or as a premium brand tag. Five presets:

| Preset | For |
| --- | --- |
| **High-energy promo** | Launches, discounts, limited offers |
| **Premium brand** | Calm and deliberate; makes the product sound expensive |
| **Friendly explainer** | Demos, how-it-works, app walkthroughs |
| **Announcer** | Event spots, anything with a deadline |
| **Testimonial** | Sincere and unpolished, like a real customer |

**Energy** (1–5) and **pace** add their own phrases to the instruction and
nudge the guidance scale; each preset starts at the settings that suit it, so
picking one is enough. The panel shows the exact instruction being sent.

**What pace can and cannot do.** Pace is two things: a phrase in the
instruction ("slower, deliberate pace") and the silence left between
sentences — 0.30s slow, 0.18s natural, 0.10s fast
([styles.py](../python/styles.py)). The pause is the part that always lands. The
phrase is only a nudge, because the speaking rate inside a sentence is carried
mostly by the reference clip the voice is pinned to, and that clip does not
change with the setting. So pace moves the overall length of a read, not the
tempo of a given line. Anything that has to hit an exact duration — dubbing a
line onto the original speaker's beat, for one — stretches the finished audio
instead of asking for a different pace.

**Mastering.** The raw output has wide level swings, thin presence, no fixed
delivery level and peaks wherever the model put them. The chain is

```
trim + fade → high-pass → low-shelf cut → presence peak → air shelf
            → de-ess → expander → compress → loudness normalise → limit
```

The **expander** pushes down whatever sits below the speech, so the gaps go
quiet. It is an expander rather than a gate — below the threshold everything is
pushed further down instead of being cut off, so a trailing word fades out
instead of being chopped. Its threshold is relative to the clip's own speech
level, so a quiet read and a loud one are treated the same.

How much it does depends on the source. On a noisy input it is worth about
18 dB in the pauses; on the built-in voices, whose output already sits 70 dB
below the speech between words, it is worth 6 dB on one take and under 1 dB on
another. It earns its place on **cloned** voices, where room tone or hiss from
the uploaded sample carries through into every take — not on the built-ins,
where the audible gains come from the levelling, the presence and air lifts and
the loudness normalisation instead.

Loudness is measured per **ITU-R BS.1770-4** (K-weighted, gated) — the same
metric streaming platforms normalise to — so the targets mean what they do
everywhere else:

| Voicing | Target | Use |
| --- | --- | --- |
| **Clear & clean** | -16 LUFS | Cleans and opens out without sounding produced |
| **Light polish** | -18 LUFS | Gentler still; keeps the character |
| **Broadcast** | -16 LUFS | Even and present; the tuner's default |
| **Punchy ad** | -14 LUFS | Dense and forward, for short spots |
| **Off** | — | No processing at all, for comparison |

Mastering is **independent of the direction**: switching off the performance
leaves the read undirected but still cleaned, because shipping a raw read is
never the goal. Pick **Off** explicitly to bypass it.

The ceiling is a **true-peak** figure, so the limiter detects on the 4×
oversampled signal: a waveform held at -1 dBFS sample-peak still reconstructs
to about -0.4 dBTP between samples.

The limiter runs *after* the loudness normalisation, so whatever it takes off
the peaks comes off the loudness too and the delivered level can sit up to
about 1 LU under the target — measured at -17.1 LUFS against a -16 target on a
dense take. The target is what the chain aims for; the Result card reports what
it actually achieved, which is the number to trust.

### Keeping one voice across a long script

Each sentence is a separate generation, so nothing inherently forces sentence
five to sound like the same person as sentence one. Three things hold it
together.

**A reference the voice can actually hold on to.** See the next section — it is
the largest factor by some way, so it is worth reading first.

**Continuation cloning, when it can be used.** Given a reference clip *and its
exact transcript*, VoxCPM2 clones by continuation and holds the voice markedly
steadier. The built-in voices qualify for free: the transcript is whatever they
were designed from. Pitch spread over the same eight-sentence script, with a
badly- and a well-rolled reference:

| mode | poor reference | good reference |
| --- | --- | --- |
| reference only, undirected | 113 Hz | — |
| **reference + transcript, undirected** | 79 Hz | **40 Hz** |
| reference only, directed | 138 Hz | 63 Hz |

Both axes matter, and they are independent: the reference roughly halves it, the
transcript takes off another third.

**It cannot be combined with a style instruction.** In continuation mode the
text is treated as following on from the prompt transcript, so the parenthetical
stops being an instruction and gets read out loud, once per chunk — the same
script came back as 90 seconds of audio instead of 19. So a directed read drops
the prompt and relies on the reference alone, which is also the mode that drifts
most, which is why the next part matters.

Directing only the first sentence and then anchoring the rest to *that* audio
was tried, to get the performance from the prompt instead of restating it. It
works — nothing is read aloud and the pace does carry — but consistency came out
*worse* than simply directing every sentence (74 Hz spread against 63 Hz), so it
isn't used.

**Re-rolling the sentences that don't match.** Every chunk is fingerprinted —
median f0 in semitones, plus mean-MFCC distance — and compared against *the
median of the other chunks*, not against the reference clip. That distinction is
the whole trick: every chunk sits some way off the reference, fairly uniformly,
so measuring against it would re-roll nearly everything. What a listener
notices is one sentence not matching its neighbours. Outliers are generated
again and the closest take kept; a consistent read costs nothing extra. See
[consistency.py](../python/consistency.py).

**Matching their levels.** Chunk loudnesses also drift, so they are measured
and pulled together (by up to 6 dB) before being joined.

### Cleaning an imported sample

VoxCPM2 clones the *sound* of the reference, not only the speaker. Whatever is
behind the voice — traffic, a fan, music from the next room — is part of that
sound, so it is learned along with the person and reappears underneath every
sentence the model later speaks. A sample recorded on a phone in a shop gives
a clone that is permanently in that shop.

So imported samples are cleaned on the way in, automatically
(`python/denoise.py`). Measured on a real 26-second phone recording with music
behind it:

| | reference | speech generated from it |
| --- | --- | --- |
| before | 10.7 dB SNR, floor -24.1 dBFS | 21.0 dB SNR, floor -17.1 dBFS |
| after | **34.0 dB SNR**, floor -48.2 dBFS | **47.3 dB SNR**, floor -43.5 dBFS |

47 dB puts a cloned voice level with the built-in ones, which measure 47-50 dB.

The chain is separation (Demucs) → high-pass at 65 Hz → residual spectral gate
→ trim the ends → normalise. Separation is the part that matters and the only
slow step, about 10 s for a 26 s clip on the CPU; it runs on the CPU on purpose,
since the GPU may be holding the 9 GB voice model.

Three things worth knowing:

- **It is skipped on samples that are already clean.** The threshold is 25 dB
  SNR, which sits in the empty middle of the gap between the noisy samples
  measured here (10.7 and 16.2 dB) and the clean ones (31.3 and 43.0 dB).
  Separating a clean sample risks taking more away than it gives.
- **The high-pass is at 65 Hz, not 100 Hz.** 100 Hz would be far better against
  rumble, and would thin out exactly the low male voices it is meant to help —
  a low male fundamental reaches down to about 80 Hz.
- **The original upload is kept** beside the cleaned `.clean.wav`. Cleaning is
  a lossy judgement call, and `POST /voices` takes `clean=false` to skip it.

This reduces, but does not replace, the mastering noise gate described above:
the gate still catches what the model itself generates between words.

### The built-in voices

All eight are designed from a description rather than shipped as audio, since
VoxCPM2 can invent a voice from text alone:

| | Group | Variant | f0 target |
| --- | --- | --- | --- |
| **Lead female** | Female | Lead | 165–265 Hz |
| **Lead male** | Male | Lead (30s) | 90–150 Hz |
| **Young male** | Male | Young (23) | 115–175 Hz |
| **Authority** | Male | Authority (late 40s) | 80–130 Hz |
| **Gentle** | Male | Gentle (30s) | 100–155 Hz |
| **Bright** | Male | Bright (26) | 125–190 Hz |
| **Rough** | Male | Rough (40s) | 85–135 Hz |
| **Elder** | Male | Elder (65) | 95–145 Hz |

The descriptions themselves are in [voices.py](../python/voices.py); each is a
sentence of gender, age, tone and pace handed to VoxCPM2's voice design.

The picker shows one button per `group` and a dropdown for that group's
variants, so **Male** carries both male voices rather than each voice taking its
own button. The variant chosen in a group is remembered when switching away and
back.

Adding a voice is a dict entry in [voices.py](../python/voices.py) — the engine
serves the table to the interface, so nothing in the frontend changes. Give it
an `f0_range` that doesn't sit on top of an existing voice's, or the two
converge on the same register and there's no point having both. `group` and
`variant` are presentation only and deliberately excluded from the cache
fingerprint, so renaming them doesn't trigger a redesign.

**The engine reads this table once, at startup.** After editing it, restart the
app — the frontend hot-reloads but the Python process does not.

A designed voice is re-rolled on every call, which would mean a different
person reading each sentence — so the description is rendered once and that
clip becomes the timbre reference for everything afterwards. The cache name
carries a fingerprint of the description and the design settings, so editing
[voices.py](../python/voices.py) regenerates it instead of silently serving the
old voice forever.

This is the single biggest factor in whether a long read holds together.
Measured over an eight-sentence script, a poorly-rolled reference gave a 79 Hz
pitch spread undirected and 138 Hz directed; a well-chosen one gave 40 Hz and
63 Hz. Which is why the clip is not left to a single roll. Voice design varies a lot run to run — the same female description
measured 195 Hz once and 351 Hz another time, and the same male wording gave
74 Hz and then 87 Hz. So three takes are designed and the best-measuring one is
kept, scored on whether the fundamental landed in the range the voice is meant
to occupy and on how much of the clip is steadily pitched (a creaky reference
passes its wobble to everything cloned from it). That makes first launch about
three times longer for the two built-ins, once ever.

Wording matters more than it looks. "Deep and resonant with a rich chest tone"
dragged the male voice down to a 74–87 Hz boom with the sub-100 Hz band louder
than its own formants; naming an age instead put it at a normal 103 Hz with the
steadiest periodicity of any take measured.

The cached clip is conditioned before being stored — **level and rumble only**.
Nothing tonal: a reference is cloned *from*, so presence or air added there
would be baked into every take made with that voice.

### Mixed Khmer and English

Khmer product copy is full of English words — `ជ្រើសរើសយក Food & Drink រួចចុច
Button Create my store`. Two things were wrong with how that was handled.

**English numbers were spoken in Khmer.** The old code asked "does this text
contain any Khmer?" and, if so, ran Khmer number normalisation over the whole
string, English included:

| input | was | now |
| --- | --- | --- |
| `Save 50% today ជា` | `Save ហាសិបភាគរយ today ជា` | `Save 50 percent today ជា` |
| `Costs $20 ជា` | `Costs ដុល្លារម្ភៃ ជា` | `Costs 20 dollars ជា` |

Text is now normalised run by run, each in its own language. Digits and symbols
join the run they sit in, so `50%` stays Khmer in `តម្លៃ 50%` and English in
`Save 50% today`. English shorthand is spelled out too (`&` → `and`, `u` →
`you`), since the model mumbles bare symbols and single letters.

**One generation had to code-switch repeatedly.** A chunk like the example above
switches language three times inside a single utterance, and the losing language
comes out in the other one's phonetics — a Khmer recogniser transcribed "Food
and Drink" as `ហ្វួត អ៊នរីង` and "Create my store" as `គ្រី អេទ ម៉ៃស្ទោ`. That is
what makes embedded English hard to follow: a speech recogniser still recovers
the words, because it tolerates accent, but a listener expecting English does
not.

Each language now gets its own generation where the runs are long enough to
stand alone, with the reference clip keeping it the same voice throughout. Runs
shorter than 20 characters are merged back into a neighbour, because on their
own they render as padding or a repeat — "Food and Drink" alone came back as
near-silence. So densely interleaved copy, a couple of English words per Khmer
phrase, stays mixed by design: splitting it trades an accent problem for a worse
one. Copy with substantial runs separates cleanly.

**What is still imperfect.** Short English fragments embedded in Khmer are read
with Khmer phonetics, and no text-level change fixes that — the model infers
pronunciation from the surrounding language. Synthesised on their own the same
fragments are word-perfect. If embedded English matters more than compactness,
give it room: a full English sentence between Khmer sentences is rendered as
English, a two-word label inside a Khmer phrase is not.

## Sharing to a chat app

The **Telegram voice** and **Messenger** buttons under a finished clip encode it
into the format that app expects, copy it to the clipboard as a file, and bring
that app to the front. Pick a chat and press ⌘V.

The paste is not laziness — neither service will take a file from a desktop app:

- **Telegram** has exactly one programmatic route, the Bot API's `sendVoice`,
  which needs a bot registered with `@BotFather` and its token and a chat id
  stored in the app. That route is the only way to produce a true voice-message
  bubble; a dragged file arrives as an audio message instead, whatever its
  format.
- **Messenger** has no route at all. Its Send API is for *Pages* replying to
  someone who messaged them first, inside a 24-hour window — it cannot send as
  you, to a friend. The Send Dialog shares a public link, not a file, and a
  `127.0.0.1` URL is not reachable from Facebook's servers.

So the buttons automate everything except the paste. What each one writes:

| Button | Format | Why |
| --- | --- | --- |
| Telegram voice | OGG/Opus, mono, 32 kbit/s, VoIP-tuned | What Telegram's own recorder sends, and the only format it treats as voice |
| Messenger | AAC in an `.m4a`, 128 kbit/s | What Messenger's own recorder produces |

`ffmpeg` does the encoding when it's on `PATH`. Without it, libsndfile stands
in — it writes Opus too, so Telegram is unaffected, and MP3 replaces AAC for
Messenger, which accepts it. The button tells you which format it wrote.

Exports are cached next to the clip and pruned along with it, so re-sharing the
same take is instant.

### Why raising the app is not a URL

A desktop app's URL scheme only activates it when it is **not** already
running. `tg://` carries no action, so macOS delivers it to the running
Telegram, which has nothing to do and stays where it is — the button appears to
do nothing while Telegram sits open behind the window. So `share_to_chat_app`
in `lib.rs` uses `open -b <bundle id>`, which activates the app either way, and
falls back to the web client only when no bundle id resolves. Telegram Desktop
also ships no share extension, so the macOS share sheet is not an option.

The clipboard copy is `NSPasteboard` holding a file *reference*, exactly what
Finder's ⌘C puts there — which is why the chat app attaches the file rather
than pasting a wall of bytes. If the clipboard ever refuses it, the button
falls back to revealing the file in Finder to drag.

Both of these send audio off your machine, which is the one thing the engine
otherwise never does.

## One short in several languages

On the **Shorts** page and on **Batch** there is one **Languages** control: a
row of chips. Tick Khmer and English and the run makes two videos — a Khmer
one and an English one — each with its own narration, captions, title, caption
and hashtags. Tick one and it behaves exactly as it always did. At least one
is always on, and six is the most a run will make.

There is no separate "which language is the original" box, because it is not a
decision worth making. The first language ticked is the one Claude writes from
the idea; the others are that same script **said again** — same scenes, same
order, same pictures, rewritten to sound native rather than translated.

**Every script is written before anything is drawn**, and each gets its own tab
above the Title field. So the English is there to read, correct and approve
while changing it is free, instead of appearing for the first time in a
finished video. The tab Claude wrote from the idea is marked `written`.

Inside a tab, the narration, title, caption and hashtags are that language's
own. Adding, removing or reordering a scene changes every language at once,
and so does editing a picture prompt — the languages share one set of
pictures, matched by scene number, so their scene lists have to stay in step.
Speaking a line to hear it is per language too: a take you made on the English
tab shows on the English tab.

Ticking a new language on while a script is already written says it again in
that language straight away. Ticking one off drops its script, so it cannot
come back stale later.

That sharing is the whole reason a second language is cheap. Drawing the
pictures is about forty seconds of this Mac's GPU each and the bulk of a
render, so a ten-scene short spends roughly seven minutes drawing and a couple
of minutes speaking. Every language after the first costs only a retelling and
its own narration — about a quarter of the first video's time.

Each line is handed the seconds its original occupies and a budget for that
many seconds at the new language's own pace, so the retold video comes out at
about the same length instead of a third longer. The budget is guidance, never
a cut: a scene's picture is held for exactly as long as its line takes, so a
line that runs over makes the video slightly longer and never loses sync.

A few things worth knowing:

- **The hook and the call to action are retold as a hook and a call to
  action**, not translated literally. The sentence that stops a scroll in
  Khmer is usually not the sentence that stops one in English.
- **The script you are looking at and the videos you want are separate.**
  Write a Khmer script, then untick Khmer and tick only English, and you get
  one English video retold from the Khmer words — not a Khmer video with an
  English label.
- **One language failing is its own.** If the English retelling is refused or
  the voice engine drops out halfway through it, the Khmer video is still
  made and the page says which language did not come out and why. A retelling
  that fails while writing leaves the others alone, and the render tries that
  one again on its own.
- **What you approved is what gets rendered.** The scripts on the page travel
  with the render, so an edit to the English tab is in the English video. The
  engine only writes a retelling itself when it was sent none — a Batch run,
  or an older page.
- While a run is going, a row of pills shows where each language has got to:
  writing it, rendering, done, or did not come out.
- Each file remembers what it is spoken in, so the library, the result list
  and the publish rows all label them — two cuts of one short are otherwise
  impossible to tell apart without playing them.
- **Opening one from the library opens all of them.** A short made in two
  languages is two files; clicking either brings back both scripts in their
  tabs, both sets of spoken lines, both videos, and ticks both chips. Each
  file records the run that made it, which is what ties them together — a
  batch numbers its videos the same way, so the ids alone could not.

On **Batch** the same control applies to every idea, so ten ideas in two
languages is twenty videos, with the pictures still drawn once per idea.

## Publishing to YouTube

Under a finished short — one on the **Shorts** page, or the whole run on
**Batch** — there is a **Publish to YouTube** panel. Connect a Google account
once, read the title and description it has already filled in, and press one
button. A batch goes up one video after another.

Nothing is written for you twice: the title, caption and hashtags come from the
script the engine wrote for that exact video and saved beside it, so the fields
start as the words that were already chosen for it. `#Shorts` is appended, and
the tag list is capped at fifteen — past fifteen YouTube ignores every hashtag
in a description, so going over throws away the ones that mattered.

**Only YouTube.** Facebook and TikTok both require an app review before they
will let an unaudited application post anything, which makes each of them a
project rather than a button. Google lets someone upload to their own channel
on the strength of their own sign-in.

### How the sign-in works

Authorization code + PKCE + a loopback redirect — the flow Google documents for
a *Desktop app* client. Google's own page opens in your real browser; this app
never draws a login form and never sees a password. The access token is kept in
Rust and written to `<app data>/youtube-accounts/<id>.json` (mode `0600` on
macOS); it never crosses into the window. Only two scopes are asked for:

| Scope | For |
| --- | --- |
| `youtube.upload` | putting a video on your own channel — no Google review needed for that |
| `youtube.readonly` | showing *which* channel it will land on; `youtube.upload` alone cannot read `channels.list?mine=true` |

Several accounts can be connected at once, which is how one video reaches
several channels: Google's account chooser is shown every time, so adding a
second does not sign the first one out.

### Sending it now, or at a time you choose

**When** on the panel has two settings. *Now* is what it always did. *Schedule*
hands the video to YouTube straight away and names the moment it should become
public — YouTube holds it and publishes it itself, so this app does not have to
be running, or even installed, when the time comes.

Three things about `status.publishAt` shape how the panel behaves:

- **It is only honoured on a private video.** YouTube's own documentation says
  the field "can be set only if the video's privacy status is `private`". So
  choosing *Schedule* takes **Who can see it** off the panel rather than leaving
  a control that would be quietly ignored: a scheduled video is private, by
  definition, until its time.
- **A time in the past is not an error.** YouTube's rule is that "scheduling a
  time in the past publishes the video immediately" — it does not refuse, it
  posts. That is the one mistake worth catching twice: the panel will not let
  the button be pressed with a time that has gone, and Rust checks the instant
  again before the file is opened, failing that one video rather than publishing
  it early.
- **The time is sent as an instant, not as words.** What the page holds is a
  local wall-clock time; it is turned into epoch milliseconds in the window,
  where the clock and the time zone are, and into RFC 3339 in Rust. Nothing in
  between has to agree about what time zone you are in.

The date is picked from a calendar the app draws itself, and the time from an
hour, a minute and AM or PM. That is not decoration: `<input
type="datetime-local">` draws itself differently in every browser, puts the
date parts in whatever order the machine's locale wants, and offers a 24-hour
clock however the rest of the app reads. Days that have gone are greyed out,
and on today so are the hours — the calendar will not offer a time it would
then have to refuse.

For a batch there is a second control, **Then**, which spreads the run out —
an hour, half a day, a day, a week between one video and the next. The gaps are
counted over the videos actually ticked, so unticking the third closes the gap
instead of leaving a hole. A scheduled run that is due very soon says so: ten
videos take longer to upload than ten minutes, and the ones that arrive after
their moment are refused rather than published early.

Once sent, each row says **Scheduled** and the date it turns public, and the
footer says when the first and last of them go out.

### The two things YouTube asks on every upload

Both are sent on every insert rather than left to the channel's default, and
both start switched on in the panel:

| Switch | Field | What it does |
| --- | --- | --- |
| For kids | `status.selfDeclaredMadeForKids` | A declaration under COPPA. It also turns off the video's comments, its notifications to subscribers and its personalised ads. |
| Made with AI | `status.containsSyntheticMedia` | Puts the "altered or synthetic content" label under the video. |

They start on because that is what this app makes — videos for children,
narrated by a synthetic voice over pictures a model drew — but they stay
controls rather than constants, because each is a statement about the film
and not a display setting. `madeForKids` is read-only and sending it does
nothing; the declaration goes in `selfDeclaredMadeForKids`.

`videos.list` does not reliably read `containsSyntheticMedia` back, so what
the panel sent is the only record of it the app has. That is why a published
row carries a pill for each thing it declared.

### Setting up the Google client

The app has to say which application is asking. Copy `.env.example` to `.env`
and fill in `GOOGLE_CLIENT_ID` (and the `GOOGLE_CLIENT_SECRET` Google issues
even for desktop clients — RFC 8252 §8.5 says it is not confidential in an
installed app, and PKCE is what secures the flow). `.env.example` walks through
making one in the Google Cloud console.

`src-tauri/build.rs` compiles those two values in, because a packaged app has no
`.env` beside it to read at runtime — the working directory of an app launched
from Finder is not the project folder. A real environment variable of the same
name wins, which is how CI passes them in as repository secrets. With neither,
the panel says plainly that the build cannot reach YouTube rather than offering
a button that fails.

### One thing to expect on the first upload

**While the Google Cloud project has not passed YouTube's API audit, YouTube
forces every upload made through the API to `private`**, whatever privacy was
asked for. The upload really worked and the video really is on the channel — it
is just private. The panel reads the privacy back off YouTube's own answer and
says so when the two differ, instead of claiming a video went out publicly when
it did not. Switch it in YouTube Studio, or apply for the audit once.

This does not affect scheduling: a scheduled video is meant to be private, and
the publish time YouTube was given still stands.

## Facebook and TikTok

Under the YouTube panel there is a second one: **Publish to Facebook and
TikTok**. It asks the same questions — what the caption says, now or at a
time — and works in a visibly different way, which is why it is a separate
panel rather than two more switches on the first.

**Why a browser and not an API.** Google lets somebody upload to their own
channel on the strength of their own sign-in. Neither of these two will: both
gate uploading behind an app review with a business verification behind it.
So the engine opens a real browser window and uses the page you would use.

**The window is yours, and you sign in once.** It stays visible the whole
time. Sign in in that window, and switch to the Page or the TikTok account you
want to post as — this app never changes that for you.

The session is then kept for good. Each platform gets its own browser profile
under the engine's `data/accounts/`, which is ordinary storage rather than the
scratch folder renders write to and delete, so nothing tidying up takes your
login with it. The same browser is used every time, because opening a profile
in a different one is how these sites decide to sign you out; a lock left
behind by a browser that crashed is cleared rather than mistaken for a dead
session; and "signed in" on the card is read from the platform's own session
cookie, so it means what it says. The only thing that signs you out is
**Forget** on the card.

Press the button and it attaches the video, writes the caption, sets the
schedule and posts, one video after another, with a log underneath saying what
it is doing. You can stop it at any point. The caption is the title as its
first line and the rest underneath, because neither platform has a title box;
if it is too long for the platform, the middle goes and the hashtags stay.

**The caption is pasted, not typed.** Khmer loses its vowels and subscripts
when it is typed into these editors one key at a time — a caption went up
reading `អនកកលឿនបំផុត` instead of `អ្នកកំពុងហោះលឿនបំផុត`. It is pasted now,
and read back afterwards: if a letter went missing, the post stops rather than
going out broken.

**It never waits on you.** Pressing Post is the app's job and so is
everything after it. If a press lands and nothing happens — which looks
exactly like success from the outside — it presses the way a keyboard user
would before giving up, and says which worked.

**It answers the questions for you.** Pressing Post is often not the last
press: TikTok keeps checking a video for about ten minutes after it goes up,
and if you press Post before that finishes it asks "Continue to post?" —
Cancel, or Post now. Facebook has its own versions. The browser answers those
and carries on, and the log says what it agreed to on your behalf. Only a
short list of exact words is ever pressed, so "Discard" and "Delete" sitting
in the same box are never touched.

**It only says *done* when the site says so.** If the post goes through
without any confirmation this can read, the row turns amber and says *check
it* rather than done, with a picture of the page at that moment. Pressing the
button is not the same as having posted, and the panel should not pretend
otherwise.

Scheduling is the platform's own, so it does not need this app running
afterwards. Their windows differ — TikTok is generally about ten days,
Facebook about a month, and both refuse anything in the next quarter of an
hour — and the panel says so before the button rather than after.

**When it breaks, and it will.** These are pages nobody here owns, and both
companies rewrite them without notice. Nothing is written as one selector that
has to work; each step is a list of ways to find its target, accessible roles
and visible words first. When one fails, the panel names the step, keeps a
screenshot of the page as it was, and leaves the browser open where it
stopped — so the post can be finished by hand and the step fixed in a line.

## Responsible use

Only clone voices you have permission to use — your own, or someone who has
agreed. Don't impersonate real people without consent.

## Prerequisites

- **Rust** (stable) and **Node 18+**
- **Python 3.11** (`brew install python@3.11`) — the system 3.9 is too old
- Apple Silicon uses the GPU through PyTorch's MPS backend automatically

## One-time setup

```bash
cd python
python3.11 -m venv .venv-voxcpm
.venv-voxcpm/bin/pip install --upgrade pip
.venv-voxcpm/bin/pip install -r requirements.txt

cd ..
npm install
```

The first run downloads the VoxCPM2 weights (~5 GB) into
`~/.cache/huggingface`. That happens once.

## Run

```bash
npm run tauri dev
```

The badge top-right shows **Starting engine…** → **Engine ready**. Then pick a
voice, pick a tuner preset, type your copy (Khmer or otherwise), and click
**Generate speech**. The clip plays in the Result card, which reports the
delivered loudness and true peak; **Save WAV…** opens a native save dialog.

## Notes

- **Speed:** roughly 1.8× realtime on Apple Silicon — a 10s clip takes ~18s.
- **Memory, and the CPU fallback.** VoxCPM2 is a 2B-parameter model that loads
  in float32 — around 9 GB. The MPS allocator's ceiling is a fraction of the
  machine's memory, and on a 16 GB Mac that works out at roughly 9 GB, so the
  load dies partway through:

  ```
  RuntimeError: MPS backend out of memory (MPS allocated: 9.05 GiB, max allowed: 9.07 GiB)
  ```

  The engine now treats that as a fallback rather than a failure: it catches the
  out-of-memory error, releases what it allocated, and reloads on the CPU, which
  has no such ceiling. `/health` then reports `"device": "cpu"` and says why, so
  the app shows it instead of leaving someone wondering. A 24 GB machine never
  reaches the fallback.

  That choice is the user's, not just a fallback. **How it runs**, on the engine
  screen, offers three modes, saved in `data/settings.json` and applied when the
  engine starts — changing it restarts the engine:

  | mode | what it does |
  |---|---|
  | `auto` | GPU when the model fits, CPU when it does not. The default. |
  | `cpu` | Never use the GPU. Slower, but always fits. |
  | `gpu-unlimited` | GPU past its ceiling, swapping to disk. Faster on 16 GB, but PyTorch warns it may make the machine unresponsive. |

  The screen also states how much memory the machine has and what that means
  for the choice, so nobody has to guess. `gpu-unlimited` sets **both** MPS
  watermark ratios to `0.0`: leaving the low one at its 1.4 default while the
  high one is 0.0 is rejected as an invalid pair, which looks exactly like a
  crash on startup.

  `VOICE_DEVICE=mps` or `VOICE_DEVICE=cpu` forces the device for an engine run
  from a terminal, bypassing the saved mode and the fallback.
- **Speed:** measured 3.92 s of audio generated in 8 s on MPS — 2.0× realtime.
  Run two engines at once and both slow down by around 6×, because two 9 GB
  models do not fit in 24 GB; that is memory pressure, not the device.
- **Run the engine alone** (useful for reading errors):
  `cd python && .venv-voxcpm/bin/python server.py`, then `curl localhost:8008/health`.
  Use `VOICE_PORT=8009` to run it beside the app.
- **Generated clips live in `python/data/out/`** (the 20 most recent) and the UI
  plays them from `http://127.0.0.1:8008/audio/<id>.wav`. They are *not* passed
  to the webview as `blob:` URLs: WKWebView needs a URL it can make byte-range
  requests against, and it ignores `<a download>` entirely — so saving goes
  through a native dialog in Rust (`save_audio`) instead of an anchor.
- **Whisper is deliberately not used.** It was tried for auto-transcribing voice
  samples, but it fails badly on Khmer (it returns repeated garbage), so the
  transcript field is optional and typed by hand instead.

## Checks

```
npm test        src/shortsApi.test.mts — which library files are one short, and
                the YouTube draft
                src/clock.test.mts — the publish-time arithmetic: local time
                that never touches UTC, midnight and noon on a twelve-hour
                clock, and the shape of a month's grid
npm run build   tsc, then vite
```

The engine beside this app has its own: `npm run check` in `shorts-studio`.

## Project layout

```
src/
  App.tsx             the interface, including first-run engine setup
  engine.ts           client for the Python engine (HTTP)
  install.ts          client for the Rust side: install / start the engine
src/Block.tsx         one card, foldable; every section on a page is one
src/Publish.tsx       the Publish to YouTube panel (Shorts and Batch)
src/Social.tsx        the Facebook and TikTok panel, posted through a browser
src/socialApi.ts      client for the engine's browser-driven posting
src/panelBits.ts      the few things both publishing panels share
src/When.tsx          the calendar and the twelve-hour clock, for scheduling
src/clock.ts          the date maths behind it, kept apart so it can be tested
src/youtube.ts        client for the Rust side: accounts, upload, the draft
src-tauri/src/lib.rs  finds, installs, starts and stops the engine; saves clips
src-tauri/src/youtube/
  oauth.rs            Google sign-in: PKCE, the loopback redirect, refreshing
  api.rs              channels.list and the resumable upload
  store.rs            where connected accounts are kept
python/
  server.py           FastAPI engine: /health, /voices, /tts, /audio, /tuner, /export
  share.py            re-encodes a clip for Telegram (Opus) or Messenger (AAC)
  khmer_normalize.py  Khmer numbers/dates → spoken words
  longform.py         sentence chunking, voice pinning, re-rolls, level matching
  consistency.py      is this sentence the same voice as the others?
  voices.py           the built-in lead voices + their design cache
  styles.py           commercial tuner presets → VoxCPM2 control instruction
  mastering.py        BS.1770 loudness + the mastering chain
  denoise.py          strips background from an imported cloning sample
  requirements.txt
```

## Building a distributable app

```bash
npm run tauri build
```

Artifacts land under `src-tauri/target/release/bundle/`:

```
macos/Voice Studio.app                 the app
dmg/Voice Studio_0.1.0_aarch64.dmg     what you hand to someone else
```

`aarch64` is Apple Silicon, and a build only runs on the architecture it was
built for. For an Intel Mac: `npm run tauri build --target x86_64-apple-darwin`.

### What is in the bundle, and what isn't

The `.app` carries the interface plus the engine's **Python sources** — about
80 KB of `.py` files, listed under `bundle.resources` in
`src-tauri/tauri.conf.json`. It does not carry the engine itself.

That is deliberate. VoxCPM2 on PyTorch is about 420 MB of wheels that unpack to
roughly 2 GB — `libtorch_cpu.dylib` alone is 402 MB of that — and the voice
model it loads is another 5 GB. Sending someone a 7 GB payload to install a
4 MB app makes no sense when none of those 7 GB are specific to your machine — and GitHub won't take the
wheels either, which is what the `.gitignore` rule about `python/.venv-*/` is
there to prevent.

So the engine installs itself on first launch. The app opens on a checklist of
the libraries it needs, each with its own **Install** button, plus **Install
all** for one click. It looks for a Python 3.10–3.13 already on the machine,
builds a virtualenv, and streams pip's own output into the window while it
works — several silent minutes behind a spinner is indistinguishable from a
hang, which is when people force-quit. When every row is ticked it says the
engine is ready and offers to start it.

The list, and the description under each library, are read from
`python/requirements.txt` — the comment block above each entry is what the UI
shows. Add a requirement there and it appears in the checklist with its
explanation, with nothing to change in the interface.

Installing one at a time is slower than `pip install -r` in one go, because
`voxcpm` pulls in most of the others as dependencies and the remaining rows
then finish instantly. It is worth it for being able to see what is going onto
the machine, and for a failure leaving only one row to retry.

Once everything is installed the checklist is still reachable, from **Engine
libraries…** under the status badge.

| | lives in |
|---|---|
| The app | `/Applications/Voice Studio.app` |
| Engine virtualenv (~2.1 GB) | `~/Library/Application Support/com.sotheareach.voice-clone-tts/engine/` |
| Clips, designed voices, uploads | `~/Library/Application Support/com.sotheareach.voice-clone-tts/data/` |
| Voice model (~5 GB) | `~/.cache/huggingface/` |

Deleting those three removes everything the app ever wrote. Nothing is
installed outside the user's home directory, and nothing needs admin rights.

Ship a new version with changed `requirements.txt` and the app notices: it
compares the file against `engine/installed.json` and offers to update the
virtualenv, with **Use it as it is** to carry on regardless.

If an engine is already answering on port 8008 — one started by hand, or a
leftover from `npm run tauri dev` — the app uses it and never asks to install
anything. That is worth knowing when testing the DMG on your own machine: quit
the dev engine first, or you will not see the setup card at all.

```bash
pkill -f 'python/server.py'       # frees the port so first-run setup appears
```

In development none of this applies — `npm run tauri dev` uses
`python/.venv-voxcpm` directly and writes to `python/data`, so your working
engine is never touched by the installer.

### When the engine misbehaves

The app installs in the GUI, but the same install runs from a terminal:

```bash
cd "/Applications/Voice Studio.app/Contents/MacOS"
./voice-clone-tts --list-libraries                        # the checklist, as JSON
./voice-clone-tts --install-engine                        # every library
./voice-clone-tts --install-library 'scipy>=1.11'         # one row of the list
./voice-clone-tts --engine-mode                           # the saved mode, and the RAM
./voice-clone-tts --engine-mode cpu                       # save a mode
```

Each runs exactly the code the matching button runs, prints every step, and
exits non-zero on failure — the quickest way to see *why* an install failed on
someone else's machine. The in-app log shows the same lines, but a terminal
keeps them after the app closes. `--install-library` only accepts a line that
is actually in the engine's requirements.

The engine's own output goes to `engine.log` beside the clips, in
`~/Library/Application Support/com.sotheareach.voice-clone-tts/data/`. It is
rewritten on each launch, so it always describes the current run.

It is written to a *file* deliberately. Inheriting the app's stdio would mean
writing into a pipe, and a pipe outlives its reader: once whatever started the
engine exits, the engine's next log line raises `BrokenPipeError`. That turned
every synthesis into `Synthesis failed: [Errno 32] Broken pipe`, because
VoxCPM2 draws a progress bar on stderr while it generates — a log line failing
the work it was describing. The engine now also wraps its own streams so a
write can never raise, which covers an engine someone started by hand from a
terminal that has since closed.

If the engine is installed but nothing answers within twenty seconds, the app
stops waiting and offers **Start it again** and **Reinstall the engine**. The
usual cause is a Python upgrade: a virtualenv links to the exact interpreter it
was built from, so `brew upgrade python@3.11` can leave the venv pointing at a
framework that has moved. Reinstalling rebuilds it against the current Python.

### Signing: ad-hoc, not notarised

`bundle.macOS.signingIdentity` is `"-"`, which ad-hoc signs the bundle: no Apple
account, no certificate, but a real `_CodeSignature/CodeResources` sealing the
app. **This is not optional cosmetics.** Without it, Tauri leaves the main
binary linker-signed, and a linker signature *declares* a sealed resource list
that does not exist:

```
$ codesign --verify --deep --strict "Voice Studio.app"
Voice Studio.app: code has no resources but signature indicates they must be present
```

That is an *invalid* signature, not a missing one — and macOS reports an invalid
signature on a quarantined app as:

> "Voice Studio" is damaged and can't be opened. You should move it to the Trash.

with **no "Open Anyway" offered in Privacy & Security**, because that override
exists only for apps whose signature is valid but untrusted. It is a dead end,
and the app is not damaged at all. Ad-hoc signing turns it into the ordinary,
recoverable case.

Because the app is sealed, nothing may write inside the bundle at runtime or the
seal breaks — which is why the engine's bytecode goes to `PYTHONPYCACHEPREFIX`
and its log to the data directory rather than next to the sources.

The recipient still sees a warning, because ad-hoc signing carries no Team ID
and the app is not notarised. Either route works:

```bash
xattr -dr com.apple.quarantine "/Applications/Voice Studio.app"   # then it just opens
```

or open it, let macOS refuse, then **System Settings → Privacy & Security →
Open Anyway** — which now appears. On macOS 13 and 14, right-click → **Open**
also works; macOS 15 removed that shortcut, leaving the two routes above.

Removing the warning entirely needs a real Developer ID certificate plus
notarisation (`codesign` with the certificate, then `notarytool`), which means
the Apple Developer Program at $99/year.

### What to tell whoever you send it to

> **You need:** macOS 12 or later; Apple Silicon strongly preferred (Intel
> works but is several times slower); about **10 GB** of free disk space; an
> internet connection for the first run; and **Python 3.11**, from
> `brew install python@3.11` or the installer at python.org/downloads.
>
> **Installing:** open the DMG, drag Voice Studio to Applications, then run
> `xattr -dr com.apple.quarantine "/Applications/Voice Studio.app"` in Terminal
> once. Open the app.
>
> **First launch** shows a setup card. Press **Install engine** and leave the
> window open — it downloads about 420 MB, unpacks to roughly 2 GB, and takes
> a few minutes, with a running log so you can see it working. When it finishes the app switches to the normal
> interface by itself.
>
> **The first time you clone a voice** it downloads the separation model used to
> strip background from your sample, about 80 MB, once.
> **The first time you press Generate speech** it downloads the voice model,
> another ~5 GB, once. The badge top-right says what it is doing. Every launch
> after that is quick.
>
> Everything runs on your own machine. No text or audio is sent anywhere.

If the setup card reports **no usable Python found**, the machine either has no
Python or only the macOS system 3.9, which is too old for current torch wheels.
Installing Python 3.11 and reopening the app fixes it; the app looks in
`/opt/homebrew/bin`, `/usr/local/bin` and
`/Library/Frameworks/Python.framework` by absolute path, because an app
launched from Finder gets a bare `PATH` and cannot see a shell's Python.
