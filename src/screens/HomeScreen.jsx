import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { activeWorkoutsAt, getWorkout, slotSummary, trainingMode, workoutBadge, workoutForDay } from '../program/store.js';
import { detectPlaceOnLaunch, usePlace } from '../program/place.js';
import {
  clearDraft,
  getSessionHistory,
  isGuest,
  lastSessionDatesFrom,
  loadDraft,
  markFinishedToday,
  wasFinishedToday,
} from '../data/repository.js';
import { useAuth } from '../hooks/useAuth.js';
import { useSessions } from '../hooks/useSessions.js';
import { hasProgress, progress } from '../workout/session.js';
import { formatRelativeDate, formatTime, isToday } from '../utils/format.js';
import { useConfirm } from '../components/ConfirmDialog.jsx';
import { InsetGroup, LargeTitle, ListRow } from '../components/ui.jsx';

// Auto-open today's workout only once per app launch — coming back to Home
// later (e.g. with the back button) never bounces you into it again. Also
// cancelled as soon as the user taps something themselves.
let autoOpenChecked = false;


/**
 * Has today's workout already been done? Checks this phone first, then the
 * saved history (covers another device, or a workout finished before this
 * phone kept track). If the server is slow (free plan waking up), give up
 * after 1.5 s and go by what the phone knows.
 */
async function doneToday(workoutId) {
  if (wasFinishedToday(workoutId)) return true;
  if (isGuest()) return false;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 1500));
  const history = getSessionHistory().then(({ sessions, offline, error }) =>
    offline || error ? null : lastSessionDatesFrom(sessions),
  );
  const dates = await Promise.race([history, timeout]);
  if (dates && isToday(dates[workoutId])) {
    markFinishedToday(workoutId);
    return true;
  }
  return false;
}

