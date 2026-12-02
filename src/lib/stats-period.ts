export const STATS_DAYS = 7;
export const RECENT_SIGNAL_COUNT = 500;

export function lisbonDay(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: "Europe/Lisbon" });
}

export function statsDays(now = new Date()) {
  const date = new Date(`${lisbonDay(now)}T00:00:00Z`);
  return Array.from({ length: STATS_DAYS }, () => {
    const day = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() - 1);
    return day;
  });
}
