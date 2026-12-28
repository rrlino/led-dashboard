import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { decodeScene, encodeScene } from "../playground/share.ts";
import { motions, scenes } from "../playground/model.ts";

const settings = { brightness: 89, speed: 1.25, glow: false };
async function roundTrip(content) {
  const original = { ...settings, content };
  const url = new URL("https://example.org/demo/");
  url.hash = await encodeScene(original);
  assert.deepEqual(await decodeScene(url.hash), original);
}

test("v1 public links keep their meaning", async () => {
  const content = { kind: "scenes", scene: "orbit" };
  assert.deepEqual(await decodeScene("#v1.89.5.0.scenes.orbit"), { ...settings, content });
  for (const scene of scenes) await roundTrip({ kind: "scenes", scene });
});

test("text preserves UTF-8 and URL punctuation", async () => {
  for (const motion of motions) {
    for (const message of ["", "Olá! #?&🔥", "1234567890"]) {
      await roundTrip({ kind: "text", message, color: "#0fd5ef", motion });
    }
  }
});

test("drawing cells remain editable, including empty cells and starter colors", async () => {
  const pixels = Array.from({ length: 256 }, (_, i) => ["", "#ffbaa1", "#ff3929", "#0fd5ef"][i % 4]);
  await roundTrip({ kind: "draw", pixels });
});

test("an image link reproduces exactly the visible RGB pixels", async (t) => {
  globalThis.ImageData = class {
    data = new Uint8ClampedArray(64 * 64 * 4);
  };
  t.after(() => delete globalThis.ImageData);
  const photo = new ImageData();
  for (let i = 0; i < photo.data.length; i++) photo.data[i] = i % 4 === 3 ? 255 : i % 251;
  await roundTrip({ kind: "photo", photo });
});

test("reject invalid controls, unknown content, truncated text and wrong pixel sizes", async () => {
  const badPixels = (size) => deflateSync(Buffer.alloc(size)).toString("base64url");
  for (const hash of [
    "#v2.90.4.1.scenes.orbit",
    "#v1.90.4.1.scenes.unknown",
    "#v1.90.0.1.scenes.fire",
    "#v1.101.4.1.scenes.clock",
    "#v1.90.4.1.text.scroll.ffffff.3.SGk",
    "#v1.90.4.1.text.scroll.ffffff.2.!!",
    "#v1.90.4.1.photo." + "a".repeat(17000),
    "#v1.90.4.1.draw." + badPixels(767),
    "#v1.90.4.1.photo." + badPixels(12289),
  ])
    await assert.rejects(decodeScene(hash));
});
