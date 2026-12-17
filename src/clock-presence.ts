const lockName = (owner: string) => `sudoku-clock:${owner}`;

export async function registerClockOwner(owner: string): Promise<(other: string) => Promise<boolean>> {
  const locks = navigator.locks;
  if (locks) {
    try {
      await new Promise<void>((ready, reject) => {
        void locks.request(lockName(owner), () => {
          ready();
          // The browser releases the lock when this page or its process ends.
          return new Promise<void>(() => {});
        }).catch(reject);
      });
      return async other => {
        try {
          const { held } = await locks.query();
          return held?.some(lock => lock.name === lockName(other)) ?? false;
        } catch {
          return false;
        }
      };
    } catch {
      // Fall back to a live response in contexts without usable Web Locks.
    }
  }

  if (typeof BroadcastChannel === 'undefined') return async () => false;
  const channel = new BroadcastChannel('sudoku-clock');
  channel.addEventListener('message', ({ data }) => {
    if (data.probe === owner) channel.postMessage({ present: owner });
  });
  return other => new Promise(resolve => {
    const respond = ({ data }: MessageEvent) => {
      if (data.present === other) complete(true);
    };
    const timeout = setTimeout(() => complete(false), 350);
    function complete(present: boolean) {
      clearTimeout(timeout);
      channel.removeEventListener('message', respond);
      resolve(present);
    }
    channel.addEventListener('message', respond);
    channel.postMessage({ probe: other });
  });
}
