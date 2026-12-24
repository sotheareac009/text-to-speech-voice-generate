import { useState } from "react";

/** A round picture of somebody or of a Page, or their first letter when there is none to show. */
export function Face({ src, name }: { src: string | null | undefined; name: string }) {
  // Facebook's picture addresses stop working after some days.
  const [bad, setBad] = useState("");
  return src && bad !== src ? (
    <img className="face" src={src} alt="" onError={() => setBad(src)} />
  ) : (
    <span className="yt-blank face" aria-hidden="true">{[...name][0]?.toUpperCase()}</span>
  );
}
