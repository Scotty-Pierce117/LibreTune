import { describe, expect, it } from 'vitest';
import { buildSidebarItems } from '../buildSidebarItems';
import type { BackendMenuItem } from '../../types/app';

describe('buildSidebarItems', () => {
  it('strips the INI access-key marker from every label', () => {
    const items: BackendMenuItem[] = [
      { type: 'SubMenu', label: 'T&ools', items: [
        { type: 'Dialog', label: '&Setup', target: 'setupDialog' },
        { type: 'Table', label: 'F&uel', target: 'fuelTable1' },
      ] },
      { type: 'Dialog', label: '&Limits', target: 'limitsDialog' },
    ];

    const nodes = buildSidebarItems(items, 'menu');

    expect(nodes[0].label).toBe('Tools');
    expect(nodes[0].children?.map((c) => c.label)).toEqual(['Setup', 'Fuel']);
    expect(nodes[1].label).toBe('Limits');
  });

  it('keeps prose ampersands that are not access keys', () => {
    const nodes = buildSidebarItems(
      [{ type: 'Dialog', label: 'Browse & Import SD Card', target: 'sdDialog' }],
      'menu'
    );
    expect(nodes[0].label).toBe('Browse & Import SD Card');
  });

  it('leaves no mnemonic marker behind', () => {
    const items: BackendMenuItem[] = [
      { type: 'SubMenu', label: '&A&B', items: [{ type: 'Dialog', label: 'C&', target: 'x' }] },
    ];
    const nodes = buildSidebarItems(items, 'menu');

    // Both markers are gone.
    expect(nodes[0].label).toBe('AB');
    // A trailing '&' marks nothing, so it survives as literal text rather than
    // being silently deleted.
    expect(nodes[0].children?.[0].label).toBe('C&');
  });

  it('preserves ids, node types and nesting while cleaning labels', () => {    const items: BackendMenuItem[] = [
      {
        type: 'SubMenu',
        label: '&Fuel',
        items: [{ type: 'Table', label: '&VE Table', target: 'veTable1', visible: false }],
      },
      { type: 'Separator', label: '' },
      { type: 'Help', label: '&Help Topic', target: 'help1' },
    ];

    const nodes = buildSidebarItems(items, 'fuelMenu');

    // Separators are dropped.
    expect(nodes).toHaveLength(2);

    expect(nodes[0]).toMatchObject({ id: 'fuelMenu-submenu-0', type: 'folder', label: 'Fuel' });
    expect(nodes[0].children?.[0]).toMatchObject({
      id: 'veTable1',
      type: 'table',
      label: 'VE Table',
      disabled: true,
    });

    // The trailing Separator still consumes an index, so the Help leaf keeps
    // its positional id — label cleaning must not renumber anything.
    expect(nodes[1]).toMatchObject({ id: 'help1', type: 'help', label: 'Help Topic' });
  });

  it('greys a table whose enable condition is unmet, not only invisible items', () => {
    const nodes = buildSidebarItems(
      [
        {
          type: 'Table',
          label: 'Boost Control Duty Table',
          target: 'boostctlDutys',
          enabled: false,
          enabled_condition: 'boost_ctl_settings_on',
          visible: true,
        },
        {
          type: 'Dialog',
          label: 'Always available',
          target: 'always',
          enabled: true,
          visible: true,
        },
      ],
      'fuelMenu',
    );

    expect(nodes[0]).toMatchObject({
      disabled: true,
      disabledReason: 'Requires: boost_ctl_settings_on',
    });
    expect(nodes[1].disabled).toBe(false);
  });

  it('uses the visibility expression as the reason when the item is hidden', () => {
    const nodes = buildSidebarItems(
      [
        {
          type: 'Table',
          label: 'Second VE Table',
          target: 'veTable2',
          visible: false,
          visibility_condition: 'algorithm2 != 0',
          enabled: true,
        },
      ],
      'fuelMenu',
    );

    expect(nodes[0]).toMatchObject({
      disabled: true,
      disabledReason: 'Requires: algorithm2 != 0',
    });
  });
});
