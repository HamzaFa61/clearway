/** Departure slots: the times the planner offers, limited to what the API accepts. */

/** Departure times are offered in 15-minute steps. */
export const SLOT_MINUTES = 15
/** Matches the API: the whole trip has to fit inside the forecast window. */
export const MAX_DAYS_AHEAD = 10

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)
const sameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime()

/** The earliest departure offered: now, rounded up to the next slot. */
export function firstSlot(now: Date): Date {
  const d = new Date(now)
  d.setSeconds(0, 0)
  d.setMinutes(Math.ceil(d.getMinutes() / SLOT_MINUTES) * SLOT_MINUTES)
  return d
}

/** The latest departure offered: MAX_DAYS_AHEAD from now, rounded down to a slot. */
export function lastSlot(now: Date): Date {
  const d = new Date(now.getTime() + MAX_DAYS_AHEAD * 86_400_000)
  d.setSeconds(0, 0)
  d.setMinutes(Math.floor(d.getMinutes() / SLOT_MINUTES) * SLOT_MINUTES)
  return d
}

/** Every slot on `day` that lies within [min, max], in order, without DST duplicates. */
export function slotsFor(day: Date, min: Date, max: Date): Date[] {
  const out: Date[] = []
  for (let m = 0; m < 24 * 60; m += SLOT_MINUTES) {
    const slot = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, m)
    if (!sameDay(slot, day) || slot < min || slot > max) continue
    if (out.length && out[out.length - 1].getTime() === slot.getTime()) continue
    out.push(slot)
  }
  return out
}

/** Keep the chosen clock time on a newly picked day, pulled inside [min, max]. */
export function onDay(day: Date, time: Date | null, min: Date, max: Date): Date {
  const hours = time?.getHours() ?? min.getHours()
  const minutes = time?.getMinutes() ?? min.getMinutes()
  const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes)
  if (candidate < min) return min
  if (candidate > max) return max
  return candidate
}
