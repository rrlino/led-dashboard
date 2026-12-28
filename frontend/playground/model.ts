export const scenes = ["sunset", "orbit", "matrix", "clock", "fire", "rainbow"] as const;
export type Scene = (typeof scenes)[number];
export const motions = ["scroll", "bounce", "wave", "zoom"] as const;
export type Motion = (typeof motions)[number];
export type Content =
  | { kind: "scenes"; scene: Scene }
  | { kind: "text"; message: string; color: string; motion: Motion }
  | { kind: "draw"; pixels: string[] }
  | { kind: "photo"; photo: ImageData | null };
