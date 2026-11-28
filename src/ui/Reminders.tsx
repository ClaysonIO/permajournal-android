import { useEffect, useState } from 'react';
import {
  byTime,
  loadReminders,
  newReminder,
  parseTimeValue,
  reminderPermission,
  requestReminderPermission,
  saveReminders,
  toTimeValue,
  type Reminder,
  type ReminderPermission,
} from '../lib/reminders';
import { TrashIcon } from './icons';

/** Settings section: the daily reminders and when each one fires. */
export function RemindersSection() {
  const [list, setList] = useState<Reminder[] | null>(null);
  const [permission, setPermission] = useState<ReminderPermission>('granted');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadReminders().then(setList);
    void reminderPermission().then(setPermission);
  }, []);

  if (!list) return null;

  const update = async (next: Reminder[]) => {
    setList(next);
    setError(null);
    try {
      // Turning a reminder on is the moment to ask, if Android hasn't been asked yet.
      if (permission === 'prompt' && next.some((r) => r.enabled)) setPermission(await requestReminderPermission());
      await saveReminders(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const patch = (id: number, change: Partial<Reminder>) => update(list.map((r) => (r.id === id ? { ...r, ...change } : r)));

  const allow = async () => {
    setPermission(await requestReminderPermission());
    await saveReminders(list);
  };

  const anyOn = list.some((r) => r.enabled);

  return (
    <>
      <h3 className="section">Reminders</h3>
      {list.length === 0 && <p className="muted">No reminders. Add one to be nudged to write each day.</p>}
      <ul className="reminders">
        {/* Sorted when one is added or the page opens, not on every edit, so a row doesn't jump as its time changes. */}
        {list.map((r) => (
          <li key={r.id} className={r.enabled ? 'reminder' : 'reminder off'}>
            <input
              type="time"
              aria-label="Reminder time"
              value={toTimeValue(r)}
              onChange={(e) => {
                const t = parseTimeValue(e.target.value);
                if (t) void patch(r.id, t);
              }}
            />
            <span className="muted small reminder-note">Every day</span>
            <label className="switch">
              <input
                type="checkbox"
                role="switch"
                aria-label={`Reminder at ${toTimeValue(r)}`}
                checked={r.enabled}
                onChange={(e) => void patch(r.id, { enabled: e.target.checked })}
              />
              <span />
            </label>
            <button className="icon-btn small" aria-label={`Delete reminder at ${toTimeValue(r)}`} onClick={() => void update(list.filter((x) => x.id !== r.id))}>
              <TrashIcon />
            </button>
          </li>
        ))}
      </ul>
      {anyOn && permission !== 'granted' && (
        <p className="error small">
          Notifications are turned off for Permajournal, so reminders can't appear.{' '}
          {permission === 'denied' && 'If the button below does nothing, allow them in Android Settings → Apps → Permajournal → Notifications.'}
        </p>
      )}
      {error && <p className="error small">{error}</p>}
      <div className="buttons">
        <button className="btn" onClick={() => void update([...list, newReminder(list)].sort(byTime))}>
          Add reminder
        </button>
        {anyOn && permission !== 'granted' && (
          <button className="btn primary" onClick={() => void allow()}>
            Allow notifications
          </button>
        )}
      </div>
    </>
  );
}
