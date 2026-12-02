// The one TanStack Query client. Server data (the program and finished
// sessions) lives in its cache, keyed by account scope:
//   ['program', scope]   ['sessions', scope]
// Module code (store.js, repository.js) uses it directly; React screens use
// it through QueryClientProvider (main.jsx).

import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // apiFetch already turns a lost connection into status 0. Retrying would
      // only delay the offline fallback at a gym with a weak signal.
      retry: false,
      // The app does its own offline handling (cached copies on the device).
      networkMode: 'always',
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      // Module-level getters read the cache, so it must never be dropped.
      gcTime: Infinity,
    },
    mutations: { networkMode: 'always', retry: false },
  },
});

export const programKey = (scope) => ['program', scope];
export const sessionsKey = (scope) => ['sessions', scope];
