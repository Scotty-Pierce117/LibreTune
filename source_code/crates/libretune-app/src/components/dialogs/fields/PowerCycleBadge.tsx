import { Power } from 'lucide-react';

/**
 * Badge marking a constant listed in the INI's [ConstantsExtensions]
 * `requiresPowerCycle` — changing it only takes effect after the ECU is
 * power-cycled. Rendered next to the field label.
 *
 * Icon-only: the dialog label track is width-constrained, and the former
 * "power cycle" wording pushed long INI labels into extra lines and spilled
 * over the neighbouring control. The explanation is in the tooltip (and the
 * aria-label for screen readers).
 */
export function PowerCycleBadge() {
  return (
    <span
      className="power-cycle-badge"
      title="Requires power cycle: restart the ECU for this change to take effect"
      aria-label="Requires power cycle"
      role="img"
    >
      <Power size={11} />
    </span>
  );
}
