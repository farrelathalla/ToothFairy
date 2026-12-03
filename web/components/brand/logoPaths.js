/**
 * Vector paths of the ToothFairy logo: a white tooth on a blue rounded tile, the same artwork
 * as the PWA icons in public/icons (all coordinates in that icon's 512 × 512 space).
 *
 * TILE_* is the rounded tile, TOOTH the tooth silhouette (crown + two roots). TOOTH_VIEWBOX
 * crops tightly to the tooth, for the one-colour watermark use.
 */

export const BRAND_BLUE = "#2563eb";

export const MARK_VIEWBOX = "30 30 452 452";
export const TILE = { x: 30, y: 30, size: 452, r: 110 };
export const MARK_CENTER = [256, 256];

export const TOOTH_VIEWBOX = "158 132 196 259";
export const TOOTH =
  "M189 262C172 249 161 229 161 205C161 165 192 135 228 135L284 135C320 135 351 165 351 205" +
  "C351 229 340 249 323 262L291 388L265 274L247 274L220 388Z";
