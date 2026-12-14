import { describe, it, expect, afterEach } from 'vitest';
import { QueryObserver } from '@tanstack/react-query';
import { queryClient } from '../queryClient';
import { trackRequest } from '../utils/change-tracking';

describe('queryClient', () => {
  afterEach(() => queryClient.clear());

  it('forgets the data of other pages after a change, and keeps that of the current page', async () => {
    queryClient.setQueryData(['other'], 'old');
    queryClient.setQueryData(['current'], 'shown');
    const unsubscribe = new QueryObserver(queryClient, { queryKey: ['current'], queryFn: () => 'new' }).subscribe(() => {});

    await trackRequest('/activities/1', Promise.resolve());

    expect(queryClient.getQueryData(['other'])).toBeUndefined();
    expect(queryClient.getQueryData(['current'])).toBe('shown');
    unsubscribe();
  });

  it('keeps data after a request that changes nothing', async () => {
    queryClient.setQueryData(['other'], 'old');
    await trackRequest('/analytics/engagement', Promise.resolve());
    expect(queryClient.getQueryData(['other'])).toBe('old');
  });
});
