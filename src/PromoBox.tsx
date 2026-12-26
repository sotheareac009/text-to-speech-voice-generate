/**
 * A product or a service to promote in the story, under the script.
 *
 * Every formula has it: one of the people brings it up, or the storyteller
 * does. It is told just before the twist and its seconds come on top of the
 * story's. A banner stands in the scene: one of their own, in its own shape, or
 * one made from the name and a picture. No picture is ever redrawn, so the
 * product looks like itself.
 */
import { useRef, useState } from "react";
import { keepPromoPicture, promoUrl, type Promo } from "./shortsApi";
import { shrink } from "./shrink.ts";

export interface KeptPromo extends Promo {
  on: boolean;
  /** Whether the banner is one of their own. */
  own?: boolean;
}
export const NO_PROMO: KeptPromo = { on: false, name: "", about: "", seconds: 10 };

/** What is sent, or nothing when it is off or has no name. */
export const promoToSend = ({ on, own, name, about, seconds, picture, banner }: KeptPromo): Promo | undefined =>
  on && name.trim() ? { name: name.trim(), about: about.trim(), seconds, ...(picture && { picture }), ...(own && banner && { banner }) } : undefined;

/** Khmer is written with invisible breaks, so they do not count, and nor do spaces and marks. */
const bare = (text: string) => text.toLowerCase().replace(/[\s\p{P}\u200b-\u200d\ufeff`]/gu, "");
export const saysName = (script: string, name: string) => bare(script).includes(bare(name));

export function PromoBox({
  value,
  onChange,
  script,
  several,
  seconds,
  disabled,
}: {
  value: KeptPromo;
  onChange: (next: KeptPromo) => void;
  /** The script on show, to say when it was written without this. */
  script: string;
  several: boolean;
  /** The story's own length. */
  seconds: number;
  disabled: boolean;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  // The picture arrives later, and what was typed meanwhile has to stay.
  const now = useRef(value);
  now.current = value;
  /** Which of the two pictures the buttons are about. */
  const slot = value.own ? "banner" : "picture";
  const chosen = value[slot];
  const set = (part: Partial<KeptPromo>) => onChange({ ...now.current, ...part });

  async function read(file?: File) {
    if (!file || disabled || reading) return;
    const into = slot;
    setError("");
    setReading(true);
    try {
      set({ [into]: await keepPromoPicture(await shrink(file, 1400)) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="promo">
      <label className="switch">
        <input type="checkbox" checked={value.on} disabled={disabled} onChange={(e) => set({ on: e.target.checked })} />
        Promote a product or service
      </label>
      {value.on && (
        <div
          className="promo-in"
          onPaste={(e) => {
            const file = [...e.clipboardData.files].find((one) => one.type.startsWith("image/"));
            if (!file) return;
            e.preventDefault();
            void read(file);
          }}
        >
          <div className="promo-words">
            <label className="field">
              <span>Product or service name</span>
              <input
                type="text"
                maxLength={60}
                value={value.name}
                disabled={disabled}
                placeholder="Fresh Tea"
                onChange={(e) => set({ name: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Description</span>
              <textarea
                rows={3}
                maxLength={1200}
                value={value.about}
                disabled={disabled}
                placeholder="What it is, what is good about it, and where to buy it"
                onChange={(e) => set({ about: e.target.value })}
              />
            </label>
            <div className="promo-time">
              <span>Adds to the video</span>
              <div className="chips">
                {[10, 15].map((one) => (
                  <button
                    key={one}
                    type="button"
                    className={value.seconds === one ? "chip active" : "chip"}
                    aria-pressed={value.seconds === one}
                    disabled={disabled}
                    onClick={() => set({ seconds: one })}
                  >
                    {one} s
                  </button>
                ))}
              </div>
              <span className="muted">{seconds} s story + {value.seconds} s = about {seconds + value.seconds} s</span>
            </div>
          </div>
          <div className="promo-stand">
            <div className="promo-time">
              <span>Banner in the video</span>
              <div className="chips">
                {[false, true].map((own) => (
                  <button
                    key={String(own)}
                    type="button"
                    className={!!value.own === own ? "chip active" : "chip"}
                    aria-pressed={!!value.own === own}
                    disabled={disabled || reading}
                    onClick={() => { setError(""); set({ own }); }}
                  >
                    {own ? "Use my banner" : "Make it for me"}
                  </button>
                ))}
              </div>
            </div>
            <div className="promo-pic">
              <button
                type="button"
                className={value.own ? (chosen ? "promo-own" : "promo-own empty") : chosen ? "promo-made" : "promo-made bare"}
                disabled={disabled || reading}
                onClick={() => chooser.current?.click()}
                aria-label={value.own ? "Choose your banner" : "Choose a product picture"}
              >
                {chosen && <img src={promoUrl(chosen)} alt="" onError={() => setError("The picture could not be loaded. Choose it again.")} />}
                {value.own ? !chosen && <span>{reading ? "Reading…" : "+ Your banner"}</span> : <b>{value.name.trim() || "Name"}</b>}
              </button>
              <div className="promo-say">
                <p className="hint muted">
                  {value.own
                    ? chosen
                      ? "Your whole banner is shown, in its own shape. A tall one stands beside the people. A wide one stands on two posts."
                      : "Upload or paste your finished banner, wide or tall. Until you do, one is made for you."
                    : "It looks like this. The colour comes from your product picture. The picture is optional."}
                </p>
                <div className="promo-acts">
                  <button type="button" className="btn ghost" disabled={disabled || reading} onClick={() => chooser.current?.click()}>
                    {reading ? "Reading…" : chosen ? "Change" : value.own ? "Upload banner" : "Add product picture"}
                  </button>
                  {chosen && (
                    <button type="button" className="linkish" disabled={disabled || reading} onClick={() => { setError(""); set({ [slot]: undefined }); }}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <input
                ref={chooser}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void read(file);
                }}
              />
            </div>
          </div>
        </div>
      )}
      {value.on && error && <div className="alert">{error}</div>}
      {value.on && (
        <p className="hint muted">
          {!value.name.trim() ? (
            <>Type a name to use it. Without a name, nothing is promoted.</>
          ) : script.trim() && !saysName(script, value.name) ? (
            <strong>This script does not say {value.name.trim()} yet. Write it again to add it.</strong>
          ) : (
            <>
              {several ? "Every story" : "The story"} brings it up just before the ending, and the banner stands
              in the scene.
            </>
          )}
        </p>
      )}
    </div>
  );
}
