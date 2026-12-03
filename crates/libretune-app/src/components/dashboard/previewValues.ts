/**
 * Synthetic channel values for the dashboard's **Preview** toggle.
 *
 * Designing a dash normally requires a live ECU: without one every gauge sits
 * at its range minimum, which makes layout and styling impossible to judge.
 * Preview feeds each known channel a plausible, slowly-wobbling value so the
 * needles and bars move like a running engine — no connection, no tune edits.
 *
 * The values are deliberately deterministic (no randomness): the same design
 * always previews the same way, so a screenshot or a review comment refers to
 * something reproducible. Unknown channels return `undefined`, which tells the
 * host to fall back to the real channel source.
 */

/** Nominal "cruising" values per channel, in the channel's own units. */
const NOMINAL: Readonly<Record<string, number>> = {
  // Engine
  rpm: 4509,
  map: 68.9,
  coolant: 93,
  clt: 93,
  mat: 41,
  iat: 41,
  tps: 76,
  throttle: 76,
  advance: 8,
  injduty: 72,
  dutycycle: 72,
  // Electrical / pressures
  batteryvoltage: 13.77,
  batteryvolt: 13.77,
  batt: 13.77,
  oilpressure: 30,
  oilpress: 30,
  fuelpressure: 56.9,
  // Driveline
  vss1: 110,
  speed: 110,
  vehiclespeed: 110,
  gear: 4,
  // Fueling
  afr1: 14.2,
  afr: 14.2,
  lambda: 0.97,
  fuelflow: 56.9,
  fuellevel: 0.6,
};

/** How strongly each channel wobbles, as a fraction of its nominal value. */
const WOBBLE = 0.008;

/**
 * Preview value for `channel` at `nowMs`.
 *
 * Two out-of-phase sines per channel keep every gauge moving without looking
 * mechanical. `phase` is derived from the channel name so unrelated gauges do
 * not pulse in lockstep.
 */
export function previewValue(channel: string, nowMs: number): number | undefined {
  const key = channel.trim().toLowerCase();
  const base = NOMINAL[key];
  if (base === undefined) return undefined;

  let phase = 0;
  for (let i = 0; i < key.length; i += 1) phase += key.charCodeAt(i) % 17;

  const slow = Math.sin(nowMs / 1400 + phase) * WOBBLE;
  const fast = Math.sin(nowMs / 370 + phase * 1.3) * (WOBBLE / 3);
  return base * (1 + slow + fast);
}

/** Channels the preview can drive (for tests and designer hints). */
export function previewChannels(): string[] {
  return Object.keys(NOMINAL);
}
