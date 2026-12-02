/**
 * Tabs are popped out by dragging them out of the strip now, VS Code style;
 * the per-tab button is gone. These tests pin both halves: no button, and the
 * drag gesture only fires when the tab was not reordered.
 */
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, expect, it, vi, beforeAll, afterEach } from 'vitest';

vi.mock('../../../services/tabStripRegistry', () => ({
  publishTabStrip: vi.fn(),
  stripUnderCursor: vi.fn().mockResolvedValue(null),
  setStripHover: vi.fn().mockResolvedValue(undefined),
  pruneTabStrips: vi.fn(),
}));

vi.mock('../../../services/tabDragDebug', () => ({
  beginDragSession: vi.fn(),
  dragSession: vi.fn().mockReturnValue(null),
  tabDragLog: vi.fn(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    label: 'main',
    onMoved: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
  }),
  getAllWindows: vi.fn().mockResolvedValue([]),
  cursorPosition: vi.fn().mockResolvedValue({ x: 10, y: 10 }),
}));

import { TabBar, type Tab } from '../TabBar';

beforeAll(() => {
  // jsdom does not implement scrollIntoView; the tab bar calls it to keep the
  // active tab visible.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  // The drag ghost is a clone of the tab appended to the body and removed on
  // the next macrotask; tests do not always wait for it.
  document.querySelectorAll('body > .tab').forEach((el) => el.remove());
});

const TABS: Tab[] = [
  { id: 'fuel', title: 'Fuel VE Table 1', icon: 'table' },
  { id: 'ign', title: 'Ignition Table', icon: 'table' },
];

function dragData() {
  return {
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn(),
    getData: vi.fn(),
    setDragImage: vi.fn(),
  };
}

function renderBar() {
  const props = {
    tabs: TABS,
    activeTabId: 'fuel',
    onTabSelect: vi.fn(),
    onTabClose: vi.fn(),
    onTabPin: vi.fn(),
    onTabPopout: vi.fn(),
    onTabReorder: vi.fn(),
  };
  render(<TabBar {...props} />);
  return props;
}

function tabEl(title: string): HTMLElement {
  return screen.getAllByText(title)[0].closest('.tab') as HTMLElement;
}

/** RTL's synthetic DragEvent drops clientX/Y in jsdom; a MouseEvent keeps them. */
function dragEndAt(el: HTMLElement, clientX: number, clientY: number) {
  fireEvent(el, new MouseEvent('dragend', { bubbles: true, clientX, clientY }));
}

describe('TabBar pop-out gesture', () => {
  it('has no per-tab pop-out button any more', () => {
    renderBar();
    expect(screen.queryByTitle('Pop out to new window')).toBeNull();
    expect(screen.queryByLabelText(/pop out/i)).toBeNull();
  });

  it('pops the tab out when it is released outside the strip', () => {
    const props = renderBar();
    const tab = tabEl('Fuel VE Table 1');

    fireEvent.dragStart(tab, { dataTransfer: dragData() });
    expect(tab.className).toContain('tab-dragging');
    dragEndAt(tab, 800, 600);

    expect(props.onTabPopout).toHaveBeenCalledWith('fuel');
  });

  it('treats a release at 0,0 (dropped outside the window) as a pop-out', () => {
    const props = renderBar();
    const tab = tabEl('Fuel VE Table 1');

    fireEvent.dragStart(tab, { dataTransfer: dragData() });
    dragEndAt(tab, 0, 0);

    expect(props.onTabPopout).toHaveBeenCalledWith('fuel');
  });

  it('cancels the default drop action while dragging a tab', () => {
    // The drag payload is `text/plain`; the browser's default drop action for
    // it is navigation, which reloaded the whole webview and killed the
    // handoff. The document-level listener must prevent it.
    renderBar();
    const tab = tabEl('Fuel VE Table 1');

    fireEvent.dragStart(tab, { dataTransfer: dragData() });

    const drop = new MouseEvent('drop', { bubbles: true, cancelable: true });
    fireEvent(document, drop);

    expect(drop.defaultPrevented).toBe(true);
  });

  it('reorders instead of popping out when dropped on another tab', () => {
    const props = renderBar();
    const source = tabEl('Fuel VE Table 1');
    const target = tabEl('Ignition Table');

    fireEvent.dragStart(source, { dataTransfer: dragData() });
    fireEvent.dragOver(target, { dataTransfer: dragData() });
    fireEvent.drop(target, { dataTransfer: dragData() });
    dragEndAt(source, 0, 0);

    expect(props.onTabReorder).toHaveBeenCalledTimes(1);
    expect(props.onTabPopout).not.toHaveBeenCalled();
  });
});
