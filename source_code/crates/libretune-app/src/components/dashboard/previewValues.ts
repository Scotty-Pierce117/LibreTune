/**
 * Synthetic channel values for the dashboard's **Preview** toggle.
 *
 * Preview is a *gauge demo*: a slow sweep (a triangle with a short rest at
 * each end) drives every gauge from its minimum to its maximum and back, so
 * the full travel, the end stops and the warning zones all get exercised, and
 * every tell-tale cycles between the two states its `on_when` rule
 * separates, so both pieces of lamp artwork are visible. No ECU, no
 * connection, no tune edits.
 *
 * Planning happens per **channel**, not per gauge: two gauges drawing the
 * same channel (a tachometer and its digital readout card, say) always
 * agree, because a demo where the number and the needle disagree reads as a
 * bug. `data.fallbacks` are honoured too — a lamp bound to `batteryVolt`
 * with a `batteryVoltage` fallback follows the row meter that displays it.
 * Channels that only indicators listen to alternate as switches; channels
 * with any other gauge sweep the union of the displayed ranges.
 *
 * Everything is a deterministic function of elapsed time — the same moment
 * always previews the same way, so a screenshot or a review comment refers
 * to something reproducible.
 */

import type { GaugeFile, OnWhen } from '@libretune/gauge-core';

/** One full min → max → min sweep. Tuned to be readable, not breathless. */
const DEFAULT_SWEEP_PERIOD_MS = 8000;

/** One on state plus one off state for a switch channel. */
const DEFAULT_SWITCH_PERIOD_MS = 3600;

/**
 * Fraction of the sweep spent resting at each end.
 *
 * A gauge demo that turns around instantly never lets you look at the end
 * stop or at a warning lamp whose threshold sits near the top of the range;
 * the dwell keeps both on screen for a beat.
 */
const SWEEP_DWELL = 0.12;

/** Golden ratio — spaces switch phases evenly instead of clustering them. */
const GOLDEN = 0.6180339887498949;

export interface PreviewOptions {
  /** Milliseconds for one full min → max → min sweep. Default 8000. */
  sweepPeriodMs?: number;
  /** Milliseconds for one on + one off switch state. Default 3600. */
  switchPeriodMs?: number;
  /** Clock in milliseconds. Defaults to `performance.now`. */
  now?: () => number;
}

/** What every gauge bound to one channel is fed during the demo. */
type ChannelPlan =
  | { kind: 'constant'; value: number }
  | { kind: 'sweep'; min: number; max: number }
  | { kind: 'switch'; on: number; off: number; phaseMs: number };

/** The `led` renderer is the indicator family; everything else shows a value. */
function isIndicator(gauge: GaugeFile): boolean {
  return gauge.renderer.id === 'led';
}

/** Channel lookup is case-insensitive and trims, matching the host. */
function channelKey(gauge: GaugeFile): string {
  return gauge.data.channel.trim().toLowerCase();
}

/**
 * Every name a gauge will accept for its channel, primary first.
 *
 * The host treats `data.fallbacks` as "the same quantity, published under a
 * different name", so the demo must too: otherwise a lamp bound to
 * `batteryVolt` would alternate while the row meter showing its
 * `batteryVoltage` fallback swept somewhere else.
 */
function channelNames(gauge: GaugeFile): string[] {
  const names = [gauge.data.channel, ...(gauge.data.fallbacks ?? [])].map((name) =>
    name.trim().toLowerCase(),
  );
  return [...new Set(names.filter((name) => name.length > 0))];
}

/** The host's lamp rule, reproduced so the demo can pick two opposing values. */
function matchesRule(raw: number, rule: OnWhen): boolean {
  const threshold = rule.value ?? 0;
  let base: boolean;
  switch (rule.op) {
    case 'truthy':
      base = raw !== 0;
      break;
    case 'gt':
      base = raw > threshold;
      break;
    case 'gte':
      base = raw >= threshold;
      break;
    case 'lt':
      base = raw < threshold;
      break;
    case 'lte':
      base = raw <= threshold;
      break;
    case 'eq':
      base = raw === threshold;
      break;
    case 'neq':
      base = raw !== threshold;
      break;
    default:
      base = raw !== 0;
  }
  return rule.invert === true ? !base : base;
}

/**
 * Two values that put a lamp into opposite states.
 *
 * A switch (`truthy`) alternates 0/1. A threshold lamp uses the range ends
 * whenever the threshold sits between them, so the lamp crosses it naturally
 * on the way up and down. If the threshold sits outside the range (a lamp
 * whose rule assumes different units than its own range), a margin past the
 * threshold is used instead of a value that can never flip.
 */
function switchLevels(gauge: GaugeFile): { on: number; off: number } {
  const lo = gauge.data.range.min;
  const hi = gauge.data.range.max;
  const rule = gauge.data.on_when ?? null;

  // No rule keeps the host's historical behaviour: lit above the midpoint.
  if (!rule) return { on: hi, off: lo };
  if (rule.op === 'truthy') return rule.invert ? { on: 0, off: 1 } : { on: 1, off: 0 };

  const span = Math.abs(hi - lo) || Math.max(Math.abs(rule.value ?? 0), 1);
  const margin = Math.max(span * 0.1, 0.5);
  const threshold = rule.value ?? 0;

  if (rule.op === 'eq' || rule.op === 'neq') {
    // A sweep would only graze an exact equality for a frame or two; the
    // demo steps off it instead, so the lamp has two visible states.
    const offThreshold = threshold === hi ? hi - margin : threshold + margin;
    const lit = rule.op === 'eq' ? threshold : offThreshold;
    const dark = rule.op === 'eq' ? offThreshold : threshold;
    return rule.invert ? { on: dark, off: lit } : { on: lit, off: dark };
  }

  const atLo = matchesRule(lo, rule);
  const atHi = matchesRule(hi, rule);
  if (atLo !== atHi) return atLo ? { on: lo, off: hi } : { on: hi, off: lo };

  const above = threshold + margin;
  const below = threshold - margin;
  const on = matchesRule(above, rule) ? above : below;
  return { on, off: on === above ? below : above };
}

