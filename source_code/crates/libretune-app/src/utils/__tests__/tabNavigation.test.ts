import { describe, expect, it } from 'vitest';
import { nextTabId, type CycleableTab } from '../tabNavigation';

const strip: CycleableTab[] = [
  { id: 'dashboard' },
  { id: 'veTable1' },
  { id: 'ignitionTable1' },
  { id: 'afrTable1' },
];

describe('nextTabId', () => {
  describe('forward (Ctrl+Tab)', () => {
    it('moves one tab to the right', () => {
      expect(nextTabId(strip, 'dashboard', 1)).toBe('veTable1');
      expect(nextTabId(strip, 'veTable1', 1)).toBe('ignitionTable1');
    });

    it('wraps from the last tab to the first', () => {
      expect(nextTabId(strip, 'afrTable1', 1)).toBe('dashboard');
    });

    it('starts at the first tab when nothing is active', () => {
      expect(nextTabId(strip, null, 1)).toBe('dashboard');
    });

    it('starts at the first tab when the active id is not in the strip', () => {
      expect(nextTabId(strip, 'closedTab', 1)).toBe('dashboard');
    });
  });

  describe('backward (Ctrl+Shift+Tab)', () => {
    it('moves one tab to the left', () => {
      expect(nextTabId(strip, 'afrTable1', -1)).toBe('ignitionTable1');
      expect(nextTabId(strip, 'ignitionTable1', -1)).toBe('veTable1');
    });

    it('wraps from the first tab to the last', () => {
      expect(nextTabId(strip, 'dashboard', -1)).toBe('afrTable1');
    });

    it('starts at the last tab when nothing is active', () => {
      expect(nextTabId(strip, null, -1)).toBe('afrTable1');
    });
  });

  describe('edges', () => {
    it('returns null with no tabs', () => {
      expect(nextTabId([], null, 1)).toBeNull();
      expect(nextTabId([], null, -1)).toBeNull();
    });

    it('returns null with a single tab (nothing to switch to)', () => {
      expect(nextTabId([{ id: 'dashboard' }], 'dashboard', 1)).toBeNull();
      expect(nextTabId([{ id: 'dashboard' }], 'dashboard', -1)).toBeNull();
    });

    it('cycles every tab exactly once before repeating', () => {
      const seen: string[] = [];
      let current = strip[0].id;
      for (let i = 0; i < strip.length; i++) {
        seen.push(current);
        current = nextTabId(strip, current, 1)!;
      }
      expect(seen).toEqual(strip.map((t) => t.id));
      expect(current).toBe(strip[0].id);
    });
  });
});
