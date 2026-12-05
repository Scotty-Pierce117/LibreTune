import { describe, expect, it } from 'vitest';
import type { DashFile, GaugeFile } from '@libretune/gauge-core';
import {
  blankCluster,
  clusterGaugeCount,
  duplicateCluster,
  nextCopyName,
  planClusterWrite,
  uniqueName,
} from '../clusterOps';

/** Deterministic id source so assertions can name the copies. */
function counter(): () => string {
  let n = 0;
  return () => `id-${++n}`;
}

function gauge(over: Partial<GaugeFile> & Pick<GaugeFile, 'id' | 'name'>): GaugeFile {
  return {
    schema_version: 2,
    renderer: { id: 'analog-dial' },
    data: { channel: 'rpm', range: { min: 0, max: 8000 } },
    ...over,
  } as GaugeFile;
}

function cluster(over: Partial<DashFile> = {}): DashFile {
  return {
    schema_version: 2,
    name: 'Libre Integrale',
    pages: [
      {
        id: 'page-1',
        name: 'Cluster',
        background: { color: '#050505' },
        items: [
          { gauge_ref: 'tach', layout: { x: 0, y: 0, w: 0.3, h: 0.4 }, z: 1 },
          { gauge_ref: 'shell', layout: { x: 0, y: 0, w: 1, h: 1 }, z: 0 },
          // The same gauge placed twice must still copy once.
          { gauge_ref: 'tach', layout: { x: 0.6, y: 0, w: 0.3, h: 0.4 }, z: 2 },
        ],
      },
      {
        id: 'page-2',
        name: 'Detail',
        items: [{ gauge_ref: 'lamp', layout: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, z: 0 }],
      },
    ],
    ...over,
  };
}

const gauges = [
  gauge({ id: 'tach', name: 'Tachometer' }),
  gauge({ id: 'shell', name: 'Shell', renderer: { id: 'integrale-shell', source: 'function drawStatic(){}', api: 'ltgauge-draw/1' } }),
  gauge({ id: 'lamp', name: 'OIL', renderer: { id: 'led' } }),
];

describe('cluster naming', () => {
  it('numbers successive copies', () => {
    expect(nextCopyName([], 'Dash')).toBe('Dash copy');
    expect(nextCopyName(['Dash', 'Dash copy'], 'Dash')).toBe('Dash copy 2');
    expect(nextCopyName(['Dash copy', 'Dash copy 2'], 'Dash')).toBe('Dash copy 3');
  });

  it('does not stack "copy" onto a copy', () => {
    expect(nextCopyName([], 'Dash copy 2')).toBe('Dash copy');
  });

  it('de-duplicates an explicitly requested name', () => {
    expect(uniqueName(['Cluster'], 'Cluster')).toBe('Cluster 2');
    expect(uniqueName([], '  ')).toBe('Cluster');
    expect(uniqueName(['Cluster', 'Cluster 2'], 'Cluster')).toBe('Cluster 3');
  });
});

describe('blankCluster', () => {
  it('creates one empty page with a backdrop', () => {
    const dash = blankCluster('New cluster', counter());
    expect(dash.name).toBe('New cluster');
    expect(dash.schema_version).toBe(2);
    expect(dash.pages).toHaveLength(1);
    expect(dash.pages[0].items).toEqual([]);
    expect(dash.pages[0].background?.color).toBeTruthy();
  });
});

