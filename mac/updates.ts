// Whether a release is newer than this app. No Electron in here, so that it can be tested on its own.

const parts = (version: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);

/** Whether `there` is a later version than `here`. Anything that is not a plain version, such as a trial build, is not. */
export function newer(there: unknown, here: string): boolean {
  const [a, b] = [parts(String(there)), parts(here)];
  if (!a || !b) return false;
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
}
