/**
 * Asset reference integrity for a gauge file.
 *
 * Artwork is embedded in the gauge itself (`assets.images[]`) and pointed at
 * by id from four style fields: `style.lamp.on_image`,
 * `style.lamp.off_image`, `style.face.image` and `style.needle.image`.
 * Because the Assets inspector edits the list, a rename or a removal there
 * would otherwise strand those ids — the validator rejects a dangling
 * reference, and until save time a lamp silently falls back to its
 * procedural lens. These helpers keep the list and the references in step at
 * the moment of the edit.
 *
 * Everything is pure and returns a new document; the caller owns dirty
 * tracking and IO.
 */

import type { GaugeFile, ImageAsset, StyleTokens } from '@libretune/gauge-core';

/** Style sections that can carry an asset id. */
type RefSection = 'lamp' | 'face' | 'needle';

/**
 * Every style field that references `assets.images[].id`.
 *
 * Kept in step with the validator's dangling-reference checks in
 * `dash::v2::validate` (`style.lamp.{on,off}_image`, `style.face.image`,
 * `style.needle.image`).
 */
const REF_FIELDS: ReadonlyArray<readonly [RefSection, string]> = [
  ['lamp', 'on_image'],
  ['lamp', 'off_image'],
  ['face', 'image'],
  ['needle', 'image'],
];

/** Ids of the images embedded in `gauge`, in file order. */
export function assetIds(gauge: GaugeFile): string[] {
  return (gauge.assets?.images ?? []).map((a) => a.id);
}

/** Copy `gauge` with every asset reference to `from` replaced by `to`. */
function remapRefs(gauge: GaugeFile, from: string, to: string | null): GaugeFile {
  if (!gauge.style) return gauge;
  const style = gauge.style as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;
  for (const [section, field] of REF_FIELDS) {
    const tokens = style[section] as Record<string, unknown> | null | undefined;
    if (!tokens || tokens[field] !== from) continue;
    if (!next) next = { ...style };
    next[section] = { ...tokens, [field]: to };
  }
  return next ? { ...gauge, style: next as StyleTokens } : gauge;
}

/** Copy `gauge` with a different embedded-image list (fonts untouched). */
function withImages(gauge: GaugeFile, images: ImageAsset[]): GaugeFile {
  return { ...gauge, assets: { ...(gauge.assets ?? {}), images } };
}

/** Outcome of a rename: the new gauge, or why the edit was refused. */
export interface AssetRename {
  /** The renamed gauge; the input document unchanged when `error` is set. */
  gauge: GaugeFile;
  /** Human-readable reason the rename was refused, else `null`. */
  error: string | null;
}

/**
 * Rename the embedded asset `from` to `to`, remapping every reference to it.
 *
 * Refused — with the document left untouched — when the new id is blank, when
 * `from` is not an embedded asset, or when another asset already uses `to`:
 * the validator rejects duplicate ids, so allowing it here would just move the
 * failure to save time, where it blocks the whole dashboard.
 */
export function renameAsset(gauge: GaugeFile, from: string, to: string): AssetRename {
  const id = to.trim();
  const images = gauge.assets?.images ?? [];
  if (!id) return { gauge, error: 'Asset id must not be empty.' };
  if (id === from) return { gauge, error: null };
  if (!images.some((a) => a.id === from)) {
    return { gauge, error: `No asset named “${from}” to rename.` };
  }
  if (images.some((a) => a.id === id)) {
    return { gauge, error: `Asset id “${id}” is already used.` };
  }
  const renamed = images.map((a) => (a.id === from ? { ...a, id } : a));
  return { gauge: remapRefs(withImages(gauge, renamed), from, id), error: null };
}

/**
 * Remove the embedded asset `id` and clear every reference to it.
 *
 * Removing artwork leaves the lamp on the procedural lens (or on its text
 * tell-tale) — what the user asked for by deleting the image. What it must
 * not leave behind is a stale id that fails validation on the next save.
 */
export function removeAsset(gauge: GaugeFile, id: string): GaugeFile {
  const images = (gauge.assets?.images ?? []).filter((a) => a.id !== id);
  return remapRefs(withImages(gauge, images), id, null);
}
