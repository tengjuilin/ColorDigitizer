// Map tool, reading colors (pure): the flag bits a value can carry, and the colorbar's samples with a cached
// color → value reader, shared by the field (extract.ts) and the profiles (profiles.ts).
import { colorDistance, rgbToLab } from 'colormeris';
import { colorbarSamples, labToT, makeValueFn } from '@/core/imaging/colorbar.ts';
import { ticksWithT } from '@/core/project/project.ts';
import type { ColorbarSample, Panel, PanelSettings, PixelImage, Rgb } from '@/shared/types/index.ts';

// Flags per value.
export const FLAG_DELTA_E = 1;
export const FLAG_LOW = 2;
export const FLAG_HIGH = 4;

/** How a color reads (makeColorReader); clip is FLAG_LOW or FLAG_HIGH when it is at an end of the bar, else 0. */
export interface ColorHit {
  t: number;
  value: number;
  deltaE: number;
  clip: number;
}

// A color counts as at an end of the colorbar (possibly clipped) when it is
// about as close to the end color as to its best match. A t threshold would
// miss it: the end pixel of a bar covers several equal samples, and the match
// lands on the first of them.
const CLIP_DELTA_E = 0.5;

// rgb → {t, value, deltaE, clip}, cached per color: maps repeat colors
// heavily, and the colorbar search is the expensive part.
function makeColorReader(samples: ColorbarSample[], valueAt: (t: number) => number, settings: PanelSettings) {
  const cache = new Map<number, ColorHit>();
  const dist = colorDistance(settings.distance);
  const first = samples[0].lab;
  const last = samples[samples.length - 1].lab;
  // The bar may have been placed from its high end: low and high are about values, not about which end came first.
  const [atStart, atEnd] = valueAt(0) <= valueAt(1) ? [FLAG_LOW, FLAG_HIGH] : [FLAG_HIGH, FLAG_LOW];
  // Neighbouring pixels mostly share a color, so the last one is looked at before the cache.
  let lastKey = -1;
  let lastHit: ColorHit | null = null;
  const readLevels = (r: number, g: number, b: number): ColorHit => {
    const key = (r << 16) | (g << 8) | b;
    if (key === lastKey) return lastHit!;
    let hit = cache.get(key);
    if (!hit) {
      const lab = rgbToLab([r, g, b]);
      const { t, deltaE } = labToT(lab, samples, settings.distance);
      const clip =
        dist(lab, first) <= deltaE + CLIP_DELTA_E ? atStart : dist(lab, last) <= deltaE + CLIP_DELTA_E ? atEnd : 0;
      hit = { t, value: valueAt(t), deltaE, clip };
      cache.set(key, hit);
    }
    lastKey = key;
    lastHit = hit;
    return hit;
  };
  const read = (rgb: Rgb) => readLevels(Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]));
  return { read, readLevels };
}

// The colorbar's samples and color reader depend only on the image, the
// colorbar and the distance. Profiles are read again on every drag or sweep
// frame, so the last few of each image are kept: each keeps its color cache
// warm, and rebuilding the 256 samples per profile would cost more than
// reading it. Weak: a page image takes tens of MB, and must go with its file.
const PREPARED_KEEP = 4;
export interface PreparedColorbar {
  samples: ColorbarSample[];
  read: (rgb: Rgb) => ColorHit;
  /** read() for whole channel levels (0–255), without an array. */
  readLevels: (r: number, g: number, b: number) => ColorHit;
}
const preparedCache = new WeakMap<PixelImage, { key: string; value: PreparedColorbar }[]>();

/** The panel's colorbar samples and color reader for img (the colorbar must be usable: colorbarProblem passed). */
export function prepareColorbar(img: PixelImage, panel: Panel): PreparedColorbar {
  const cb = panel.colorbar;
  const key = JSON.stringify([cb, panel.settings.distance]);
  let kept = preparedCache.get(img);
  if (!kept) preparedCache.set(img, (kept = []));
  const at = kept.findIndex((e) => e.key === key);
  if (at >= 0) {
    const [hit] = kept.splice(at, 1);
    kept.unshift(hit);
    return hit.value;
  }
  const samples = colorbarSamples(img, cb);
  const valueAt = makeValueFn(ticksWithT(cb), cb.scale);
  const value = { samples, ...makeColorReader(samples, valueAt!, panel.settings) };
  kept.unshift({ key, value });
  kept.length = Math.min(kept.length, PREPARED_KEEP);
  return value;
}
