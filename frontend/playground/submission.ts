export const project = "rrlino/led-dashboard";
const sceneBase = "https://rrlino.github.io/led-dashboard/";
const permission = "I have permission to share this scene under the MIT license.";
export const validName = (name: string) => /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,!?'_-]{0,39}$/u.test(name);

export interface Entry {
  name: string;
  hash: string;
  author: string;
  issue: number;
}

export function submission(name: string, hash: string) {
  const body = ["LED scene: " + name, sceneBase + hash, permission].join("\n\n");
  const params = new URLSearchParams({ title: "[Gallery] " + name, body });
  const base = "https://github.com/" + project + "/issues/new?";
  const needsPaste = base.length + params.toString().length > 1800;
  if (needsPaste) params.delete("body");
  return { body, needsPaste, href: base + params };
}

export function parseSubmission(body: string) {
  const [line, url, consent, ...extra] = body
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.length || consent !== permission || !line.startsWith("LED scene: ") || !url.startsWith(sceneBase))
    return;
  const name = line.slice("LED scene: ".length);
  const hash = url.slice(sceneBase.length);
  if (validName(name) && /^#v1\.[\w.-]+$/.test(hash)) return { name, hash };
}
