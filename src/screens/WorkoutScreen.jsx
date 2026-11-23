import { useEffect, useReducer, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { exerciseName, exerciseRestSeconds, getGym, getWorkout, indoorGyms } from '../program/store.js';
import { detectPlaceOnLaunch, getPlaceState, markAtGym } from '../program/place.js';
import { getRestSeconds } from '../data/preferences.js';
import { clearDraft, isGuest, loadDraft, markFinishedToday, saveDraft, saveSession } from '../data/repository.js';
import {
  createSession,
  hasProgress,
  isProgressive,
  missingOutcomes,
  nextSet,
  progress,
  sessionReducer,
  toSavedSession,
} from '../workout/session.js';
import { useRestTimer } from '../hooks/useRestTimer.js';
import { useWakeLock } from '../hooks/useWakeLock.js';
import { InsetGroup, LargeTitle, ListRow, NavBar, SwitchRow } from '../components/ui.jsx';
import { useConfirm } from '../components/ConfirmDialog.jsx';
import ExerciseCard from '../components/ExerciseCard.jsx';
import RecentHistory from '../components/RecentHistory.jsx';
import RestTimerOverlay from '../components/RestTimerOverlay.jsx';

export default function WorkoutScreen() {
  const { workoutId } = useParams();
  const workout = getWorkout(workoutId);
  const navigate = useNavigate();
  const [session, dispatch] = useReducer(sessionReducer, null);
  const [saving, setSaving] = useState(false);
  const [pickingGym, setPickingGym] = useState(false); // indoor: which gym are you at?
  const rest = useRestTimer();
  const confirm = useConfirm();
  const cardRefs = useRef([]);
  const finishRef = useRef(null);
  useWakeLock(true);

  // Resume the in-progress draft for this workout, or start fresh.
  // Keyed on the id (not the object): a program refresh from the server
  // must not restart a workout that's in progress.
  useEffect(() => {
    const workout = getWorkout(workoutId);
    if (!workout) return;
    let alive = true;
    (async () => {
      const draft = await loadDraft();
      if (draft?.workoutId === workout.id) {
        if (alive) dispatch({ type: 'load', session: draft });
        return;
      }
      // Indoors, weights/bars/plates depend on the gym: find out which one.
      let gymId = null;
      if (workout.place === 'indoor') {
        await detectPlaceOnLaunch();
        const gyms = indoorGyms();
        gymId = getPlaceState().gymId ?? (gyms.length === 1 ? gyms[0].id : null);
        if (!gymId && gyms.length > 1) {
          if (alive) setPickingGym(true);
          return;
        }
      }
      const s = await createSession(workout, gymId);
      if (alive) dispatch({ type: 'load', session: s });
    })();
    return () => {
      alive = false;
    };
  }, [workoutId]);

  // Keep the draft up to date so a reload / screen lock doesn't lose anything.
  useEffect(() => {
    if (session && !saving) saveDraft(session);
  }, [session, saving]);

  if (!workout) return <Navigate to="/" replace />;

  const { done, total } = session ? progress(session) : { done: 0, total: 0 };
  const next = session ? nextSet(session) : null;
  const indoor = workout.place === 'indoor';
  const gym = indoor ? getGym(session?.gymId) : null;
  // Indoor + logged in: result buttons, and the workout is saved only with "Save workout".
  const progressive = session ? isProgressive(session) : false;
  const started = session ? hasProgress(session) : false;
  const canChangeGym = !started && indoorGyms().length > 1;

  /** Picking the gym (before anything is done) restarts with that gym's weights, bars and plan. */
  async function chooseGym(g) {
    markAtGym(g.id, g.name, 'chosen');
    setPickingGym(false);
    if (session && hasProgress(session)) return;
    dispatch({ type: 'load', session: await createSession(workout, g.id) });
  }

  function handleToggleSet(slotIndex, index) {
    const action = { type: 'toggleSet', slot: slotIndex, index };
    const slot = session.slots[slotIndex];
    const wasDone = slot.sets[slot.selected][index];
    dispatch(action);

    // A tick starts a rest only if that exercise has sets left. Completing an
    // exercise or the workout starts none, and stops any running rest or tune.
    // Undoing a set never starts or stops the timer.
    if (wasDone) return;
    const after = sessionReducer(session, action);
    const upcoming = nextSet(after);
    const doneSets = after.slots[slotIndex].sets[slot.selected];

    if (!upcoming) {
      rest.skip();
      // Indoor (logged in): stay here so the last exercise's result can be set,
      // then save with the button. Otherwise: save and go home automatically.
      if (progressive) {
        setTimeout(() => finishRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 250);
      } else {
        handleFinish(after, { auto: true });
      }
      return;
    }

    // Exercise complete → no rest; scroll to the next unfinished one.
    const nextIndex = doneSets.indexOf(false);
    if (nextIndex === -1) {
      rest.skip();
      setTimeout(() => cardRefs.current[upcoming.slot]?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250);
      return;
    }

    // Sets left → rest, with this exercise's own length if it has one. "Next:" is this exercise.
    rest.start(exerciseRestSeconds(slot.selected) ?? getRestSeconds(), {
      justDone: `${exerciseName(slot.selected)} · Set ${doneSets.filter(Boolean).length} of ${doneSets.length} done`,
      next: {
        name: exerciseName(slot.selected),
        set: nextIndex + 1,
        weight: after.slots[slotIndex].weight[slot.selected],
      },
    });
  }

  /** Dev only: tick every remaining set, then end the workout like the last real tick does (no rest timer). */
  function tickAllSets() {
    let after = session;
    session.slots.forEach((slot, s) =>
      slot.sets[slot.selected].forEach((done, i) => {
        if (!done) after = sessionReducer(after, { type: 'toggleSet', slot: s, index: i });
      }),
    );
    dispatch({ type: 'load', session: after });
    rest.skip();
    if (progressive) {
      setTimeout(() => finishRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 250);
    } else {
      handleFinish(after, { auto: true });
    }
  }

  // Leaving keeps the workout in progress (resumable from Home) — unless nothing was done yet.
  async function handleBack() {
    if (!started) await clearDraft();
    navigate('/');
  }

  // auto: called when the last set is ticked — no "finish early?" question,
  // and it returns to Home instead of the summary.
  async function handleFinish(state = session, { auto = false } = {}) {
    const missing = missingOutcomes(state);
    if (missing.length > 0) {
      await confirm({
        title: 'Choose a result',
        message: `Choose Go up, Repeat or Go down for ${missing.map(exerciseName).join(', ')}.`,
        cancelLabel: null,
      });
      return;
    }
    const p = progress(state);
    if (
      !auto &&
      p.done < p.total &&
      !(await confirm({
        title: 'Finish workout?',
        message: `${p.done} of ${p.total} sets done. Sets you didn't do won't be saved.`,
        confirmLabel: 'Finish',
        cancelLabel: 'Keep going',
      }))
    )
      return;

    if (isGuest()) {
      const choice = await confirm({
        title: 'Save this workout?',
        message: "You're using Puntti as a guest, so workouts aren't saved. Log in to keep it in your history.",
        confirmLabel: 'Log in',
        cancelLabel: "Don't save",
      });
      if (choice === null) return; // dismissed — stay here
      if (choice) {
        navigate('/welcome', { state: { returnTo: `/workout/${workout.id}` } });
        return;
      }
      await clearDraft();
      markFinishedToday(workout.id);
      rest.skip();
      navigate('/', { replace: true });
      return;
    }

    setSaving(true);
    const toSave = toSavedSession(state); // same id on every retry → no duplicates
    for (;;) {
      try {
        const saved = await saveSession(toSave);
        await clearDraft();
        markFinishedToday(workout.id);
        rest.skip();
        if (auto || isProgressive(state)) navigate('/', { replace: true, state: { savedWorkout: workout.name } });
        else navigate(`/history/${saved.id}`, { replace: true, state: { justFinished: true } });
        return;
      } catch (err) {
        const retry = await confirm({
          title: "Couldn't save workout",
          message: `${err.message} Your workout is still kept on this phone.`,
          confirmLabel: 'Try again',
          cancelLabel: 'Not now',
        });
        if (!retry) {
          setSaving(false);
          return;
        }
      }
    }
  }

  return (
    <main className="screen">
      <NavBar backLabel="Puntti" onBack={handleBack} />
      <LargeTitle title={workout.name} subtitle={session ? `${done} of ${total} sets done` : ' '} />

      {pickingGym && (
        <InsetGroup header="Which gym are you at?" footer="Weights, bars and plates are remembered per gym.">
          {indoorGyms().map((g) => (
            <ListRow key={g.id} onClick={() => chooseGym(g)} chevron>
              <div className="row-title">{g.name}</div>
            </ListRow>
          ))}
        </InsetGroup>
      )}

      {indoor && session && !pickingGym && indoorGyms().length > 0 && (
        <InsetGroup>
          <ListRow onClick={canChangeGym ? () => setPickingGym(true) : undefined} chevron={canChangeGym}>
            <div className="row-subtitle">Gym</div>
            <div className="row-title">{gym?.name ?? 'Not chosen'}</div>
          </ListRow>
          {gym?.withOwnPlates && (
            <SwitchRow
              title="My own plates"
              subtitle={session.withoutOwnPlates ? "Left at home — using only the gym's plates" : 'With me'}
              checked={!session.withoutOwnPlates}
              onChange={(withMe) => dispatch({ type: 'setWithoutOwnPlates', value: !withMe })}
            />
          )}
        </InsetGroup>
      )}

      {session && !pickingGym && <RecentHistory slots={session.slots} gymId={session.gymId ?? null} />}

      {!pickingGym && session?.slots.map((slot, i) => (
        <ExerciseCard
          key={i}
          slot={slot}
          slotIndex={i}
          currentIndex={next?.slot === i ? next.index : -1}
          dispatch={dispatch}
          onToggleSet={(index) => handleToggleSet(i, index)}
          cardRef={(el) => (cardRefs.current[i] = el)}
          indoor={indoor}
          gym={gym}
          gymId={session.gymId ?? null}
          withoutOwnPlates={session.withoutOwnPlates ?? false}
          progressive={progressive}
        />
      ))}

      {session && (
        <div className="finish-area" ref={finishRef}>
          <button
            className={`button-primary${progressive && total > 0 && done === total ? ' button-primary--ready' : ''}`}
            disabled={!started || saving}
            onClick={() => handleFinish()}
          >
            {progressive ? 'Save workout' : 'Finish workout'}
          </button>
          {import.meta.env.DEV && done < total && (
            <button className="button-secondary dev-tick-all" style={{ marginTop: 12, width: '100%' }} onClick={tickAllSets}>
              Tick all sets (dev)
            </button>
          )}
          {!started && (
            <p className="finish-note">
              {progressive ? 'Mark a set or a result first.' : 'Mark at least one set done to finish.'}
            </p>
          )}
        </div>
      )}

      <RestTimerOverlay
        timer={rest.timer}
        remainingMs={rest.remainingMs}
        playing={rest.playing}
        endedAgoMs={rest.endedAgoMs}
        onFastForward={rest.fastForward}
        onExtend={rest.extend}
        onSkip={rest.skip}
      />
    </main>
  );
}
