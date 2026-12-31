import test from "node:test";
import assert from "node:assert/strict";
import { compare, hint, tokens } from "../score.js";
import { streakOf } from "../progress.js";
const heard = s => s.split(" ").filter(Boolean).map((text, i) => ({ text, start: i, end: i + 1 }));
const bad = (script, said, skip) => compare(script, heard(said), skip).words.filter(w => !["ok", "skip"].includes(w.status)).map(w => [w.text, w.status, w.heard.join(" ")]);

test("same words, different writing", () => {
  assert.deepEqual(bad("It's about forty-five minutes, you'll see.", "it is about 45 minutes you will sea"), []);
  assert.deepEqual(bad("Climb a hundred and fifty steps.", "climb 150 steps"), []);
  assert.deepEqual(bad("Just a heads-up, I can't.", "just a heads up i cannot".replace("cannot", "can not")), []);
  assert.deepEqual(tokens("1,250"), ["one", "thousand", "two", "hundred", "and", "fifty"]);
});
test("finds the wrong word and what was said", () => {
  assert.deepEqual(bad("How was your flight?", "How was your fly?"), [["flight?", "changed", "fly"]]);
  assert.deepEqual(bad("The road follows the coast.", "The follows the coast."), [["road", "missed", ""]]);
});
test("nothing heard, extra words, unchecked words", () => {
  assert.equal(compare("Let me show you.", []).score, 0);
  assert.deepEqual(compare("Let me show you.", heard("let me um show you")).extra, ["um"]);
  assert.deepEqual(bad("This one is bun ca, a soup.", "this one is boon kah a soup", [3, 4]), []);
});
test("hints", () => {
  assert.match(hint("flight?", ["fly"]), /end of the word/);
  assert.match(hint("rice", ["rye"]), /end of the word/);
  assert.match(hint("thought", ["taught"]), /“th”/);
  assert.match(hint("books", ["book"]), /final “s”/);
  assert.match(hint("worked", ["work"]), /-ed/);
  assert.match(hint("ship", ["sheep"]), /vowel/);
  assert.equal(hint("ocean", ["banana"]), "");
});
test("streak survives until the end of the next day", () => {
  assert.equal(streakOf(["2026-12-30", "2026-12-31", "2027-01-01"], new Date(2027, 0, 2, 8)), 3);
  assert.equal(streakOf(["2026-12-30"], new Date(2027, 0, 1)), 0);
});
