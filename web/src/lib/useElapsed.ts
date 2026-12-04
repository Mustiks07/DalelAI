import { useEffect, useState } from "react";

export function useElapsed(startedAt: number | undefined, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [running]);
  return startedAt ? Math.max(0, (running ? now : Date.now()) - startedAt) : 0;
}
