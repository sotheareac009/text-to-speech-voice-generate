import assert from "node:assert/strict";
import { LANGUAGES, offered } from "./languages.ts";

assert.ok(!LANGUAGES.includes("Thai"));
assert.deepEqual(offered(["Khmer", "Thai", "English"]), ["Khmer", "English"]);
assert.deepEqual(offered(["Thai"]), ["Khmer"], "never left with nothing");
assert.deepEqual(offered(["French"], ["Khmer", "English"]), ["Khmer"]);
console.log("  ok   a language no longer offered is not left switched on");