describe('duplicateCluster', () => {
  it('gives every gauge and page a fresh id', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter(), name: 'Copy' });
    const ids = draft.gauges.map((g) => g.id);
    expect(ids).toEqual(['id-1', 'id-2', 'id-3']);
    expect(ids).not.toContain('tach');
    expect(draft.dash.pages.map((p) => p.id)).toEqual(['id-4', 'id-5']);
    expect(draft.dash.name).toBe('Copy');
  });

  it('records the source → copy mapping', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter() });
    expect([...draft.gaugeIdMap.entries()]).toEqual([
      ['tach', 'id-1'],
      ['shell', 'id-2'],
      ['lamp', 'id-3'],
    ]);
  });

  it('remaps every placement to the copy', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter() });
    const refs = draft.dash.pages.flatMap((p) => p.items.map((i) => i.gauge_ref));
    expect(refs).toEqual(['id-1', 'id-2', 'id-1', 'id-3']);
    // No leftover reference to an original id.
    for (const original of ['tach', 'shell', 'lamp']) expect(refs).not.toContain(original);
  });

  it('copies a gauge placed twice only once', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter() });
    expect(draft.gauges).toHaveLength(3);
    expect(new Set(draft.gauges.map((g) => g.id)).size).toBe(3);
  });

  it('copies a gauge shared by two pages once, and points both at it', () => {
    const dash = cluster();
    // The second page reuses the tach from the first.
    dash.pages[1].items.push({ gauge_ref: 'tach', layout: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, z: 1 });
    const draft = duplicateCluster({ dash, gauges, newId: counter() });

    expect(draft.gauges.filter((g) => g.name === 'Tachometer')).toHaveLength(1);
    const page2Refs = draft.dash.pages[1].items.map((i) => i.gauge_ref);
    expect(page2Refs[1]).toBe(draft.gaugeIdMap.get('tach'));
    // Both pages agree on which copy they use.
    expect(draft.dash.pages[0].items[0].gauge_ref).toBe(draft.gaugeIdMap.get('tach'));
  });

  it('every placement resolves to a copy id or a reported dangling reference', () => {
    const dash = cluster();
    dash.pages[0].items.push(
      { gauge_ref: 'ghost', layout: { x: 0, y: 0, w: 0.1, h: 0.1 }, z: 5 },
    );
    const draft = duplicateCluster({ dash, gauges: [gauges[0]], newId: counter() });
    const copyIds = new Set(draft.gauges.map((g) => g.id));
    const missing = new Set(draft.missing);

    for (const page of draft.dash.pages) {
      for (const item of page.items) {
        expect(
          copyIds.has(item.gauge_ref) || missing.has(item.gauge_ref),
          `${item.gauge_ref} is neither a copy nor a reported gap`,
        ).toBe(true);
      }
    }
  });

  it('preserves per-placement overrides and layout', () => {
    const dash = cluster();
    dash.pages[0].items[0] = {
      gauge_ref: 'tach',
      layout: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
      anchor: 'bottom_right',
      z: 7,
      channel_override: 'rpm2',
      style_overrides: { palette: { needle: '#ff0000' } },
      motion_overrides: { preset: 'racing' },
      enabled_condition: 'hasRpm2',
    };
    const draft = duplicateCluster({ dash, gauges, newId: counter() });
    const copy = draft.dash.pages[0].items[0];
    expect(copy.anchor).toBe('bottom_right');
    expect(copy.z).toBe(7);
    expect(copy.channel_override).toBe('rpm2');
    expect(copy.style_overrides?.palette?.needle).toBe('#ff0000');
    expect(copy.motion_overrides?.preset).toBe('racing');
    expect(copy.enabled_condition).toBe('hasRpm2');
    expect(copy.layout).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
  });

  it('keeps gauge names verbatim so the on-gauge title is unchanged', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter() });
    expect(draft.gauges.map((g) => g.name)).toEqual(['Tachometer', 'Shell', 'OIL']);
  });

  it('copies two gauges that share a name', () => {
    const same = [
      gauge({ id: 'a', name: 'Coolant' }),
      gauge({ id: 'b', name: 'Coolant' }),
    ];
    const dash = cluster();
    dash.pages[0].items = [
      { gauge_ref: 'a', layout: { x: 0, y: 0, w: 0.2, h: 0.2 }, z: 0 },
      { gauge_ref: 'b', layout: { x: 0.3, y: 0, w: 0.2, h: 0.2 }, z: 1 },
    ];
    const draft = duplicateCluster({ dash, gauges: same, newId: counter() });
    expect(draft.gauges.map((g) => g.name)).toEqual(['Coolant', 'Coolant']);
    expect(new Set(draft.gauges.map((g) => g.id)).size).toBe(2);
  });

  it('copies embedded artwork and painter source', () => {
    const withArt = [
      ...gauges,
      gauge({
        id: 'art',
        name: 'OIL',
        renderer: { id: 'led' },
        assets: { fonts: [], images: [{ id: 'on', kind: 'svg', data: 'PHN2Zy8+' }] },
        style: { lamp: { on_image: 'on', off_image: 'on' } },
      } as Partial<GaugeFile> & Pick<GaugeFile, 'id' | 'name'>),
    ];
    const dash = cluster();
    dash.pages[0].items.push({ gauge_ref: 'art', layout: { x: 0, y: 0, w: 0.1, h: 0.1 }, z: 9 });

    const draft = duplicateCluster({ dash, gauges: withArt, newId: counter() });
    const copy = draft.gauges.find((g) => g.name === 'OIL' && g.assets);
    expect(copy?.assets?.images?.[0].data).toBe('PHN2Zy8+');
    expect(copy?.style?.lamp?.on_image).toBe('on');
  });

  it('does not alias the source documents', () => {
    const source = cluster();
    const draft = duplicateCluster({ dash: source, gauges, newId: counter() });
    draft.dash.pages[0].items[0].layout.x = 0.5;
    expect(source.pages[0].items[0].layout.x).toBe(0);
  });

  it('preserves non-id dashboard state (background, defaults, assets)', () => {
    const source = cluster({
      defaults: { motion: { preset: 'analog' } },
      assets: { fonts: [], images: [{ id: 'bg', kind: 'png', data: 'iVBORw0=' }] },
    });
    const draft = duplicateCluster({ dash: source, gauges, newId: counter() });
    expect(draft.dash.pages[0].background?.color).toBe('#050505');
    expect(draft.dash.defaults?.motion?.preset).toBe('analog');
    expect(draft.dash.assets?.images?.[0].id).toBe('bg');
  });

  it('reports referenced gauges that are not in the library', () => {
    const draft = duplicateCluster({
      dash: cluster(),
      gauges: [gauges[0]],
      newId: counter(),
    });
    expect(draft.missing).toEqual(['shell', 'lamp']);
    // The dangling placements keep their original ref rather than vanishing.
    const refs = draft.dash.pages.flatMap((p) => p.items.map((i) => i.gauge_ref));
    expect(refs).toContain('shell');
  });

  it('reports a dangling reference once, however often it is placed', () => {
    const dash = cluster();
    dash.pages[0].items.push(
      { gauge_ref: 'ghost', layout: { x: 0, y: 0, w: 0.1, h: 0.1 }, z: 5 },
    );
    dash.pages[1].items.push(
      { gauge_ref: 'ghost', layout: { x: 0.2, y: 0.2, w: 0.1, h: 0.1 }, z: 5 },
    );
    const draft = duplicateCluster({ dash, gauges, newId: counter() });
    expect(draft.missing).toEqual(['ghost']);
  });
});

