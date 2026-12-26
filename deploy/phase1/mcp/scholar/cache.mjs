// A small in-memory cache: entries expire, and the one unused for longest goes first when full.
// It lives as long as the container does.

export function createCache({ max = 500, now = Date.now } = {}) {
  const entries = new Map();

  /** The cached value for `key`, or what `load` answers. Failures and `null` are not kept. */
  return async function cached(key, ttl, load) {
    const hit = entries.get(key);
    entries.delete(key);
    if (hit && hit.expires > now()) {
      entries.set(key, hit);
      return hit.value;
    }
    const value = await load();
    if (value != null) {
      entries.set(key, { value, expires: now() + ttl });
      if (entries.size > max) {
        entries.delete(entries.keys().next().value);
      }
    }
    return value;
  };
}
