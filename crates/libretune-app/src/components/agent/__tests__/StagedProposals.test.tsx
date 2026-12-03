import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { StagedProposals } from '../StagedProposals';
import type { StagedProposal } from '../../../types/agent';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args?: unknown) => invoke(cmd, args),
}));

// The component subscribes to `gauge:proposals_staged` to refresh live; the
// real event plugin needs a Tauri window, so stub the listener out.
vi.mock('@tauri-apps/api/event', () => ({
  listen: async () => () => {},
}));

function staged(overrides: Partial<StagedProposal['proposal']> = {}): StagedProposal {
  return {
    id: 7,
    created_at_ms: 1_700_000_000_000,
    source: 'mcp',
    proposal: {
      kind: 'painter_code',
      title: 'Painter code for RPM dial',
      gauge: null,
      dashboard: null,
      gauge_id: '01J8DASHRPM000000000000000',
      painter_source: 'function drawDynamic(ctx) {}',
      painter_api: 'ltgauge-draw/1',
      validation: { status: 'ok', warnings: [] },
      reason: 'Custom sweep',
      ...overrides,
    },
  };
}

beforeEach(() => {
  invoke.mockReset();
});

describe('StagedProposals', () => {
  it('renders nothing when the backend has no staged proposals', async () => {
    invoke.mockResolvedValue([]);
    const { container } = render(<StagedProposals />);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('agent_list_staged_proposals', undefined),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('lists an external proposal with its title, source badge and buttons', async () => {
    invoke.mockResolvedValue([staged()]);
    render(<StagedProposals />);

    expect(await screen.findByText('External agent proposals (1)')).toBeInTheDocument();
    expect(screen.getByText('Painter code for RPM dial')).toBeInTheDocument();
    expect(screen.getByText('mcp')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument();
  });

  it('applies through the backend command and reports the written path', async () => {
    let list: StagedProposal[] = [staged()];
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'agent_list_staged_proposals') return list;
      if (cmd === 'agent_apply_staged_proposal') {
        list = [];
        return { applied: true, path: 'C:/dashboards/gauges/rpm.ltgauge', error: null };
      }
      return undefined;
    });
    const onApplied = vi.fn();
    render(<StagedProposals onApplied={onApplied} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('agent_apply_staged_proposal', { id: 7 }),
    );
    await waitFor(() =>
      expect(onApplied).toHaveBeenCalledWith(
        'Applied proposal 7 — written to C:/dashboards/gauges/rpm.ltgauge',
      ),
    );
    // The refreshed list is empty, so the section disappears.
    await waitFor(() =>
      expect(screen.queryByText('External agent proposals (1)')).not.toBeInTheDocument(),
    );
  });

  it('keeps a failed apply visible and shows the error', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'agent_list_staged_proposals') return [staged()];
      if (cmd === 'agent_apply_staged_proposal') {
        return { applied: false, path: '', error: 'gauge id already exists' };
      }
      return undefined;
    });
    render(<StagedProposals />);

    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));

    expect(await screen.findByText('gauge id already exists')).toBeInTheDocument();
    expect(screen.getByText('Painter code for RPM dial')).toBeInTheDocument();
  });

  it('disables Apply and lists the errors for a proposal the backend refused', async () => {
    invoke.mockResolvedValue([
      staged({ validation: { status: 'failed', errors: ['unknown renderer'] } }),
    ]);
    render(<StagedProposals />);

    expect(await screen.findByText('• unknown renderer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('discards without applying', async () => {
    let list: StagedProposal[] = [staged()];
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'agent_list_staged_proposals') return list;
      if (cmd === 'agent_discard_staged_proposal') {
        list = [];
        return true;
      }
      return undefined;
    });
    render(<StagedProposals />);

    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('agent_discard_staged_proposal', { id: 7 }),
    );
    await waitFor(() => expect(invoke).not.toHaveBeenCalledWith(
      'agent_apply_staged_proposal',
      expect.anything(),
    ));
    expect(screen.queryByText('Painter code for RPM dial')).not.toBeInTheDocument();
  });
});
