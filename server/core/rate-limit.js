// Cubeta de tokens PURA e inmutable. El reloj entra como argumento (now, en ms).
// La cubeta se rellena de forma continua; cada mensaje consume un token.

export const createBucket = (capacity, refillPerSec, now) => ({ capacity, refillPerSec, tokens: capacity, at: now });

// -> { allowed, bucket }  (la cubeta original no se modifica)
export const takeToken = (bucket, now) => {
  const elapsedSec = Math.max(0, now - bucket.at) / 1000;
  const refilled = Math.min(bucket.capacity, bucket.tokens + elapsedSec * bucket.refillPerSec);
  return refilled >= 1
    ? { allowed: true, bucket: { ...bucket, tokens: refilled - 1, at: now } }
    : { allowed: false, bucket: { ...bucket, tokens: refilled, at: now } };
};
