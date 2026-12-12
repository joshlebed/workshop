import * as Crypto from "expo-crypto";

/**
 * A fresh random key for one logical write the server must apply at most once
 * (a retry of the same write sends the same key). A v4 UUID from the platform's
 * secure random source: `expo-crypto` on iOS, `crypto.randomUUID` on web.
 */
export function newIdempotencyKey(): string {
  return Crypto.randomUUID();
}
