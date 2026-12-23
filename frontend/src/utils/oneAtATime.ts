/** Runs one action at a time: while one is running, another call does nothing and answers `false` (a double click). */
export function oneAtATime() {
  let running = false;
  return async <T>(action: () => Promise<T>): Promise<T | false> => {
    if (running) return false;
    running = true;
    try {
      return await action();
    } finally {
      running = false;
    }
  };
}
