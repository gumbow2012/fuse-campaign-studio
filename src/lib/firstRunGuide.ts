export const FIRST_RUN_DISMISSED_KEY = "fuse_first_run_dismissed";

export function readFirstRunDismissed(): boolean {
  try {
    return window.localStorage.getItem(FIRST_RUN_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissFirstRunGuide(): void {
  try {
    window.localStorage.setItem(FIRST_RUN_DISMISSED_KEY, "1");
  } catch {
    // Dismissal still takes effect in memory when storage is unavailable.
  }
}

export function shouldShowFirstRunGuide(dismissed: boolean, priorRunCount?: number): boolean {
  return !dismissed && (priorRunCount === undefined || priorRunCount === 0);
}