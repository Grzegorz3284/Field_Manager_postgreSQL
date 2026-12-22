// S1: Argon2id dla nowych haseł; stare hashe bcrypt (z MongoDB) weryfikowane
// i przehashowywane przy pierwszym udanym logowaniu.
import argon2 from "argon2";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";

// Parametry wg OWASP: 19 MiB, 2 iteracje, równoległość 1.
const ARGON_OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, ARGON_OPTS);
}

export async function verifyPassword(
  hash: string,
  plain: string,
): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (hash.startsWith("$argon2")) {
    const ok = await argon2.verify(hash, plain);
    return { ok, needsRehash: ok && argon2.needsRehash(hash, ARGON_OPTS) };
  }
  if (/^\$2[aby]\$/.test(hash)) {
    const ok = await bcrypt.compare(plain, hash);
    return { ok, needsRehash: ok };
  }
  return { ok: false, needsRehash: false };
}

let dummyHash: Promise<string> | null = null;
/** Hash do porównania, gdy loginu nie ma – stały czas odpowiedzi (jak FAKE_HASH w auth.js). */
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(24).toString("base64url"));
  return dummyHash;
}

/** Hasło tymczasowe do resetu przez administratora (16 znaków, bez mylących znaków). */
export function generateTemporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(16);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
