const DAY = 86_400;
const MAX_PERIODS = 60; // every period costs a request per person, which is cheaper than loading many photos

/**
 * Turns the capture times of photos (in seconds) into a few periods that contain them all.
 * One day extra on both sides covers time zones, because Synology only knows the local time.
 */
export function periodsOf(times) {
  const periods = [];
  for (const time of times.filter((value) => value > 0).sort((a, b) => a - b)) {
    const last = periods.at(-1);
    if (last && time - DAY <= last.end) {
      last.end = time + DAY;
    } else {
      periods.push({ start: time - DAY, end: time + DAY });
    }
  }
  while (periods.length > MAX_PERIODS) {
    const gaps = periods.slice(1).map(({ start }, index) => start - periods[index].end);
    const smallest = gaps.indexOf(Math.min(...gaps));
    const [next] = periods.splice(smallest + 1, 1);
    periods[smallest].end = next.end;
  }
  return periods;
}
