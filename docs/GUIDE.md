# Throughline: full guide

For a developer setting up Throughline on a new Mac, and for anyone using it day to day.

- [1. How it fits together](#1-how-it-fits-together)
- [2. Set up a new computer](#2-set-up-a-new-computer)
- [3. Start it every day](#3-start-it-every-day)
- [4. Use each page](#4-use-each-page)
- [5. Claude usage and limits](#5-claude-usage-and-limits)
- [6. Publish](#6-publish)
- [7. Fix problems](#7-fix-problems)
- [8. Private files and backups](#8-private-files-and-backups)

## 1. How it fits together

There are two projects. Keep them **next to each other**, with these names:

```
your-folder/
  voice-clone-tts/    the Throughline app and the voice engine
  shorts-studio/      the video engine
```

| Part | Port | Started by |
|---|---|---|
| Throughline app | – | You |
| Voice engine | 8008 | The app, by itself |
| Shorts engine | 8787 | You, in Terminal |

The shorts engine runs the `claude` command on the same computer. **Each person uses their own Claude account and their own limits.** No Claude key is shared or stored in either project.

## 2. Set up a new computer

These steps are for a Mac with Apple Silicon and macOS 12 or later. The first setup downloads several gigabytes.

### Step 1: Install the tools

Install [Homebrew](https://brew.sh), then:

```bash
xcode-select --install
brew install node python@3.11 ffmpeg@7 rust
npm install -g @anthropic-ai/claude-code
```

It must be `ffmpeg@7`. Homebrew's normal `ffmpeg` cannot draw captions.

### Step 2: Sign in to Claude

You need a Claude plan that includes Claude Code.

```bash
claude auth status
```

If it does not show your account, run `claude` once and sign in. Signing in with the Claude Code extension in VS Code is normally shared with this command, but the command itself must still be installed.

### Step 3: Download both projects

```bash
git clone -b windows-exe git@github.com:sotheareac009/text-to-speech-voice-generate.git voice-clone-tts
git clone -b shorts-engine git@github.com:sotheareac009/shorts-studio.git
```

If GitHub says *Permission denied* or *Repository not found*, ask the owner to give you access, and check that your SSH key is added to GitHub.

### Step 4: Set up Throughline

```bash
cd voice-clone-tts
npm install
cd python
python3.11 -m venv .venv-voxcpm
.venv-voxcpm/bin/pip install --upgrade pip
.venv-voxcpm/bin/pip install -r requirements.txt
cd ../..
```

### Step 5: Set up the shorts engine

```bash
cd shorts-studio
npm install
cp .env.example .env
cd kit/cartoon
npm install
npx playwright install chromium
cd ../..
```

Open `.env` and add your own `POLLINATIONS_API_KEY` if you want full-size pictures. Cartoons and explainers do not need it.

### Step 6: Set up cartoons

1. Ask the project owner for the `cartoon-audio-short` `SKILL.md`.
2. Save it as `~/.claude/skills/cartoon-audio-short/SKILL.md`.
3. Check that `python3` can make the music and effects:

   ```bash
   python3 -c "import numpy, scipy" && echo ready
   ```

   If it does not say `ready`:

   ```bash
   python3 -m pip install numpy scipy
   ```

   If that says *externally-managed-environment*, run it again with `--break-system-packages` at the end.

### Step 7: Try it

Start both parts (next section), then make the smallest things first:

1. **Voice Studio:** type a sentence and generate speech. The first time also downloads the voice model, about 5 GB.
2. **Cartoon:** choose 15 seconds and one language.

## 3. Start it every day

Terminal window 1:

```bash
cd voice-clone-tts
npm run tauri dev
```

Terminal window 2:

```bash
cd shorts-studio
npm run dev
```

Wait for **Engine ready** in the app. Leave both windows open while you work.

**Without the second window:** in Throughline, open **Settings**, **Video engine**, and press **Install**. If it asks, choose the `shorts-studio` folder. It gets the newest version, installs what is missing and starts the engine. After that, the engine starts and stops with the app. This has not been tested on Windows yet, and neither has making whole cartoons there.

**While a video is being made:** don't close the second window, and don't save files in `shorts-studio/server/`. Either one stops the video.

If you installed the app from a DMG, open Throughline from Applications instead of using window 1. You still need window 2, or the button in Settings.

## 4. Use each page

### Voice Studio and Voices

**Voice Studio** turns text into speech. Click the voice or the reading style to change them. **Voices** makes a new voice from a clean sample of 20 to 30 seconds. Only clone a voice you have permission to use. **Your cloned voices** lists them ten to a page, and the search box finds one by name.

The button beside the theme button opens the voice settings. They are shared by every page.

### Shorts and Batch

**Shorts** makes one video:

1. Enter an idea and choose the languages.
2. Write the script, then read it and correct it.
3. Choose the voice, pictures and captions.
4. Render.

**Batch** does the same for a list of ideas. If you choose two languages, you get two videos for each idea, each with its own script, voice and captions.

To read the scripts first, press **Write scripts** on the Batch page. Each video gets its own tab, with a tab inside it for each language. There you can change the words, draw the pictures and hear the lines, as on Shorts. Then press **Make**. If you skip this, each script is written when its turn comes, and you can read it while the video is made.

**History**, at the bottom of the Batch page, lists the batches you have made. Press **Open** to bring one back with its ideas, scripts, pictures, voices and videos.

You can press **Pause** while either one is working. It finishes the line or script it is on, then stops. Press **Resume** at the top of the page to carry on later, even after a restart. The scripts, pictures, spoken lines and finished videos are kept.

### Cartoon

1. Choose **One cartoon** or **Several at once**.
2. Enter your idea. Under **Story formula**, choose how the script is written:
   - **Main character** is about your own character, who is doubted and then proved right.
   - **Raw skill** makes new people for each story. The **Character** setting is hidden.
   - **Test** is like Main character, but the people talk in the story. Under **Character**, choose which of your characters plays each one, and their voice. You can also click a character in the list below and choose who they play. The character and voice lists have a search box. Press the play button beside a voice, in any voice list, to hear it before you choose. A demo is 12 seconds or longer. The first time takes up to a minute while it is made. The narrator can have a different voice here, and your main **Voice** setting stays the same.
   - **Create formula** makes your own. To have AI write it, type your idea, choose how it should feel (funny, sad and so on) and press **Write it for me**. It fills in the story, the people and their voices for you to change. You can also add up to four pictures of your characters: AI reads each face and mood, puts them in the story, and makes each one a new voice to listen to under **People and voices**. To write it yourself, start with the **Story**: give it a name, then click ready-made blocks or write your own steps, and drag the steps into order. Then **People and voices**: add up to six people besides the main character and choose a voice for each. It joins the list, and the pencil beside it opens it again to change, and the bin deletes it. One that an unfinished cartoon still uses cannot be deleted until that cartoon is finished or thrown away. The person in the first picture becomes the main character; without a picture, AI makes one up to suit the idea. To choose your own, type their name and how they look under **People and voices**; leave the name empty to use the character chosen under **Character**.

   With any formula except **Raw skill**, keep Pu Mao under **Character** or use your own:
   - **Create character** opens a window where you enter a name and appearance. You can also choose or paste a picture, and AI draws that person as a cartoon character and fills in the appearance for you to change. The drawing appears there, and your next cartoon uses it.
   - The characters you already have are listed below the button. Click one to use it (with **Test** or your own formula, you then choose who they play). You can also rename or delete them there.
3. Choose the length (15 to 90 seconds), the shape (9:16, 16:9 or both), the languages, the captions and the music level.
4. Click **Script type** to open it, and choose one if you want: **Deep story**, **Easy to understand**, **Funny**, **Science**, **Emotional**, **Motivation**, **Life lesson**, **Mystery**, **Scary**, **Exciting** or **Surprise ending**. You can choose more than one. It works with any formula, and with none chosen the script is written the normal way. The 3D cartoon, 2D animation and 3D explainer pages have it too.
   Press **Write the script**. Read it and correct it: this is the cheapest moment to change something.
   When people in the formula speak in their own voices, an **ⓘ** icon appears beside the button, and on that formula's row under **Story formula**. It is on the Cartoon, 3D cartoon and 2D animation pages. Click it to see how to write who is speaking, with examples to copy, before you change the script or paste your own.
   With any formula you can also turn on **Promote a product or service** under the script. Type its name and a description, and choose how much it adds to the video: 10 or 15 seconds. For the banner, choose **Use my banner** and upload your finished one, wide or tall: it is shown whole, in its own shape. Or choose **Make it for me**, and one is made from the name and, if you add it, a picture of the product. Then press **Write the script**. Somebody in the story, or the storyteller, brings it up just before the ending, and the banner stands in the scene. Only what you write in the description is said about it. With **Several at once**, every story promotes the same thing. It works the same on the 3D cartoon and 2D animation pages.
5. Press **Make the cartoon**.

A cartoon takes a long time, because every frame is drawn on your computer. You can pause and press **Resume** later. The voice and the frames already drawn are kept.

With several languages, the cartoon is drawn once and then given a new voice for each language.

**16:9 from a finished cartoon:** press **Make 16:9** beside it in the **Cartoons** list. The script, voice, music and sounds stay the same and only the picture is drawn again, in every language the cartoon has. It takes minutes and uses no Claude tokens. The button is missing if the files the cartoon was drawn from have been deleted.

**Sound:** laughs, falls, thunder and other story sounds are kept clearly audible. Music and background sounds such as wind and rain stay low under the voice. Turning **Music** off removes the music and background sounds but keeps the story sounds.

### 2D animation

Flat 2D people in simple, colourful places, like many story channels on YouTube. The steps are the same as on the Cartoon page: idea, formula, characters and voices, script, then **Make the 2D animation**. These are different:

- **Length** goes from 15 seconds to 10 minutes. Use 9:16 for Shorts and 16:9 for a normal YouTube video.
- Drawing takes minutes, not hours, and uses no Claude tokens. Claude is used for the script, for planning the scenes and for checking them.
- **Every scene is checked before it is drawn.** Claude looks at small test pictures of all the scenes, compares them with the script and corrects what does not match. For example, somebody the story puts under the umbrella must really be under it. The corrections are listed in the log.
- It has its own list of characters. The ones from the Cartoon page are not in it, so press **Create character** to make them again in 2D, from words or a picture.
- A character can be an **animal**: cat, dog, rabbit, mouse, monkey, pig, cow, buffalo, goat, horse, tiger, lion, fox, bear, elephant, frog, gecko, crocodile, chicken, duck or bird. It stands on two legs, so it can act and hold things. It wears clothes only if you ask for them.
- With several languages, the film is drawn again for each one, and the words on signs are translated.

You can pause at any time, even while it is speaking. **Resume** keeps every line already spoken.

The first one takes about a minute longer, because the drawing kit sets itself up. It needs `brew install cairo pkgconf`.

### 3D cartoon

The same comedy stories as the Cartoon page, acted by round 3D people. The steps are the same: idea, formula, characters and voices, script, then **Make the 3D cartoon**. These are different:

- **Real 3D.** Rounded people with light, shine and soft shadows, and no black lines around them.
- **Lips follow the voice.** Whoever speaks opens their mouth as loudly as the voice does. With several languages, the film is drawn again for each one so that the lips still fit.
- **Camera.** Most lines get a new shot. Where the story needs it, such as cooking, somebody arriving or a surprise, the camera glides round the people in one long shot, moves in close, then draws back.
- **Characters.** ពូម៉ៅ is there already. The page has its own list: press **Create character** to make somebody new in 3D, from words or a picture. A character can be an animal.
- **Length** goes from 15 to 90 seconds.
- **Time.** Most of the wait is Claude building the story and checking its own pictures. Drawing the frames takes minutes, not hours.

Promotions, captions, 9:16 and 16:9, **Change voice**, pause and **Resume**, lists of ideas, covers and publishing work as they do on the Cartoon page.

### 3D explainer

A short 3D video that shows how something works or why something goes wrong. The steps are idea, script, then **Make the 3D explainer**. There is no story formula and no character to choose. These are different:

- **Look.** *Bright cartoon* has black outlines and a blue sky, and suits an everyday problem and how it is fixed. *Look inside* is dark and shiny, and goes inside a thing, from big to small. **Get ideas from AI** finds ideas that suit the look you chose.
- **Length.** From 15 to 90 seconds. Twenty to forty-five suits one clear explanation.
- **Check the script.** It explains real things, so read it and check that it is true before you make the video.
- **Time.** Most of the wait is Claude building the parts and checking its own pictures. Drawing the video takes a minute or two.

Languages, 9:16 and 16:9, captions, **Change voice**, pause and **Resume**, lists of ideas and publishing work as they do on the Cartoon page.

### Explainer

This page is hidden from the menu. To show it again, remove `hidden: true` from `explainer` in `src/App.tsx`.

Makes a teaching video. Enter the topic, the length and the language. It writes the lesson, speaks it and draws the steps to match the voice.

### Pictures

Makes images with the picture model set in `shorts-studio/.env`.

## 5. Claude usage and limits

- The **Claude session** box in the sidebar shows your account, your plan, how much of the 5-hour session is used and when it resets.
- Cartoons and explainers use the most.
- If you reach the limit in the middle of a cartoon, nothing drawn is lost. With auto-resume on, it continues by itself after the limit resets. The app's shorts engine must still be running. You can also press **Resume** yourself.

## 6. Publish

### YouTube

First, create your own Google client. The steps are inside `voice-clone-tts/.env.example`. Copy that file to `.env`, fill in the two values, and start the app again.

Then open **Publish to YouTube** under a finished video, connect your account once, check the title and description, and upload now or on a schedule.

Until Google has reviewed your project, videos uploaded this way are **forced to private**. You can change them to public yourself in YouTube Studio.

### Facebook and TikTok

Available for Shorts and Batch. A browser window opens. Sign in once, choose the page or account, and the app fills in the post and publishes it. These websites change often. If a step stops, the browser stays open so you can finish by hand.

## 7. Fix problems

| What you see | What to do |
|---|---|
| **The shorts engine isn't running** | In `shorts-studio`, run `npm run dev`, then press **Look again**. |
| Claude Code is not found | Run `npm install -g @anthropic-ai/claude-code`, then restart the shorts engine. |
| Claude asks you to sign in | Run `claude` in Terminal and sign in. |
| Captions cannot be burned, or *no libass* | Run `brew install ffmpeg@7`, then restart the shorts engine. |
| The cartoon kit has no packages installed | In `shorts-studio/kit/cartoon`, run `npm install`. |
| *Executable doesn't exist* while drawing | In `shorts-studio/kit/cartoon`, run `npx playwright install chromium`. |
| *No python with numpy and scipy was found* | Do part 3 of [Step 6](#step-6-set-up-cartoons). |
| The voice engine is slow or runs out of memory | In the app's engine screen, under **How it runs**, choose **CPU only**. This is common with 16 GB of memory. |
| The voice engine does not start | Choose **Start it again**, then **Reinstall the engine**. This often follows a Python update. |
| *Port 1420 is already in use* | Throughline is already running from another Terminal window. Use that one, or close it first. |
| Pictures are small or have a watermark | Add a `POLLINATIONS_API_KEY`, or add credit to that account. |
| macOS says the installed app can't be opened | Run `xattr -dr com.apple.quarantine /Applications/Throughline.app`. Do this only for a copy you got from the project owner. |

To see the voice engine's own errors, close Throughline and run the engine alone:

```bash
cd voice-clone-tts/python
.venv-voxcpm/bin/python server.py
```

## 8. Private files and backups

**Never share these or add them to GitHub:**

- `.env` in both projects: your private keys
- `shorts-studio/data/accounts/`: signed-in Facebook and TikTok sessions

**Your work is not on GitHub.** Downloading the code on another computer does not bring your videos, characters or voices. To back them up, copy:

| Folder | What is in it |
|---|---|
| `shorts-studio/data/videos`, `cartoons`, `explainers` | Finished videos |
| `shorts-studio/data/cast`, `cast-2d` | Your cartoon characters and your 2D ones |
| `shorts-studio/data/formulas` | The story formulas you created |
| `voice-clone-tts/python/data` | Voices, when you run from source |
| `~/Library/Application Support/com.sotheareach.voice-clone-tts/data` | Voices, when you use the installed app |

`shorts-studio/data/work` can grow very large. It holds what **Resume** needs, and the frames used to remake a cartoon in another language. Delete a film's folder there only when you need neither.

## For developers

Before you commit:

```bash
cd voice-clone-tts && npm test && npm run build
cd ../shorts-studio && npm run check
```

To understand why something is built the way it is, read `docs/HOW-IT-WORKS.md` in each project.
