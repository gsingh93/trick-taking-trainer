import { gzipSync, gunzipSync } from "fflate";
import type { Deal } from "@/engine/session";
import { validateDeal } from "@/engine/validateDeal";

export type SharePayload = Deal & { v: 1 };

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// A full 13-trick deal is under 8 KiB. Bound both the link and decoded data.
const maxBytes = 32 * 1024;

export function encodeSharePayload(payload: SharePayload): string {
  return toBase64Url(gzipSync(textEncoder.encode(JSON.stringify(payload))));
}

export function decodeSharePayload(encoded: string): SharePayload | null {
  if (!encoded || encoded.length > maxBytes * 2) return null;
  try {
    const bytes = fromBase64Url(encoded);
    // Older browsers wrote uncompressed JSON without a format prefix.
    const raw = bytes[0] === 0x1f && bytes[1] === 0x8b
      ? gunzipSync(bytes, { out: new Uint8Array(maxBytes + 1) })
      : bytes;
    if (raw.length > maxBytes) return null;
    const parsed = JSON.parse(textDecoder.decode(raw));
    if (parsed?.v !== 1) return null;
    const deal = validateDeal(parsed);
    return deal && { v: 1, ...deal };
  } catch {
    return null;
  }
}
