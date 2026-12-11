/** Helpers for scheduling labs (end of lesson, auto-delete). */

/** The next occurrence of a wall-clock time "HH:MM": today, or tomorrow if already past. */
export function nextClockTime(hhmm: string, now: Date = new Date()): Date | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
    if (!m) return null;
    const d = new Date(now);
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return d;
}

export function addDays(d: Date, days: number): Date {
    return new Date(d.getTime() + days * 24 * 60 * 60 * 1000);
}

/** "dnes 10:35", "zítra 8:00" or "12. 12. 10:35". */
export function formatWhen(value: string | Date, now: Date = new Date()): string {
    const d = typeof value === 'string' ? new Date(value) : value;
    const time = d.toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });
    const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(d) - day(now)) / 86400000);
    if (diff === 0) return `dnes ${time}`;
    if (diff === 1) return `zítra ${time}`;
    return `${d.getDate()}. ${d.getMonth() + 1}. ${time}`;
}

export const DELETE_AFTER_OPTIONS = [
    { days: 0, label: 'Nemazat' },
    { days: 1, label: 'Den po konci' },
    { days: 7, label: 'Týden po konci' },
    { days: 30, label: 'Měsíc po konci' },
];
