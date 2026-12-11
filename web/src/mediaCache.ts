const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

export function getCachedMediaUrl(url: string): string | undefined {
  return cache.get(url);
}

export function preloadMediaUrl(url: string): Promise<string | null> {
  const existing = cache.get(url);
  if (existing) return Promise.resolve(existing);
  const pending = inflight.get(url);
  if (pending) return pending;

  const task = fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      cache.set(url, objectUrl);
      return objectUrl;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(url);
    });

  inflight.set(url, task);
  return task;
}

export function clearMediaCache() {
  for (const objectUrl of cache.values()) {
    URL.revokeObjectURL(objectUrl);
  }
  cache.clear();
  inflight.clear();
}
