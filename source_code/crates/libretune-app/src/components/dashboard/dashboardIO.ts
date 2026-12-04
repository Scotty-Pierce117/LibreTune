/**
 * Dashboard bundle import/export helpers.
 *
 * A bundle is a single JSON document that carries a dashboard plus every
 * gauge it references — the "self-contained dashboard" export unit. Gauge
 * files embed their fonts/images already, so no asset copying is needed.
 */

import type { DashFile, GaugeFile } from '@libretune/gauge-core';

export const BUNDLE_KIND = 'ltdashbundle';

export interface DashBundle {
  kind: typeof BUNDLE_KIND;
  schema_version: number;
  dash: DashFile;
  gauges: GaugeFile[];
}

export function buildBundle(dash: DashFile, gauges: GaugeFile[]): DashBundle {
  return { kind: BUNDLE_KIND, schema_version: 2, dash, gauges };
}

export function serializeBundle(bundle: DashBundle): string {
  return JSON.stringify(bundle, null, 2);
}

/** Parse and sanity-check a bundle document. */
export function parseBundle(text: string): DashBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`not valid JSON: ${String(e)}`);
  }
  const bundle = parsed as Partial<DashBundle>;
  if (bundle.kind !== BUNDLE_KIND) {
    throw new Error('not a LibreTune dash bundle (missing kind: "ltdashbundle")');
  }
  if (!bundle.dash || !Array.isArray(bundle.gauges)) {
    throw new Error('bundle is missing its dashboard or gauges');
  }
  return bundle as DashBundle;
}

/** Parse a single exported `.ltgauge` document. */
export function parseGaugeFile(text: string): GaugeFile {
  const parsed = JSON.parse(text) as Partial<GaugeFile>;
  if (!parsed || typeof parsed !== 'object' || !parsed.id || !parsed.renderer) {
    throw new Error('not a gauge file (missing id or renderer)');
  }
  if (parsed.schema_version !== 2) {
    throw new Error(`unsupported schema_version ${String(parsed.schema_version)}`);
  }
  return parsed as GaugeFile;
}

export function slug(name: string, fallback = 'gauge'): string {
  const out = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return out || fallback;
}

export function dirSeparator(dir: string): string {
  return dir.includes('\\') ? '\\' : '/';
}

/** Collision-free file path inside a library directory. */
export function uniquePath(
  dir: string,
  name: string,
  extension: string,
  existing: readonly string[],
  /** File stem used when the name has no alphanumerics at all. */
  fallback = 'gauge',
): string {
  const sep = dirSeparator(dir);
  const base = slug(name, fallback);
  const lower = existing.map((p) => p.toLowerCase());
  let candidate = `${dir}${sep}${base}.${extension}`;
  let n = 2;
  while (lower.includes(candidate.toLowerCase())) {
    candidate = `${dir}${sep}${base}-${n}.${extension}`;
    n += 1;
  }
  return candidate;
}

export interface ChannelMismatch {
  gaugeId: string;
  gaugeName: string;
  channel: string;
  suggestion?: string;
}

/**
 * Gauges whose primary channel does not exist in the target tune. The
 * suggestion is the closest available name (case-insensitive, then by
 * shared prefix), which the remap dialog preselects.
 */
export function findChannelMismatches(
  gauges: readonly GaugeFile[],
  availableChannels: readonly string[],
): ChannelMismatch[] {
  const lower = new Map(availableChannels.map((c) => [c.toLowerCase(), c]));
  const out: ChannelMismatch[] = [];
  for (const gauge of gauges) {
    const channel = gauge.data.channel;
    if (!channel) continue;
    if (lower.has(channel.toLowerCase())) continue;
    out.push({
      gaugeId: gauge.id,
      gaugeName: gauge.name,
      channel,
      suggestion: suggestChannel(channel, availableChannels),
    });
  }
  return out;
}

function suggestChannel(channel: string, available: readonly string[]): string | undefined {
  const c = channel.toLowerCase();
  const exact = available.find((a) => a.toLowerCase() === c);
  if (exact) return exact;
  const startsWith = available.find(
    (a) => a.toLowerCase().startsWith(c) || c.startsWith(a.toLowerCase()),
  );
  if (startsWith) return startsWith;
  const contains = available.find((a) => a.toLowerCase().includes(c) || c.includes(a.toLowerCase()));
  return contains;
}
