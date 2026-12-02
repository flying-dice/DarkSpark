const bounds: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];

export interface CronField {
  wildcard: boolean;
  values: Set<number>;
}

/** Parse a five-field UTC cron expression; throws `TypeError` when invalid. */
export function parseCron(expression: unknown): CronField[] {
  if (typeof expression !== "string" || expression.length > 128) throw new TypeError("Invalid cron expression.");
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new TypeError("Cron uses five UTC fields.");
  return fields.map((field, index) => {
    const [minimum, maximum] = bounds[index] as [number, number];
    const values = new Set<number>();
    for (const segment of field.split(",")) {
      const match = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,2}))?$/.exec(segment);
      if (!match) throw new TypeError(`Invalid cron field: ${field}`);
      const [, range = "*", interval] = match;
      const [start = minimum, end = interval ? maximum : undefined] =
        range === "*" ? [minimum, maximum] : range.split("-").map(Number);
      const stop = end ?? start;
      const step = Number(interval ?? 1);
      if (start < minimum || stop > maximum || start > stop || !step) {
        throw new TypeError(`Invalid cron range: ${segment}`);
      }
      for (let value = start; value <= stop; value += step) values.add(index === 4 && value === 7 ? 0 : value);
    }
    return { wildcard: field.startsWith("*"), values };
  });
}

/** Whether `time` (ms since epoch, UTC) matches the expression. */
export function matchesCron(expression: string, time: number): boolean {
  const [minute, hour, day, month, weekday] = parseCron(expression) as [CronField, CronField, CronField, CronField, CronField];
  const date = new Date(time);
  const dayMatch = day.values.has(date.getUTCDate());
  const weekdayMatch = weekday.values.has(date.getUTCDay());
  return minute.values.has(date.getUTCMinutes()) && hour.values.has(date.getUTCHours())
    && month.values.has(date.getUTCMonth() + 1)
    && (day.wildcard || weekday.wildcard ? dayMatch && weekdayMatch : dayMatch || weekdayMatch);
}
