type Listener = (message: string | null) => void;

let current: string | null = null;
const listeners = new Set<Listener>();

export function setAppBanner(message: string | null): void {
  current = message;
  for (const listener of listeners) listener(message);
}

export function subscribeBanner(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}
