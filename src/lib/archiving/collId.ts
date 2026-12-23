const MAX_ATTEMPTS = 100;

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/**
 * Returns a collection id made of 16 random bytes as lower-case hex.
 * Redraws while the id is already in `used`; throws after 100 attempts.
 */
export function generateCollId(
  randomBytes: () => Uint8Array,
  used: ReadonlySet<string>,
): string {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const id = toHex(randomBytes().slice(0, 16));
    if (id !== "" && !used.has(id)) return id;
  }
  throw new Error(
    `Could not generate a unique collection id after ${MAX_ATTEMPTS} attempts`,
  );
}
