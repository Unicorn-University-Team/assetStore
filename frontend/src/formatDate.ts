// Date and time in the visitor's own format, e.g. "16 Nov 2026, 15:38".
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const AGE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86400], ['month', 30 * 86400], ['week', 7 * 86400], ['day', 86400], ['hour', 3600], ['minute', 60],
]
const ageFormat = new Intl.RelativeTimeFormat('en', { style: 'short' })

// How long ago it was, in the biggest whole unit, e.g. "4 wk. ago".
export function formatAge(iso: string): string {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000
  for (const [unit, size] of AGE_UNITS) {
    if (seconds >= size) return ageFormat.format(-Math.floor(seconds / size), unit)
  }
  return 'just now'
}
