import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDERS, newReminder, parseTimeValue, sanitize, toTimeValue } from '../src/lib/reminders';

describe('reminders', () => {
  it('defaults to one reminder at 8 pm', () => {
    expect(DEFAULT_REMINDERS).toEqual([{ id: 1, hour: 20, minute: 0, enabled: true }]);
  });

  it('formats and parses the time input value', () => {
    expect(toTimeValue({ hour: 7, minute: 5 })).toBe('07:05');
    expect(parseTimeValue('07:05')).toEqual({ hour: 7, minute: 5 });
    expect(parseTimeValue('21:30:00')).toEqual({ hour: 21, minute: 30 });
    expect(parseTimeValue('')).toBeNull();
    expect(parseTimeValue('24:00')).toBeNull();
  });

  it('adds a reminder with a fresh id on a free hour', () => {
    const second = newReminder(DEFAULT_REMINDERS);
    expect(second).toEqual({ id: 2, hour: 8, minute: 0, enabled: true });
    const third = newReminder([...DEFAULT_REMINDERS, second]);
    expect(third).toMatchObject({ id: 3, hour: 9 });
    // Ids are never reused for a reminder that still exists.
    expect(newReminder([{ id: 7, hour: 8, minute: 0, enabled: false }]).id).toBe(8);
  });

  it('drops malformed and duplicate stored reminders and sorts by time', () => {
    const stored = [
      { id: 2, hour: 21, minute: 15, enabled: false },
      { id: 1, hour: 6, minute: 0 },
      { id: 1, hour: 9, minute: 0, enabled: true },
      { id: 3, hour: 25, minute: 0, enabled: true },
      { id: 4, hour: 9, minute: 60, enabled: true },
      { id: 0, hour: 9, minute: 0, enabled: true },
      null,
      'x',
    ];
    expect(sanitize(stored)).toEqual([
      { id: 1, hour: 6, minute: 0, enabled: true },
      { id: 2, hour: 21, minute: 15, enabled: false },
    ]);
    expect(sanitize('nope')).toEqual([]);
  });
});
