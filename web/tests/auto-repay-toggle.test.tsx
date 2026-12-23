import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { vi } from 'vitest';
import { AutoRepayToggle } from '@/components/organisms/auto-repay-toggle';
import { api } from '@/lib/api-client';
import type { AutoRepayStatus } from '@/lib/types';

vi.mock('@/lib/api-client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

const planned = { at: '2025-04-10T07:00:00.000Z', amount: 23_000 };
const off: AutoRepayStatus = { enabled: false, nextAttempt: null, preview: planned, attemptInProgress: false };
const on: AutoRepayStatus = { enabled: true, nextAttempt: planned, preview: null, attemptInProgress: false };

const show = (status: AutoRepayStatus) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AutoRepayToggle loanId={7} status={status} />
    </QueryClientProvider>,
  );

describe('AutoRepayToggle', () => {
  beforeEach(() => {
    vi.mocked(api.put).mockReset(); // braces matter: a returned function would run as clean-up
  });

  it('shows the date, Lagos time and amount of the next attempt before turning on', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { enabled: true, nextAttempt: planned } });
    show(off);
    fireEvent.click(screen.getByRole('switch', { name: 'Auto-repay' }));

    expect(api.put).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog', { name: 'Turn on Auto-repay?' });
    expect(dialog).toHaveTextContent(/23,000\.00/);
    expect(dialog).toHaveTextContent(/10 Apr.*08:00/);

    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(api.put).toHaveBeenCalledWith('/loans/7/auto-repay', { enabled: true });
  });

  it('changes nothing when cancelled', () => {
    show(off);
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('turns off after confirmation', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { enabled: false, nextAttempt: null } });
    show(on);
    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.getByText(/Next: .*23,000\.00 on 10 Apr/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/loans/7/auto-repay', { enabled: false }));
  });

  it('keeps the confirmation open when saving fails', async () => {
    const shown = vi.spyOn(toast, 'error');
    vi.mocked(api.put).mockImplementation(async () => {
      throw new Error('offline');
    });
    show(off);
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(shown).toHaveBeenCalledWith('offline'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on' })).toBeEnabled());
    expect(screen.getByRole('switch')).not.toBeChecked();
  });

  it('explains that a running attempt will finish', () => {
    show({ ...on, attemptInProgress: true });
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('already started will finish');
  });
});
