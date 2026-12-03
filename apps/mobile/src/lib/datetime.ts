const pad = (n: number) => `${n}`.padStart(2, '0');

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function nowTime(): string {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** ISO date offset by whole days (negative = past), computed on the local calendar. */
export function isoDateOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function partsFromIso(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: todayIso(), time: nowTime() };
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/** Local wall-clock → ISO. Returns null for malformed input instead of a wrong date. */
export function isoFromParts(date: string, time: string): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!dateMatch || !timeMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (Number.isNaN(d.getTime()) || d.getMonth() !== month - 1) return null;
  return d.toISOString();
}

/** Sleep duration in minutes, handling the usual midnight crossing. */
export function sleepDurationMin(bedtime: string, wake: string): number | null {
  const bed = /^(\d{1,2}):(\d{2})$/.exec(bedtime);
  const wak = /^(\d{1,2}):(\d{2})$/.exec(wake);
  if (!bed || !wak) return null;
  const bedMin = Number(bed[1]) * 60 + Number(bed[2]);
  const wakeMin = Number(wak[1]) * 60 + Number(wak[2]);
  const diff = wakeMin >= bedMin ? wakeMin - bedMin : 24 * 60 - bedMin + wakeMin;
  return diff > 0 && diff <= 16 * 60 ? diff : null;
}
