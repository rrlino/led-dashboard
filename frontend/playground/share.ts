import { motions, scenes, type Content } from "./model.ts";

export type SharedScene = {
  content: Content;
  brightness: number;
  speed: number;
  glow: boolean;
};

function base64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function bytesOf(value: string) {
  if (!/^[\w-]*$/.test(value)) throw new Error("Invalid scene data");
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

// Only decode fixed-size pixel buffers. Never accept an image file or remote URL.
async function unpack(data: string, size: number) {
  const stream = new Blob([bytesOf(data)]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const pixels = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pixels.set(value, offset); // Throws before writing beyond the expected size.
      offset += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (offset !== size) throw new Error("Incomplete pixels");
  return pixels;
}

async function pack(pixels: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([pixels]).stream().pipeThrough(new CompressionStream("deflate"));
  return base64(new Uint8Array(await new Response(stream).arrayBuffer()));
}

// v1 stores the active tab only. Animation time and playback are local to each viewer.
export async function encodeScene({ content, brightness, speed, glow }: SharedScene) {
  const prefix = ["#v1", brightness, speed * 4, Number(glow), content.kind].join(".") + ".";
  switch (content.kind) {
    case "scenes":
      return prefix + content.scene;
    case "text": {
      const bytes = new TextEncoder().encode(content.message);
      return prefix + [content.motion, content.color.slice(1), bytes.length, base64(bytes)].join(".");
    }
    case "draw": {
      const data = new Uint8Array(256 * 3);
      content.pixels.forEach((color, i) => {
        if (!color) return;
        const rgb = parseInt(color.slice(1), 16);
        data.set([rgb >> 16, rgb >> 8, rgb], i * 3);
      });
      return prefix + (await pack(data));
    }
    case "photo": {
      if (!content.photo) throw new Error("Missing photo");
      const rgba = content.photo.data;
      const data = new Uint8Array(64 * 64 * 3);
      for (let i = 0; i < 4096; i++) data.set(rgba.subarray(i * 4, i * 4 + 3), i * 3);
      return prefix + (await pack(data));
    }
  }
}

export async function decodeScene(hash: string): Promise<SharedScene> {
  const invalid = new Error("Invalid scene link");
  if (hash.length > 17000) throw invalid;
  const [version, light, rate, glow, kind, data, ...extra] = hash.split(".");
  const brightness = Number(light),
    speed = Number(rate) / 4;
  if (
    version !== "#v1" ||
    !Number.isInteger(brightness) ||
    brightness < 5 ||
    brightness > 100 ||
    !Number.isInteger(speed * 4) ||
    speed < 0.25 ||
    speed > 2.5 ||
    !["0", "1"].includes(glow) ||
    !data ||
    (kind !== "text" && extra.length)
  )
    throw invalid;
  const settings = { brightness, speed, glow: glow === "1" };
  switch (kind) {
    case "scenes": {
      const scene = scenes.find((name) => name === data);
      if (!scene) throw invalid;
      return { ...settings, content: { kind, scene } };
    }
    case "text": {
      const motion = motions.find((name) => name === data);
      const [hex, length, encoded] = extra;
      if (!motion || extra.length !== 3 || !/^[a-f0-9]{6}$/.test(hex) || encoded.length > 192) throw invalid;
      const bytes = bytesOf(encoded);
      const message = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (
        String(bytes.length) !== length ||
        message.length > (motion === "scroll" ? 48 : 10) ||
        /[\r\n]/.test(message)
      )
        throw invalid;
      return { ...settings, content: { kind, motion, color: "#" + hex, message } };
    }
    case "draw": {
      const rgb = await unpack(data, 256 * 3);
      const pixels = Array.from({ length: 256 }, (_, i) => {
        const n = (rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2];
        return n ? "#" + n.toString(16).padStart(6, "0") : "";
      });
      return { ...settings, content: { kind, pixels } };
    }
    case "photo": {
      const rgb = await unpack(data, 64 * 64 * 3);
      const photo = new ImageData(64, 64);
      for (let i = 0; i < 4096; i++) {
        photo.data.set(rgb.subarray(i * 3, i * 3 + 3), i * 4);
        photo.data[i * 4 + 3] = 255;
      }
      return { ...settings, content: { kind, photo } };
    }
    default:
      throw invalid;
  }
}
