/** A date as YYYY-MM-DD in the browser's local time zone. `toISOString()` gives the UTC date, which is
 * yesterday or tomorrow around midnight away from UTC. */
export function localDate(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
