import type { Covers } from "./shortsApi";

const KINDS = [
  ["tiktok", "TikTok"],
  ["reel", "Facebook Reels"],
  ["wide", "16:9"],
] as const;

/** The covers made with a video. Clicking one shows its file. */
export default function CoverPictures({
  covers,
  urlOf,
  onOpen,
}: {
  covers?: Covers;
  urlOf: (file: string, made?: number) => string;
  onOpen: (file: string) => void;
}) {
  if (!covers) return null;
  return (
    <div className="covers">
      {KINDS.map(([kind, name]) => {
        const file = covers[kind];
        return file ? (
          <button key={kind} type="button" onClick={() => onOpen(file)} title={`Show the ${name} cover`}>
            <img src={urlOf(file, covers.made)} alt={`Cover for ${name}`} />
            <span>{name}</span>
          </button>
        ) : null;
      })}
    </div>
  );
}