describe('clusterGaugeCount', () => {
  it('counts unique referenced gauges', () => {
    expect(clusterGaugeCount(cluster())).toBe(3);
  });

  it('does not count dangling references when the known ids are given', () => {
    const dash = cluster();
    dash.pages[1].items.push({ gauge_ref: 'ghost', layout: { x: 0, y: 0, w: 0.1, h: 0.1 }, z: 1 });
    expect(clusterGaugeCount(dash)).toBe(4);
    expect(clusterGaugeCount(dash, new Set(['tach', 'shell', 'lamp']))).toBe(3);
  });
});

describe('planClusterWrite', () => {
  const dirs = {
    gaugesDir: 'C:\\data\\dashboards\\gauges',
    dashboardsDir: 'C:\\data\\dashboards',
  };

  it('writes gauges then the dashboard, at distinct paths', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter(), name: 'Copy' });
    const plan = planClusterWrite({
      draft,
      ...dirs,
      existingGaugePaths: [],
      existingDashPaths: [],
    });

    expect(plan.writes.map((w) => w.path)).toEqual([
      'C:\\data\\dashboards\\gauges\\tachometer.ltgauge',
      'C:\\data\\dashboards\\gauges\\shell.ltgauge',
      'C:\\data\\dashboards\\gauges\\oil.ltgauge',
      'C:\\data\\dashboards\\copy.ltdash',
    ]);
    expect(plan.dashPath).toBe('C:\\data\\dashboards\\copy.ltdash');
    // The dashboard is last, so a failed gauge write never leaves a cluster
    // that the selector can show with missing gauges.
    expect(plan.writes[plan.writes.length - 1].path).toBe(plan.dashPath);
  });

  it('never reuses an existing path', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter(), name: 'Copy' });
    const plan = planClusterWrite({
      draft,
      ...dirs,
      existingGaugePaths: ['C:\\data\\dashboards\\gauges\\tachometer.ltgauge'],
      existingDashPaths: ['C:\\data\\dashboards\\copy.ltdash'],
    });

    expect(plan.writes[0].path).toBe('C:\\data\\dashboards\\gauges\\tachometer-2.ltgauge');
    expect(plan.dashPath).toBe('C:\\data\\dashboards\\copy-2.ltdash');
    const paths = plan.writes.map((w) => w.path);
    expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(paths.length);
  });

  it('gives two gauges with the same name distinct files', () => {
    const dash = cluster();
    dash.pages[0].items = [
      { gauge_ref: 'a', layout: { x: 0, y: 0, w: 0.2, h: 0.2 }, z: 0 },
      { gauge_ref: 'b', layout: { x: 0.3, y: 0, w: 0.2, h: 0.2 }, z: 1 },
    ];
    const draft = duplicateCluster({
      dash,
      gauges: [gauge({ id: 'a', name: 'Coolant' }), gauge({ id: 'b', name: 'Coolant' })],
      newId: counter(),
    });
    const plan = planClusterWrite({
      draft,
      ...dirs,
      existingGaugePaths: [],
      existingDashPaths: [],
    });
    expect(plan.writes.slice(0, 2).map((w) => w.path)).toEqual([
      'C:\\data\\dashboards\\gauges\\coolant.ltgauge',
      'C:\\data\\dashboards\\gauges\\coolant-2.ltgauge',
    ]);
  });

  it('falls back to a usable stem when a name has no alphanumerics', () => {
    const draft = duplicateCluster({ dash: cluster(), gauges, newId: counter(), name: '!!!' });
    const plan = planClusterWrite({
      draft,
      ...dirs,
      existingGaugePaths: [],
      existingDashPaths: [],
    });
    expect(plan.dashPath).toBe('C:\\data\\dashboards\\cluster.ltdash');
  });
});
