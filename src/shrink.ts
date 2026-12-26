/** The longest side a picture is sent at: enough to read a face by. */
const SIDE = 1024;

/** A picture somebody chose, small enough to send, as a data URL. */
export async function shrink(file: Blob, side = SIDE): Promise<string> {
  const from = URL.createObjectURL(file);
  try {
    // Through an <img>, which opens whatever this window can show, HEIC included.
    const seen = new Image();
    seen.src = from;
    await seen.decode();
    const by = Math.min(1, side / Math.max(seen.naturalWidth, seen.naturalHeight));
    const paper = document.createElement("canvas");
    paper.width = Math.max(1, Math.round(seen.naturalWidth * by));
    paper.height = Math.max(1, Math.round(seen.naturalHeight * by));
    const pen = paper.getContext("2d")!;
    // A cut-out character stands on white rather than on black.
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, paper.width, paper.height);
    pen.drawImage(seen, 0, 0, paper.width, paper.height);
    return paper.toDataURL("image/jpeg", 0.86);
  } catch {
    throw new Error("That file is not a picture this app can open.");
  } finally {
    URL.revokeObjectURL(from);
  }
}
