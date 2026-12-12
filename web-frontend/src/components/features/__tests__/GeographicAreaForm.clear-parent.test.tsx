import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { GeographicAreaForm } from '../GeographicAreaForm';
import { GeographicAreaService } from '../../../services/api/geographic-area.service';
import type { GeographicArea } from '../../../types';

vi.mock('../../../services/api/geographic-area.service');
vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: 'ADMINISTRATOR' } }),
}));
vi.mock('../../../hooks/useGeographicAreaOptions', () => ({
  useGeographicAreaOptions: () => ({
    options: [{ id: 'parent-1', name: 'Vancouver Cluster', areaType: 'CLUSTER', hierarchyPath: '' }],
    isLoading: false,
    handleLoadItems: vi.fn(),
    refetch: vi.fn(),
  }),
}));

const area = {
  id: 'area-1',
  name: 'Downtown',
  areaType: 'NEIGHBOURHOOD',
  parentGeographicAreaId: 'parent-1',
  version: 3,
} as GeographicArea;

function renderForm(geographicArea: GeographicArea) {
  const router = createMemoryRouter([
    { path: '/', element: <GeographicAreaForm geographicArea={geographicArea} onSuccess={vi.fn()} onCancel={vi.fn()} /> },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}

describe('GeographicAreaForm clear parent button', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(GeographicAreaService.updateGeographicArea).mockResolvedValue(area);
  });

  it('clears the parent and submits null to make the area top-level', async () => {
    const user = userEvent.setup();
    renderForm(area);
    expect(screen.getByText('Vancouver Cluster')).toBeInTheDocument();

    const clearButton = screen.getByRole('button', { name: 'Clear parent geographic area' });
    await user.click(clearButton);

    expect(screen.queryByText('Vancouver Cluster')).not.toBeInTheDocument();
    expect(clearButton).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Update' }));
    await waitFor(() =>
      expect(GeographicAreaService.updateGeographicArea).toHaveBeenCalledWith(
        'area-1',
        expect.objectContaining({ parentGeographicAreaId: null, version: 3 })
      )
    );
  });

  it('is disabled when the area has no parent', () => {
    renderForm({ ...area, parentGeographicAreaId: undefined });
    expect(screen.getByRole('button', { name: 'Clear parent geographic area' })).toBeDisabled();
  });
});
