import { describe, expect, it } from 'vitest';
import { splitMenuMnemonic, stripMenuMnemonic } from '../menuMnemonic';

describe('stripMenuMnemonic', () => {
  it('leaves labels without a marker untouched', () => {
    expect(stripMenuMnemonic('Tools')).toBe('Tools');
    expect(stripMenuMnemonic('')).toBe('');
    expect(stripMenuMnemonic('Trigger Configuration')).toBe('Trigger Configuration');
  });

  it('strips a leading access key', () => {
    expect(stripMenuMnemonic('&Setup')).toBe('Setup');
  });

  it('strips a mid-word access key (the sidebar bug)', () => {
    // Real INI titles do this: `menu = "T&ools"` underlines the 'o' in the
    // menu bar, and used to render as "T&ools" in the sidebar.
    expect(stripMenuMnemonic('T&ools')).toBe('Tools');
    expect(stripMenuMnemonic('F&uel')).toBe('Fuel');
  });

  it('strips every marker, leaving no stray ampersands', () => {
    expect(stripMenuMnemonic('&A&B&C')).toBe('ABC');
  });

  it('unescapes && to a literal ampersand', () => {
    expect(stripMenuMnemonic('R&&D')).toBe('R&D');
    expect(stripMenuMnemonic('&&')).toBe('&');
  });

  it('keeps a prose ampersand that is not an access key', () => {
    // '&' before whitespace or at the end is text, not a marker.
    expect(stripMenuMnemonic('Load & Save')).toBe('Load & Save');
    expect(stripMenuMnemonic('Browse & Import SD Card')).toBe('Browse & Import SD Card');
    expect(stripMenuMnemonic('Trailing &')).toBe('Trailing &');
    // A literal ampersand mid-word must be escaped as `&&` (standard Windows
    // menu convention); a bare `R&D` is indistinguishable from a marker.
    expect(stripMenuMnemonic('R&&D ')).toBe('R&D ');
  });

  it('is idempotent', () => {
    const once = stripMenuMnemonic('T&ools');
    expect(stripMenuMnemonic(once)).toBe(once);
  });
});

describe('splitMenuMnemonic', () => {
  it('splits around the marked character', () => {
    expect(splitMenuMnemonic('&File')).toEqual({ before: '', accelerator: 'F', after: 'ile' });
    expect(splitMenuMnemonic('T&ools')).toEqual({ before: 'T', accelerator: 'o', after: 'ols' });
  });

  it('reports no accelerator when there is no marker', () => {
    expect(splitMenuMnemonic('Tools')).toEqual({
      before: 'Tools',
      accelerator: null,
      after: '',
    });
  });

  it('does not leave the character marked twice', () => {
    // The old inline parser joined on the marked character, so a repeated
    // letter produced a doubled glyph.
    expect(splitMenuMnemonic('&Tools')).toEqual({ before: '', accelerator: 'T', after: 'ools' });
  });

  it('keeps a literal ampersand in the unmarked text', () => {
    expect(splitMenuMnemonic('R&&D &Save')).toEqual({
      before: 'R&D ',
      accelerator: 'S',
      after: 'ave',
    });
  });

  it('agrees with stripMenuMnemonic for plain-text rendering', () => {
    for (const label of ['&Setup', 'T&ools', 'R&&D', 'Load & Save', 'Plain']) {
      const parts = splitMenuMnemonic(label);
      expect(parts.before + (parts.accelerator ?? '') + parts.after).toBe(
        stripMenuMnemonic(label)
      );
    }
  });
});
