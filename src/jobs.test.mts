/** Jobs followed from anywhere in the app. Run by `npm test`. */
import assert from "node:assert/strict";
import process from "node:process";

/** The browser's, as far as this uses it. */
class Stream extends EventTarget {
  static CLOSED = 2;
  static last: Stream;
  readyState = 1;
  constructor() {
    super();
    Stream.last = this;
  }
  close() {
    this.readyState = 2;
  }
  say(event: string, data?: unknown) {
    this.dispatchEvent(new MessageEvent(event, data === undefined ? {} : { data: JSON.stringify(data) }));
  }
}
(globalThis as { EventSource: unknown }).EventSource = Stream;
const { atPage, begin, dismiss, follow, getJobs, madeIn } = await import("./jobs.ts");

const settled = () => new Promise((r) => setTimeout(r, 5));
let ok = 0;
async function check(what: string, run: () => Promise<void> | void) {
  for (const t of getJobs().toasts) dismiss(t.id);
  atPage("shorts");
  try {
    await run();
    await settled();
    ok += 1;
    console.log(`  ok   ${what}`);
  } catch (e) {
    console.error(`  FAIL ${what}\n       ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  }
}
const going = (page: string) => getJobs().running[page] ?? 0;
const said = () => getJobs().toasts.map((t) => `${t.page}: ${t.title}. ${t.body}`);
/** Follow one the way a page does: closing on an answer. */
const page = (keepsOpen = false) => {
  const errors: string[] = [];
  const source = follow("j", "cartoon", "Your cartoon") as unknown as Stream;
  source.addEventListener("done", () => source.close());
  source.addEventListener("error", (e) => {
    const raw = (e as MessageEvent).data;
    if (!raw && keepsOpen) return;
    errors.push(raw ?? "dropped");
    source.close();
  });
  return { source, errors };
};

await check("a job is counted while it runs, and said once when it ends", async () => {
  const { source } = page();
  assert.equal(going("cartoon"), 1);
  source.say("done", { title: "A" });
  await settled();
  assert.equal(going("cartoon"), 0);
  assert.deepEqual(said(), ["cartoon: Your cartoon is ready. A"]);
});
await check("going to its page is having seen it", async () => {
  page().source.say("done", { title: "A" });
  atPage("cartoon");
  assert.deepEqual(said(), []);
});
await check("a failure says why, and one stopped by hand says nothing", async () => {
  page().source.say("error", { error: "no room on the disk" });
  assert.deepEqual(said(), ["cartoon: Your cartoon did not finish. no room on the disk"]);
  page().source.say("error", { error: "Cancelled." });
  assert.equal(said().length, 1);
  await settled();
  assert.equal(going("cartoon"), 0);
});
await check("a pause is only news to somebody elsewhere", async () => {
  page().source.say("paused", { error: "The usage limit" });
  assert.equal(said().length, 1);
  atPage("cartoon");
  page().source.say("paused", { error: "you paused it" });
  assert.equal(said().length, 0);
});
await check("a connection that will come back is not an ending", async () => {
  const { source, errors } = page(true);
  source.say("error");
  await settled();
  assert.equal(going("cartoon"), 1);
  assert.deepEqual([said(), errors], [[], []]);
  source.say("done", {});
});
await check("one gone for good is, or the page would wait for ever", async () => {
  const { source, errors } = page(true);
  source.readyState = 2;
  source.say("error");
  await settled();
  assert.equal(errors.length, 1);
  assert.equal(going("cartoon"), 0);
  assert.match(said()[0], /did not finish. The engine stopped/);
});
await check("a page that gives up on a dropped connection has it reported", async () => {
  page().source.say("error");
  await settled();
  assert.equal(said().length, 1);
  assert.equal(going("cartoon"), 0);
});
await check("a page that carries on by itself is left to", async () => {
  let work: { done: (body?: string) => void } | undefined;
  const source = follow("j", "shorts", "Your short", { keeps: (w) => void (work = w) }) as unknown as Stream;
  source.readyState = 2;
  source.say("error");
  await settled();
  assert.equal(going("shorts"), 1);
  work!.done("B");
  assert.equal(going("shorts"), 0);
  assert.deepEqual(said(), ["shorts: Your short is ready. B"]);
});
await check("small work is only said to somebody elsewhere", () => {
  begin("shorts", "The script", true).done();
  assert.equal(said().length, 0);
  begin("cartoon", "The script", true).done("T");
  assert.equal(said().length, 1);
});
await check("what was made, in words", () => {
  assert.equal(madeIn({ films: [{ title: "A" }, { title: "B" }] }), "2 videos.");
  assert.equal(madeIn({ videos: [{ title: "A" }], failed: [{}] }), "A 1 did not come out.");
  assert.equal(madeIn(undefined), "");
});
console.log(`${ok} passed`);
