/**
 * Copy-paste curl one-liners for every UI action — the dashboard teaches its
 * own API (blueprint principle #2: "todo comando vira curl copiável").
 *
 * Uses the same origin the app is served from (prod: Flask same-origin;
 * dev: vite proxy) unless VITE_API_BASE points directly at a Pi.
 */

const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "";

export function apiOrigin(): string {
  return API_BASE || window.location.origin;
}

/** Escape single quotes for a POSIX single-quoted string ('…' → '\''…'). */
function shSingleQuote(s: string): string {
  return s.replace(/'/g, `'\\''`);
}

export function curlPost(path: string, body?: unknown): string {
  const url = `${apiOrigin()}${path}`;
  if (body === undefined) return `curl -X POST ${url}`;
  const json = shSingleQuote(JSON.stringify(body));
  return `curl -X POST ${url} -H 'Content-Type: application/json' -d '${json}'`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
