/**
 * Cluster creation and duplication.
 *
 * A "cluster" is a dashboard plus the gauges it references — the unit the
 * reference fixtures are built from (a shell, some dials, a lamp strip). The
 * file format has no cluster entity: a cluster *is* one `.ltdash` plus the
 * `.ltgauge` files its placements point at. This module owns the id
 * bookkeeping that makes copying one safe.
 *
 * Everything here is pure and returns new documents; the caller writes them
 * and owns the paths. That keeps the one genuinely error-prone part —
 * remapping ids so a copy does not alias the original — testable without IO.
 */

import type { DashFile, GaugeFile, Page } from '@libretune/gauge-core';
import { uniquePath } from './dashboardIO';

/**
 * A dangling reference, counted once however many times it is placed.
 */
export interface ClusterDraft {
  /** The new dashboard, with fresh page ids and remapped gauge references. */
  dash: DashFile;
  /** New gauge documents (one per referenced gauge). */
  gauges: GaugeFile[];
  /**
   * Original gauge id → new gauge id. Callers that need to relate a copy
   * back to its source (repointing a dangling reference, for instance) use
   * this rather than re-deriving the mapping.
   */
  gaugeIdMap: Map<string, string>;
  /** Gauges referenced by the source dashboard but absent from the library. */
  missing: string[];
}

/** Deep copy of JSON-shaped data (all documents are JSON). */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * First free name in the `base copy`, `base copy 2`, … series.
 *
 * Names are what the user sees in the selector and what an on-gauge title
 * prints, so a copy is named after its source rather than after its file.
 */
export function nextCopyName(existing: readonly string[], base: string): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  const stem = base.replace(/\s+copy(\s+\d+)?$/i, '').trim() || 'Cluster';
  let candidate = `${stem} copy`;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${stem} copy ${n}`;
    n += 1;
  }
  return candidate;
}

/** First free name in the `base`, `base 2`, … series. */
export function uniqueName(existing: readonly string[], requested: string): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  const base = requested.trim() || 'Cluster';
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

/** A one-page, empty dashboard with a neutral backdrop. */
export function blankCluster(name: string, newId: () => string): DashFile {
  return {
    schema_version: 2,
    name,
    pages: [
      {
        id: newId(),
        name: 'Cluster',
        background: { color: '#050608' },
        items: [],
      },
    ],
  };
}

/**
 * Copy a dashboard and every gauge it references.
 *
 * The copies get fresh ULIDs so editing the duplicate never touches the
 * original. Gauge **names** are kept verbatim: the name is the on-gauge
 * title, so appending "copy" would print "TACHOMETER COPY" on the dial of
 * every duplicated cluster.
 *
 * Gauges the source references but the library does not hold (an undefined
 * file, or one skipped at load) are reported in `missing` and left pointing
 * at their original id, so the placement still shows as unresolved rather
 * than silently vanishing.
 */
export function duplicateCluster(input: {
  dash: DashFile;
  gauges: readonly GaugeFile[];
  newId: () => string;
  /** Overrides the generated "<name> copy" name. */
  name?: string;
}): ClusterDraft {
  const byId = new Map(input.gauges.map((g) => [g.id, g]));
  const gaugeIdMap = new Map<string, string>();
  const missing: string[] = [];
  const copies: GaugeFile[] = [];
  // Which source ids have been decided on — found *and* not found — so a
  // gauge placed on three pages is copied once and a dangling reference is
  // reported once, not once per placement.
  const seen = new Set<string>();

  // One copy per referenced gauge, in first-reference order, so a gauge
  // placed on two pages stays a single gauge in the library.
  for (const page of input.dash.pages) {
    for (const item of page.items) {
      if (seen.has(item.gauge_ref)) continue;
      seen.add(item.gauge_ref);
      const source = byId.get(item.gauge_ref);
      if (!source) {
        missing.push(item.gauge_ref);
        continue;
      }
      const copy = clone(source);
      copy.id = input.newId();
      gaugeIdMap.set(source.id, copy.id);
      copies.push(copy);
    }
  }

  const pages: Page[] = input.dash.pages.map((page) => ({
    ...clone(page),
    id: input.newId(),
    items: page.items.map((item) => ({
      ...clone(item),
      gauge_ref: gaugeIdMap.get(item.gauge_ref) ?? item.gauge_ref,
    })),
  }));

  const dash: DashFile = {
    ...clone(input.dash),
    name: input.name ?? input.dash.name,
    pages,
  };

  return { dash, gauges: copies, gaugeIdMap, missing };
}

/** True when a dashboard references at least one gauge file. */
export function clusterGaugeCount(
  dash: DashFile,
  /** Ids that actually exist; dangling references are not counted. */
  knownIds?: ReadonlySet<string>,
): number {
  const ids = new Set<string>();
  for (const page of dash.pages) {
    for (const item of page.items) {
      if (knownIds && !knownIds.has(item.gauge_ref)) continue;
      ids.add(item.gauge_ref);
    }
  }
  return ids.size;
}

/**
 * Where a cluster's documents go.
 *
 * Splitting allocation out of the component makes the part that can destroy
 * data — a path choice that overwrites an existing file — testable without
 * touching the filesystem. The caller writes `writes` in order and then
 * `dash`, and is responsible for removing anything already written if one
 * fails.
 */
export interface ClusterWritePlan {
  /** Gauge writes, then the dashboard, in write order. */
  writes: Array<{ path: string; doc: GaugeFile | DashFile }>;
  /** Convenience handle for the dashboard write (the last entry). */
  dashPath: string;
}

export function planClusterWrite(input: {
  draft: ClusterDraft;
  gaugesDir: string;
  dashboardsDir: string;
  existingGaugePaths: readonly string[];
  existingDashPaths: readonly string[];
}): ClusterWritePlan {
  // Accumulate as we go: two gauges in one cluster may share a name.
  const gaugePaths = [...input.existingGaugePaths];
  const writes: Array<{ path: string; doc: GaugeFile | DashFile }> = [];

  for (const gauge of input.draft.gauges) {
    const path = uniquePath(input.gaugesDir, gauge.name, 'ltgauge', gaugePaths, 'gauge');
    gaugePaths.push(path);
    writes.push({ path, doc: gauge });
  }

  const dashPath = uniquePath(
    input.dashboardsDir,
    input.draft.dash.name,
    'ltdash',
    input.existingDashPaths,
    'cluster',
  );
  writes.push({ path: dashPath, doc: input.draft.dash });

  return { writes, dashPath };
}
