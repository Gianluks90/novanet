/**
 * Where the illustration is on a card picture, as fractions of the picture (0..1) from its top-left
 * corner. Every card is shown as a square (with two chamfered corners, the kit's shape), so `ZONES`
 * holds, per `card_type_id`, the *safe* part of the art (without the title bar, the cost/strength
 * badges or the text box) and `artCrop` fits the largest square in it, centered across and a little
 * above the middle (the interesting part of an illustration, faces included, sits high). The values were read
 * off the System Gateway pictures (ICE and identities are the least regular: older reprints keep
 * their old frame, with the art behind the text) and are the thing to tune if a crop shows too much
 * frame.
 */
export interface ArtCrop {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The size of the pictures of the `large` size (px), for the ratio of a crop. */
export const CARD_PICTURE_SIZE = { width: 300, height: 418 };

/** How far down the free height the square sits: 0 is at the top of the zone, 0.5 centered. */
const VERTICAL_BIAS = 0.3;

const STANDARD: ArtCrop = { x0: 0.04, y0: 0.18, x1: 0.96, y1: 0.48 };

const ZONES: Record<string, ArtCrop> = {
  event: STANDARD,
  operation: STANDARD,
  hardware: STANDARD,
  resource: STANDARD,
  asset: { x0: 0.04, y0: 0.18, x1: 0.96, y1: 0.44 },
  upgrade: { x0: 0.05, y0: 0.18, x1: 0.96, y1: 0.42 },
  // the advancement requirement sits at the left, over the lower part of the art
  agenda: { x0: 0.2, y0: 0.17, x1: 0.96, y1: 0.46 },
  // the art lies to the right of the cost and the memory units
  program: { x0: 0.2, y0: 0.13, x1: 0.98, y1: 0.45 },
  // the text box covers the upper part; the illustration shows below it, clear of the strength
  ice: { x0: 0.22, y0: 0.5, x1: 0.9, y1: 0.8 },
  // identities: the Corp's art runs the full width under the name banner, down to the badges; the
  // Runner's sits in an octagon under the banner, the head right at its top
  corp_identity: { x0: 0.02, y0: 0.17, x1: 0.98, y1: 0.58 },
  runner_identity: { x0: 0.26, y0: 0.2, x1: 0.74, y1: 0.5 },
};

/** The box of the square (in pixels of the picture) that fits in the art zone of a card type. */
export function artCrop(cardTypeId: string): ArtCrop {
  const zone = ZONES[cardTypeId] ?? STANDARD;
  const zoneW = zone.x1 - zone.x0;
  const zoneH = zone.y1 - zone.y0;
  // a square is as many fractions wider than high as the picture is taller than wide
  const widthPerHeight = CARD_PICTURE_SIZE.height / CARD_PICTURE_SIZE.width;
  const h = Math.min(zoneH, zoneW / widthPerHeight);
  const w = h * widthPerHeight;
  const x0 = zone.x0 + (zoneW - w) / 2;
  const y0 = zone.y0 + (zoneH - h) * VERTICAL_BIAS;
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}
