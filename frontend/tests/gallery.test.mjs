import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { review } from "../scripts/gallery.mjs";
import { submission, parseSubmission, validName } from "../playground/submission.ts";
import { encodeScene } from "../playground/share.ts";

const examples = JSON.parse(await readFile(new URL("../playground/examples.json", import.meta.url)));
const title = "Robô de bolso";
const hash = examples[0].hash;
const draft = submission(title, hash);
const event = {
  label: { name: "gallery-approved" },
  actor: { login: "rrlino" },
  createdAt: "2026-01-02T00:00:00Z",
};
const issue = {
  body: draft.body,
  author: { login: "artist" },
  number: 12,
  lastEditedAt: null,
  timelineItems: { nodes: [event] },
};

test("GitHub draft links preserve the Unicode title, consent and exact scene", () => {
  const url = new URL(draft.href);
  assert.equal(url.origin + url.pathname, "https://github.com/rrlino/led-dashboard/issues/new");
  assert.equal(url.searchParams.get("title"), "[Gallery] " + title);
  assert.deepEqual(parseSubmission(url.searchParams.get("body").replaceAll("\n", "\r\n")), {
    name: title,
    hash,
  });
  for (const name of ["", "a".repeat(41), "@user", "a\nb", "<img>"]) assert.equal(validName(name), false);
});

test("all starter scenes pass review and contain only approved display fields", async () => {
  for (const example of examples) {
    const body = submission(example.pt, example.hash).body;
    assert.deepEqual(await review({ ...issue, body }), {
      name: example.pt,
      hash: example.hash,
      author: "artist",
      issue: 12,
    });
  }
});

test("missing approval, other reviewers and edits since approval cannot publish", async () => {
  for (const change of [
    { timelineItems: { nodes: [] } },
    { timelineItems: { nodes: [event, { ...event, actor: { login: "artist" } }] } },
    { lastEditedAt: event.createdAt },
    { lastEditedAt: "2026-01-03T00:00:00Z" },
    { author: null },
    { body: draft.body.replace("https://rrlino.github.io", "https://example.org") },
    { body: draft.body.split("\n")[0] },
    { body: draft.body.split("\n").slice(0, -1).join("\n") },
    { body: draft.body + "\nUnrelated text" },
    { body: submission(title, hash.slice(0, -10)).body },
  ])
    assert.equal(await review({ ...issue, ...change }), undefined);
  assert.ok(await review({ ...issue, lastEditedAt: "2026-01-01T00:00:00Z" }));
});

test("large photo submissions use an intact pasteable body and short GitHub URL", async () => {
  const data = new Uint8ClampedArray(64 * 64 * 4);
  crypto.getRandomValues(data);
  const photo = await encodeScene({
    content: { kind: "photo", photo: { data } },
    brightness: 80,
    speed: 1,
    glow: true,
  });
  const draft = submission(title, photo);
  assert.equal(draft.needsPaste, true);
  assert.equal(new URL(draft.href).searchParams.has("body"), false);
  assert.equal((await review({ ...issue, body: draft.body })).hash, photo);
});
