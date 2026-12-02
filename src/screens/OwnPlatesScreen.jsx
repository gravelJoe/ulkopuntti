import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.js';
import { useGoBack } from '../hooks/useGoBack.js';
import { getProgram, ownPlates, saveProgram, useProgram, useProgramReady } from '../program/store.js';
import PlateListEditor from '../components/PlateListEditor.jsx';
import { LargeTitle, NavBar } from '../components/ui.jsx';

/** The user's own plate set, added to the gym's plates at gyms where they bring it. */
export default function OwnPlatesScreen() {
  const { goBack } = useGoBack('/settings/places');
  const { user } = useAuth();
  useProgram(); // follow the loaded program until the first edit
  const ready = useProgramReady();
  const [edited, setEdited] = useState(null); // null = not edited: show the program's plates
  const plates = edited ?? ownPlates();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return <Navigate to="/settings" replace />;

  async function handleSave() {
    setBusy(true);
    setError('');
    try {
      await saveProgram({ ...getProgram(), ownPlates: plates });
      goBack();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <main className="screen">
      <NavBar backLabel="Back" onBack={goBack} />
      <LargeTitle title="My own plates" subtitle="Added to the gym’s plates at every gym where you bring them." />

      <section className="inset-group">
        <h2 className="inset-group-header">Plates</h2>
        {/* Editing waits for the account's plates: a stale or empty copy must not be saved over them. */}
        <fieldset className="plain-fieldset" disabled={!ready}>
          <PlateListEditor plates={plates} onChange={setEdited} />
        </fieldset>
        <p className="inset-group-footer">Pairs = one plate for each side of the bar.</p>
      </section>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button className="button-primary" type="button" onClick={handleSave} disabled={busy || !ready}>
        {busy ? 'Saving…' : ready ? 'Save' : 'Loading…'}
      </button>
    </main>
  );
}
