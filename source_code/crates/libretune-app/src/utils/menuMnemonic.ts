/**
 * Windows-style access-key ("mnemonic") handling for labels.
 *
 * INI menus spell their access key with `&`, e.g. `"&Setup"` or `"T&ools"`.
 * `MenuBar.tsx` parses that marker and renders the following character
 * underlined. Anything that renders the same label as *plain text* — the
 * sidebar tree, tab titles — must strip the marker instead, otherwise the
 * user sees a literal `T&ools`.
 *
 * These helpers are the single definition of that rule so the two surfaces
 * cannot drift.
 */

/**
 * Remove access-key markers from a label intended to be shown as plain text.
 *
 * - `"T&ools"` → `"Tools"` (the marker the menu bar would underline)
 * - `"&Setup"` → `"Setup"`
 * - `"R&&D"` → `"R&D"` (`&&` is the escape for a literal ampersand)
 * - `"Load & Save"` → `"Load & Save"` — an ampersand before whitespace (or at
 *   the end of the label) is treated as literal text rather than a marker, so
 *   prose labels keep their ampersand instead of collapsing to two spaces
 */
export function stripMenuMnemonic(label: string): string {
  let out = "";
  for (let i = 0; i < label.length; i++) {
    const ch = label[i];
    if (ch !== "&") {
      out += ch;
      continue;
    }

    const next = label[i + 1];
    if (next === "&") {
      // Escaped literal ampersand.
      out += "&";
      i++;
      continue;
    }
    if (next === undefined || /\s/.test(next)) {
      // Not a usable access key — keep the ampersand the author wrote.
      out += "&";
      continue;
    }
    // Access-key marker: drop it, keep the character it marks.
  }
  return out;
}

/**
 * Split a label into the parts the menu bar needs to draw an underlined
 * access key. Mirrors what `MenuBar.tsx` does inline; kept here so tests can
 * cover the same rules as {@link stripMenuMnemonic}.
 *
 * Returns `accelerator: null` when the label has no usable access key, in
 * which case `before` is the plain text and `after` is empty.
 */
export function splitMenuMnemonic(label: string): {
  before: string;
  accelerator: string | null;
  after: string;
} {
  for (let i = 0; i < label.length; i++) {
    if (label[i] !== "&") continue;

    const next = label[i + 1];
    if (next === "&") {
      // Escaped literal ampersand — skip the pair, it is not a marker.
      i++;
      continue;
    }
    if (next === undefined || /\s/.test(next)) continue; // literal, keep going

    // First usable marker underlines `next`.
    return {
      before: stripMenuMnemonic(label.slice(0, i)),
      accelerator: next,
      // Strip markers from the tail too, so `&A&B` doesn't leave a stray '&'
      // behind (the menu bar only ever underlines one character).
      after: stripMenuMnemonic(label.slice(i + 2)),
    };
  }

  return { before: stripMenuMnemonic(label), accelerator: null, after: "" };
}