/**
 * Build the demo plan for one channel.
 *
 * Only an all-indicator channel alternates as a switch; as soon as one gauge
 * displays the channel, the value sweeps so the needle moves too.
 *
 * `phaseMs` is passed in rather than derived from the channel name: hashing
 * short names piles several lamps into the same slice of the cycle, which
 * reads as "all the warnings flash together".
 */
function planChannel(members: readonly GaugeFile[], phaseMs: number): ChannelPlan {
  const displays = members.filter((gauge) => !isIndicator(gauge));

  if (displays.length === 0) {
    // One rule drives every lamp on the channel; fixtures and the designer
    // both treat a channel as one quantity, so the first is representative.
    const lamp = members[0];
    const levels = switchLevels(lamp);
    return { kind: 'switch', ...levels, phaseMs };
  }

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const gauge of displays) {
    const range = gauge.data.range;
    if (!Number.isFinite(range.min) || !Number.isFinite(range.max)) continue;
    if (range.min < min) min = range.min;
    if (range.max > max) max = range.max;
  }

  // A degenerate range cannot sweep; hold the only value there is.
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return { kind: 'constant', value: Number.isFinite(min) ? min : 0 };
  }
  return { kind: 'sweep', min, max };
}

/** Where the sweep sits (0 = min, 1 = max) at a 0..1 position in the cycle. */
function sweepPosition(phase: number): number {
  const travel = 0.5 - SWEEP_DWELL;
  if (phase < SWEEP_DWELL) return 0;
  if (phase < 0.5) return (phase - SWEEP_DWELL) / travel;
  if (phase < 0.5 + SWEEP_DWELL) return 1;
  return 1 - (phase - 0.5 - SWEEP_DWELL) / travel;
}

/** Sample a plan at `nowMs`. */
function samplePlan(
  plan: ChannelPlan,
  nowMs: number,
  sweepPeriodMs: number,
  switchPeriodMs: number,
): number {
  const t = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : 0;

  switch (plan.kind) {
    case 'constant':
      return plan.value;
    case 'sweep': {
      const phase = (t % sweepPeriodMs) / sweepPeriodMs;
      return plan.min + sweepPosition(phase) * (plan.max - plan.min);
    }
    case 'switch': {
      const phase = (t + plan.phaseMs) % switchPeriodMs;
      return phase < switchPeriodMs / 2 ? plan.on : plan.off;
    }
  }
}

/**
 * Providers for the Preview toggle, keyed by gauge id.
 *
 * A gauge with no channel gets a provider returning `undefined`, which tells
 * the host to fall back to the real channel source (there is nothing to
 * synthesise). Gauges that share a channel share the same plan, so their
 * displayed values never disagree.
 */
export function createPreviewProviders(
  gauges: readonly GaugeFile[],
  options: PreviewOptions = {},
): Map<string, () => number | undefined> {
  const now = options.now ?? (() => performance.now());
  const sweepPeriodMs = Math.max(200, options.sweepPeriodMs ?? DEFAULT_SWEEP_PERIOD_MS);
  const switchPeriodMs = Math.max(200, options.switchPeriodMs ?? DEFAULT_SWITCH_PERIOD_MS);

  // Union-find over channel names plus fallbacks, so "same quantity under a
  // different name" ends up in one plan. Insertion order keeps phases stable.
  const parent = new Map<string, string>();
  const find = (name: string): string => {
    let root = name;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    let cursor = name;
    while (parent.get(cursor) !== undefined && parent.get(cursor) !== root) {
      const next = parent.get(cursor)!;
      parent.set(cursor, root);
      cursor = next;
    }
    return root;
  };
  const union = (a: string, b: string): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  for (const gauge of gauges) {
    const names = channelNames(gauge);
    if (names.length === 0) continue;
    for (const name of names) if (!parent.has(name)) parent.set(name, name);
    for (const name of names.slice(1)) union(names[0], name);
  }

  const groups = new Map<string, GaugeFile[]>();
  for (const gauge of gauges) {
    const key = channelKey(gauge);
    if (!key) continue;
    const root = find(key);
    const members = groups.get(root);
    if (members) members.push(gauge);
    else groups.set(root, [gauge]);
  }

  const plans = new Map<string, ChannelPlan>();
  let index = 0;
  for (const [root, members] of groups) {
    const phaseMs = Math.floor(((index * GOLDEN) % 1) * switchPeriodMs);
    plans.set(root, planChannel(members, phaseMs));
    index += 1;
  }

  const providers = new Map<string, () => number | undefined>();
  for (const gauge of gauges) {
    const key = channelKey(gauge);
    const plan = key ? plans.get(find(key)) : undefined;
    if (!plan) {
      providers.set(gauge.id, () => undefined);
      continue;
    }
    providers.set(gauge.id, () => samplePlan(plan, now(), sweepPeriodMs, switchPeriodMs));
  }
  return providers;
}
