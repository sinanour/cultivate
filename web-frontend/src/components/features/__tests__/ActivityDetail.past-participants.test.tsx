import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ActivityDetail } from '../ActivityDetail';
import styles from '../ActivityDetail.module.scss';

vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { role: 'ADMINISTRATOR' } }),
}));

vi.mock('../../../hooks/useNotification', () => ({
  useNotification: () => ({ showNotification: vi.fn() }),
}));

vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({ canEdit: () => true }),
}));

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual('react-router-dom')),
  useParams: () => ({ id: 'act' }),
}));

vi.mock('../../../services/api/activity.service', () => {
  const assignment = (id: string, name: string, effectiveTo: string | null, ageCohort = 'Adult') => ({
    id: `assignment-${id}`,
    activityId: 'act',
    participantId: id,
    roleId: 'r1',
    role: { id: 'r1', name: `${name} role` },
    participant: { id, name, email: `${id}@example.com`, ageCohort },
    effectiveTo,
  });
  return {
    ActivityService: {
      getActivity: vi.fn().mockResolvedValue({
        id: 'act',
        name: 'Test Activity',
        startDate: '2024-01-01T00:00:00.000Z',
        endDate: null,
        status: 'ACTIVE',
        version: 1,
        updatedAt: '2024-01-01T00:00:00.000Z',
      }),
      getActivityParticipants: vi.fn().mockResolvedValue([
        assignment('past', 'Past Person', '2024-02-01T00:00:00.000Z'),
        assignment('deceased', 'Deceased Person', null, 'Deceased'),
        assignment('current', 'Current Person', null),
      ]),
      getActivityVenues: vi.fn().mockResolvedValue([]),
    },
  };
});

describe('ActivityDetail past participants', () => {
  it('greys out and strikes through past participants only, keeping their links', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <ActivityDetail />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const pastLink = (await screen.findByText('Past Person')).closest('a')!;
    expect(pastLink).toHaveAttribute('href', '/participants/past');
    expect(pastLink).toHaveClass(styles.pastLink);
    expect(pastLink.querySelector(`.${styles.pastName}`)).toHaveTextContent('Past Person');
    const pastEmail = screen.getByText('past@example.com').closest('a')!;
    expect(pastEmail).toHaveAttribute('href', 'mailto:past@example.com');
    expect(pastEmail).toHaveClass(styles.pastLink);
    expect(screen.getByText('Past Person role')).toHaveClass(styles.pastText);

    const deceasedLink = screen.getByText('Deceased Person').closest('a')!;
    expect(deceasedLink).toHaveAttribute('href', '/participants/deceased');
    expect(deceasedLink).toHaveClass(styles.pastLink);
    expect(deceasedLink.querySelector(`.${styles.pastName}`)).toHaveTextContent('Deceased Person');

    const currentLink = screen.getByText('Current Person').closest('a')!;
    expect(currentLink).toHaveAttribute('href', '/participants/current');
    expect(currentLink).not.toHaveClass(styles.pastLink);
    expect(currentLink.querySelector(`.${styles.pastName}`)).toBeNull();
    expect(screen.getByText('Current Person role')).not.toHaveClass(styles.pastText);
  });
});
