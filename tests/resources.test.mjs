import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = f => JSON.parse(readFileSync(new URL("../lessons/" + f, import.meta.url)));

test("every day has resources, and each entry is complete", () => {
  const all = read("resources.json"), ids = [];
  for (const { day } of read("index.json")) assert.ok(all[day]?.length, "day " + day);
  for (const it of Object.values(all).flat()) {
    assert.ok(it.title && it.by);
    if (it.type === "video") { assert.match(it.id, /^[\w-]{11}$/); ids.push(it.id); } else assert.match(it.url, /^https:\/\//);
  }
  assert.equal(new Set(ids).size, ids.length, "the same video is listed twice");
});
