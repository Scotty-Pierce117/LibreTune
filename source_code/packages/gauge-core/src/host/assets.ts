/**
 * `AssetCache` — decode embedded artwork once per gauge.
 *
 * Gauge and dashboard files carry their images inline as base64
 * (`Assets.images`, `kind: png | gif | svg`). Nothing here touches disk: the
 * file *is* the asset bundle, which is what keeps a `.ltgauge` or
 * `.ltdashbundle` self-contained.
 *
 * Resolution is deliberately synchronous and non-throwing: a renderer asks
 * for an id and either gets an image or `null` for this frame. A miss kicks
 * a decode and calls `onLoad` when it lands, and the host invalidates its
 * static layer so the next frame picks the artwork up. That keeps the
 * drawing contract ("no queries") intact — the renderer never waits, and a
 * gauge that references a broken asset simply draws without it.
 */

import type { Assets } from '../generated/Assets';
import type { ImageAsset } from '../generated/ImageAsset';

/** The one thing a renderer may ask for: "give me this asset, if it's ready". */
export interface ImageResolver {
  get(id: string): CanvasImageSource | null;
}

const MIME_BY_KIND: Readonly<Record<string, string>> = {
  svg: 'image/svg+xml',
  gif: 'image/gif',
  png: 'image/png',
};

/** Data URL for an embedded asset. */
export function assetDataUrl(asset: ImageAsset): string {
  const mime = MIME_BY_KIND[asset.kind] ?? 'image/png';
  return `data:${mime};base64,${asset.data}`;
}

/**
 * True when two embedded-image lists carry the same artwork: the same ids, in
 * the same order, with the same kind and encoded bytes.
 *
 * Ids alone are not enough. Re-encoding an image under an existing id (the
 * designer replacing a lamp's artwork, an AI proposal rewriting a face) is a
 * changed bundle, and a cache that compared only the id list would keep
 * drawing the old bitmap forever.
 */
function sameImages(a: readonly ImageAsset[], b: readonly ImageAsset[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((asset, i) => {
    const other = b[i];
    return (
      other !== undefined &&
      asset.id === other.id &&
      asset.kind === other.kind &&
      asset.data === other.data
    );
  });
}

export class AssetCache implements ImageResolver {
  private readonly sources = new Map<string, ImageAsset>();
  private readonly decoded = new Map<string, CanvasImageSource>();
  private readonly loading = new Set<string>();
  private readonly failed = new Set<string>();
  private disposed = false;
  /**
   * A snapshot of the artwork this cache decoded, for [`AssetCache.matches`].
   * A copy, not the caller's array: a designer that re-encodes an image in
   * place (same array, same id, new bytes) must still count as a change.
   */
  private readonly origin: readonly ImageAsset[];

  /**
   * @param assets  The gauge's own assets (dashboards keep theirs separate).
   * @param onLoad  Called once per asset that finishes decoding, and once
   *                per asset that fails. The host invalidates its static
   *                layer here.
   */
  constructor(
    assets: Assets | null | undefined,
    private readonly onLoad: () => void = () => {},
  ) {
    const images = assets?.images ?? [];
    this.origin = images.map((asset) => ({ ...asset }));
    for (const image of images) {
      this.sources.set(image.id, image);
    }
    // Decode everything up front. Loading lazily on first use means the very
    // first frame in a state draws the procedural fallback, which for a lamp
    // reads as a flicker; a dashboard has a handful of small SVGs, so the
    // whole set is cheaper than that surprise.
    for (const source of this.sources.values()) this.request(source);
  }

  /** True when `assets` is the artwork this cache decoded (ids *and* bytes). */
  matches(assets: Assets | null | undefined): boolean {
    return sameImages(this.origin, assets?.images ?? []);
  }

  /**
   * The image for `id`, or null while unknown / still decoding / broken.
   * Every asset is requested at construction, so a miss here is a reference
   * error or a failed decode, not "not asked for yet".
   */
  get(id: string): CanvasImageSource | null {
    if (this.disposed) return null;
    const ready = this.decoded.get(id);
    if (ready) return ready;
    const source = this.sources.get(id);
    if (!source) return null;
    if (!this.loading.has(id) && !this.failed.has(id)) this.request(source);
    return null;
  }

  /** True when an id exists in the file (decoded or not). */
  has(id: string): boolean {
    return this.sources.has(id);
  }

  /** Every asset id in the file — painters get this list as `ctx.assets`. */
  ids(): string[] {
    return [...this.sources.keys()];
  }

  /** True while at least one decode is in flight (the host keeps drawing). */
  get pending(): boolean {
    return this.loading.size > 0;
  }

  /** Release decoded images (host dispose). */
  dispose(): void {
    this.disposed = true;
    this.decoded.clear();
    this.loading.clear();
  }

  private request(source: ImageAsset): void {
    // Outside a browser (tests, SSR) there is nothing to decode into; the
    // gauge still draws, just without artwork.
    if (typeof Image === 'undefined') {
      this.failed.add(source.id);
      return;
    }
    this.loading.add(source.id);
    const img = new Image();
    img.onload = () => {
      this.loading.delete(source.id);
      if (this.disposed) return;
      this.decoded.set(source.id, img);
      this.onLoad();
    };
    img.onerror = () => {
      this.loading.delete(source.id);
      if (this.disposed) return;
      // Latched: a broken asset must not be re-requested every frame.
      this.failed.add(source.id);
      this.onLoad();
    };
    img.src = assetDataUrl(source);
  }
}
