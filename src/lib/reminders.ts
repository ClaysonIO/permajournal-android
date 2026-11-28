import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';

/**
 * Daily "write in your journal" reminders. The list lives in Preferences
 * (it belongs to the device, not to a repository) and is mirrored into
 * Android alarms through the local-notifications plugin, which also restores
 * them after a reboot.
 */
export interface Reminder {
  /** Stable id; doubles as the Android notification id. */
  id: number;
  hour: number;
  minute: number;
  enabled: boolean;
}

export type ReminderPermission = 'granted' | 'denied' | 'prompt';

const KEY = 'reminders';
const ASKED_KEY = 'reminders.asked';
const CHANNEL_ID = 'reminders';

export const DEFAULT_REMINDERS: Reminder[] = [{ id: 1, hour: 20, minute: 0, enabled: true }];

export const byTime = (a: Reminder, b: Reminder) => a.hour - b.hour || a.minute - b.minute || a.id - b.id;

/** Drop anything malformed (stored data may come from an older build). */
export function sanitize(value: unknown): Reminder[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>();
  const out: Reminder[] = [];
  for (const r of value as Partial<Reminder>[]) {
    if (!r || !Number.isInteger(r.id) || r.id! < 1 || seen.has(r.id!)) continue;
    if (!Number.isInteger(r.hour) || r.hour! < 0 || r.hour! > 23) continue;
    if (!Number.isInteger(r.minute) || r.minute! < 0 || r.minute! > 59) continue;
    seen.add(r.id!);
    out.push({ id: r.id!, hour: r.hour!, minute: r.minute!, enabled: r.enabled !== false });
  }
  return out.sort(byTime);
}

/** A new reminder on the first free hour, starting in the morning. */
export function newReminder(existing: Reminder[]): Reminder {
  const id = existing.reduce((max, r) => Math.max(max, r.id), 0) + 1;
  let hour = 8;
  for (let i = 0; i < 24; i++) {
    const h = (8 + i) % 24;
    if (!existing.some((r) => r.hour === h && r.minute === 0)) {
      hour = h;
      break;
    }
  }
  return { id, hour, minute: 0, enabled: true };
}

/** "HH:MM", the format of <input type="time">. */
export const toTimeValue = (r: Pick<Reminder, 'hour' | 'minute'>) =>
  `${String(r.hour).padStart(2, '0')}:${String(r.minute).padStart(2, '0')}`;

export function parseTimeValue(value: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

/** The stored list; the first time, the default 8 pm reminder. */
export async function loadReminders(): Promise<Reminder[]> {
  const { value } = await Preferences.get({ key: KEY });
  if (value === null) return DEFAULT_REMINDERS;
  try {
    return sanitize(JSON.parse(value));
  } catch {
    return DEFAULT_REMINDERS;
  }
}

export async function saveReminders(list: Reminder[]): Promise<void> {
  await Preferences.set({ key: KEY, value: JSON.stringify([...list].sort(byTime)) });
  await scheduleReminders(list);
}

const native = () => Capacitor.isNativePlatform();

export async function reminderPermission(): Promise<ReminderPermission> {
  if (!native()) return 'granted';
  const { display } = await LocalNotifications.checkPermissions();
  return display === 'granted' ? 'granted' : display === 'denied' ? 'denied' : 'prompt';
}

/** Show Android's permission dialog (Android 13+; older versions grant it outright). */
export async function requestReminderPermission(): Promise<ReminderPermission> {
  if (!native()) return 'granted';
  await Preferences.set({ key: ASKED_KEY, value: '1' });
  const { display } = await LocalNotifications.requestPermissions();
  return display === 'granted' ? 'granted' : 'denied';
}

/** Replace every scheduled alarm with the enabled reminders in `list`. */
export async function scheduleReminders(list: Reminder[]): Promise<void> {
  if (!native()) return;
  const { notifications: pending } = await LocalNotifications.getPending();
  if (pending.length) await LocalNotifications.cancel({ notifications: pending.map((n) => ({ id: n.id })) });
  const enabled = list.filter((r) => r.enabled);
  if (enabled.length === 0 || (await reminderPermission()) !== 'granted') return;
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'Journal reminders',
    description: 'Daily reminders to write in your journal',
    importance: 3,
  });
  await LocalNotifications.schedule({
    notifications: enabled.map((r) => ({
      id: r.id,
      title: 'Time to write',
      body: 'A few lines about today is enough.',
      channelId: CHANNEL_ID,
      smallIcon: 'ic_stat_journal',
      autoCancel: true,
      // A reminder a few minutes late is fine, and an exact alarm would send the
      // user to Android's "Alarms & reminders" settings screen for permission.
      isExactNotification: false,
      schedule: { on: { hour: r.hour, minute: r.minute }, allowWhileIdle: true },
    })),
  });
}

/**
 * Run once the journal is on screen: ask for permission the first time (the
 * default reminder needs it), then re-arm the alarms in case Android dropped them.
 */
export async function initReminders(): Promise<void> {
  if (!native()) return;
  const list = await loadReminders();
  if (list.some((r) => r.enabled) && (await reminderPermission()) === 'prompt') {
    const { value: asked } = await Preferences.get({ key: ASKED_KEY });
    if (!asked) await requestReminderPermission();
  }
  await scheduleReminders(list);
  await clearDeliveredReminders();
}

/** The user is in the app: a reminder still sitting in the tray has done its job. */
export async function clearDeliveredReminders(): Promise<void> {
  if (!native()) return;
  await LocalNotifications.removeAllDeliveredNotifications();
}

/** Call `fn` when a reminder notification is tapped. */
export function onReminderTap(fn: () => void): () => void {
  if (!native()) return () => {};
  const sub = LocalNotifications.addListener('localNotificationActionPerformed', fn);
  return () => void sub.then((s) => s.remove());
}
