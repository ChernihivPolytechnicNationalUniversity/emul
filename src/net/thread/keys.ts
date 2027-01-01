import { hmac } from "@noble/hashes/hmac.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { aesKeySchedule } from "../crypto"

export type Keys = { mle: Uint8Array; mac: Uint8Array }
const THREAD = new TextEncoder().encode("Thread")

/** The keys of one key sequence (OpenThread, KeyManager::ComputeKeys). */
export function keysOf(network: Uint8Array, sequence: number): Keys {
  const counter = Uint8Array.of(sequence >>> 24, sequence >>> 16, sequence >>> 8, sequence)
  const hash = hmac(sha256, network, Uint8Array.of(...counter, ...THREAD))
  return { mle: aesKeySchedule(hash.subarray(0, 16)), mac: aesKeySchedule(hash.subarray(16)) }
}
