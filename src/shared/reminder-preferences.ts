import type { NotificationPreferences, ReminderRule } from './contracts';

export const DEFAULT_PLANNER_REMINDERS: ReminderRule[] = [
  { id: 'week', amount: 1, unit: 'weeks', atTime: null },
  { id: 'three-days', amount: 3, unit: 'days', atTime: null },
  { id: 'day', amount: 1, unit: 'days', atTime: null },
  { id: 'hour', amount: 1, unit: 'hours', atTime: null },
];

export const NEW_PLANNER_REMINDERS: ReminderRule[] = [
  { id: 'day', amount: 1, unit: 'days', atTime: '09:00' },
  { id: 'hour', amount: 1, unit: 'hours', atTime: null },
];

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  attendanceEnabled: true,
  attendanceMinutesBeforeEnd: [5, 0],
  warningEnabled: true,
  criticalEnabled: true,
  customRate: null,
  healthyEnabled: false,
  examEnabled: true,
  examReminders: [
    { id: 'day-before', amount: 1, unit: 'days', atTime: '18:00' },
    { id: 'two-hours', amount: 2, unit: 'hours', atTime: null },
  ],
  examPublishedEnabled: true,
  examDetailsEnabled: true,
  examChangedEnabled: true,
};
