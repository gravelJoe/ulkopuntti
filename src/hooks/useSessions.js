import { useQuery } from '@tanstack/react-query';
import { sessionsQuery } from '../data/repository.js';
import { useAuth } from './useAuth.js';

/**
 * This account's finished sessions (newest first), from the shared query
 * cache: refetched when a screen opens, this phone's copy meanwhile and offline.
 * { sessions (null = nothing yet), loading, offline, error, refetch }
 */
export function useSessions({ enabled = true } = {}) {
  const { user } = useAuth(); // re-render (new query key) when the account changes
  const q = useQuery({ ...sessionsQuery(), enabled: enabled && Boolean(user) });
  const offline = q.error?.status === 0;
  return {
    sessions: q.data ?? null,
    loading: q.data === undefined && q.isFetching,
    offline,
    error: q.error && !offline ? q.error.message : '',
    refetch: q.refetch,
  };
}

/** Footer for a list that isn't fresh from the server, else null. */
export function historyFooter(offline, error) {
  if (offline) return 'Offline: showing the history saved on this phone.';
  if (error) return `Couldn't load from the server (${error}). Showing the history saved on this phone.`;
  return null;
}