export default function HomeScreen() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { user } = useAuth();
  const { sessions } = useSessions();
  const lastDates = lastSessionDatesFrom(sessions);
  const [draft, setDraft] = useState(null);
  const placeState = usePlace();
  // Outdoor-only / indoor-only users: no waiting for detection.
  const mode = trainingMode();
  const place = mode === 'both' ? placeState.place : mode;

  /** Any tap by the user cancels the pending auto-open. */
  function go(path, options) {
    autoOpenChecked = true;
    navigate(path, options);
  }

  // "Monday saved" banner after a workout finishes automatically.
  const location = useLocation();
  const [savedWorkout, setSavedWorkout] = useState(location.state?.savedWorkout ?? null);
  useEffect(() => {
    if (!location.state?.savedWorkout) return;
    navigate('.', { replace: true, state: null }); // don't show it again on reload
    const id = setTimeout(() => setSavedWorkout(null), 5000);
    return () => clearTimeout(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload when the account changes (log in / log out switch data).
  useEffect(() => {
    let alive = true;
    (async () => {
      const d = await loadDraft();
      if (!alive) return;
      // Only offer to resume if something was actually done (a set or a result).
      const active = d && getWorkout(d.workoutId) && hasProgress(d) ? d : null;
      setDraft(active);

      // Open today's workout for where we are (indoor/outdoor). Not if it's
      // already done today, or if a different workout is in progress.
      const detecting = detectPlaceOnLaunch(); // always runs once per launch; instant unless "Both"
      if (!autoOpenChecked) {
        const here = await detecting;
        if (!alive || autoOpenChecked) return; // a newer run took over, or the user tapped something
        const today = workoutForDay(undefined, here); // today (simulated in dev)
        const open = today && (!active || active.workoutId === today.id) && !(await doneToday(today.id));
        if (!alive || autoOpenChecked) return;
        autoOpenChecked = true;
        if (open) navigate(`/workout/${today.id}`);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user]);

  const draftProgress = draft ? progress(draft) : null;
  const draftWorkout = draft ? getWorkout(draft.workoutId) : null;
  // Indoor workouts aren't saved automatically: every set done but not saved yet.
  const unsaved = draft?.place === 'indoor' && draftProgress.total > 0 && draftProgress.done === draftProgress.total;

  async function startWorkout(id) {
    autoOpenChecked = true; // before any dialog: the auto-open must not navigate behind it
    if (draft && draft.workoutId !== id) {
      const ok = await confirm({
        title: `Discard ${draftWorkout.name}?`,
        message: `You have ${draftProgress.done} sets done in a workout that isn't finished. Starting a new one discards it.`,
        confirmLabel: 'Discard',
        destructive: true,
      });
      if (!ok) return;
      await clearDraft();
    }
    go(`/workout/${id}`);
  }

  async function discardDraft() {
    autoOpenChecked = true; // before the dialog: the auto-open must not open this workout behind it
    const ok = await confirm({
      title: `Discard ${draftWorkout.name}?`,
      message: "The workout in progress won't be saved.",
      confirmLabel: 'Discard',
      destructive: true,
    });
    if (!ok) return;
    await clearDraft();
    setDraft(null);
  }

  const workoutsHere = activeWorkoutsAt(place);

  return (
    <main className="screen">
      <LargeTitle title="Puntti" />

      {savedWorkout && (
        <div className="saved-banner" role="status">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
          {savedWorkout} done and saved
        </div>
      )}

      {draft && (
        <InsetGroup header={unsaved ? 'Not saved yet' : 'In progress'}>
          <ListRow
            className="workout-row"
            onClick={() => go(`/workout/${draft.workoutId}`)}
            leading={<span className="workout-badge">{workoutBadge(draft.workoutId)}</span>}
            chevron
          >
            <div className="row-title">{unsaved ? 'Unsaved workout: Save now' : `Resume ${draftWorkout.name}`}</div>
            <div className="row-subtitle">
              {unsaved
                ? `${draftWorkout.name} · all ${draftProgress.total} sets done`
                : `${draftProgress.done} of ${draftProgress.total} sets done`}
            </div>
            <div className="row-meta">Started {formatTime(draft.startedAt)}</div>
          </ListRow>
          <ListRow onClick={discardDraft}>
            <div className="row-action">Discard workout</div>
          </ListRow>
        </InsetGroup>
      )}

      <InsetGroup header={draft ? 'Start new' : 'Start workout'}>
        {workoutsHere.length === 0 && (
          <div className="list-row empty-state">No {place} workouts yet.</div>
        )}
        {workoutsHere.length === 0 && user && (
          <ListRow onClick={() => go('/settings/workouts/new', { state: { place } })} chevron>
            <div className="row-action">Create {place === 'indoor' ? 'an indoor' : 'an outdoor'} workout</div>
          </ListRow>
        )}
        {workoutsHere.map((w) => (
          <ListRow
            key={w.id}
            className="workout-row"
            onClick={() => startWorkout(w.id)}
            leading={<span className={`workout-badge${draft ? ' is-muted' : ''}`}>{workoutBadge(w.id)}</span>}
            chevron
          >
            <div className="row-title">{w.name}</div>
            <div className="row-subtitle">{slotSummary(w)}</div>
            {user && (
              <div className="row-meta">
                {lastDates[w.id] ? `Last: ${formatRelativeDate(lastDates[w.id])}` : 'Not done yet'}
              </div>
            )}
          </ListRow>
        ))}
      </InsetGroup>

      <InsetGroup>
        {user && place === 'indoor' && (
          <ListRow onClick={() => go('/history?view=exercise')} chevron>
            <div className="row-title">Progress</div>
            <div className="row-meta">Weekly history per exercise</div>
          </ListRow>
        )}
        <ListRow onClick={() => go('/history')} chevron>
          <div className="row-title">History</div>
        </ListRow>
        <ListRow onClick={() => go('/settings')} chevron>
          <div className="row-title">Settings</div>
          {!user && <div className="row-meta">Guest mode · log in here</div>}
        </ListRow>
      </InsetGroup>
    </main>
  );
}
