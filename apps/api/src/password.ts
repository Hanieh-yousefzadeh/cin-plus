import { Algorithm, hash, verify } from '@node-rs/argon2';

const options = { algorithm: Algorithm.Argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1, outputLen: 32 };

// Generated once with the same parameters and a random, discarded password.
export const dummyPasswordHash = '$argon2id$v=19$m=19456,t=2,p=1$BJUEj8SAi37RtRNYD892UQ$GCVfk8f5M0Jn9t+OjXGZOR3kq6JQ2fwdr4VsMl9693A';

export function hashPassword(password: string): Promise<string> {
  return hash(password, options);
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  if (!passwordHash.startsWith('$argon2id$')) return Promise.resolve(false);
  return verify(passwordHash, password);
}
