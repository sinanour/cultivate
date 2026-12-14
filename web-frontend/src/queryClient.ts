import { QueryClient } from '@tanstack/react-query';
import { onDataChanged } from './utils/change-tracking';

// Export queryClient so it can be accessed by services (e.g., for clearing cache on logout)
export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 5 * 60 * 1000, // 5 minutes
            retry: 1,
        },
    },
});

// A change can affect what other pages show (a renamed activity appears on its participants' pages), so after each
// one, forget the data of pages that are not open and let them load it afresh. The open page updates its own data.
onDataChanged(() =>
    queryClient.removeQueries({ type: 'inactive', predicate: (query) => query.state.fetchStatus === 'idle' })
);
