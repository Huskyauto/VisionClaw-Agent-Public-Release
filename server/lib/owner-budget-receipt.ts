import { createHmac, timingSafeEqual } from "node:crypto";

const ttlMs = 7 * 24 * 60 * 60 * 1000;
const subjectPattern = /^[a-f0-9]{64}$/;
const domain = "visionclaw/owner-directed-playbook-budget/v1/tenant-1";
function signature(subject: string, expiresAt: number): string | undefined {
  const key = process.env.SESSION_SECRET;
  if (!key || Buffer.byteLength(key) < 32) return undefined;
  return createHmac("sha256", key).update(`${domain}\0${subject}\0${expiresAt}`).digest("hex");
}
/** Cryptographic primitive only; authenticated issuance lives in tenant-context. */
export function signOwnerBudgetReceipt(subject: string, now = Date.now()): string {
  if (!subjectPattern.test(subject)) throw new Error("Invalid owner budget subject");
  const expiresAt = now + ttlMs, mac = signature(subject, expiresAt);
  if (!mac) throw new Error("Owner budget signing unavailable");
  return `ob1.${expiresAt}.${mac}`;
}
export function verifyOwnerBudgetReceipt(receipt: unknown, subject: string, now = Date.now()): boolean {
  if (typeof receipt !== "string" || !subjectPattern.test(subject)) return false;
  const parts = /^ob1\.(\d{13})\.([a-f0-9]{64})$/.exec(receipt);
  if (!parts) return false;
  const expiresAt = Number(parts[1]);
  if (expiresAt <= now || expiresAt > now + ttlMs) return false;
  const expected = signature(subject, expiresAt);
  return !!expected && timingSafeEqual(Buffer.from(parts[2], "hex"), Buffer.from(expected, "hex"));
}
