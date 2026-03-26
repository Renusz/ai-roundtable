/**
 * PIN Security Utilities
 * 
 * Uses PBKDF2 (SHA-256) with per-PIN salt for secure PIN storage.
 * Legacy SHA-256 hashes are supported for migration.
 */

const PIN_HASH_PREFIX = "pbkdf2";
const PIN_HASH_VERSION = "v1";
const PBKDF2_ITERATIONS = 150_000;
const PBKDF2_KEY_BITS = 256;
const SALT_BYTES = 16;

const encoder = new TextEncoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPinLegacy(pin: string): Promise<string> {
  const data = encoder.encode(pin);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hashBuffer));
}

async function derivePbkdf2Key(
  pin: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: (new Uint8Array(salt).buffer as ArrayBuffer),
      iterations,
      hash: "SHA-256",
    },
    key,
    PBKDF2_KEY_BITS
  );

  return new Uint8Array(bits);
}

/**
 * Hash a PIN using PBKDF2
 * @param pin - The plain text PIN to hash
 * @returns Promise<string> - Encoded hash payload
 */
export async function hashPin(pin: string): Promise<string> {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const hash = await derivePbkdf2Key(pin, salt, PBKDF2_ITERATIONS);

  return [
    PIN_HASH_PREFIX,
    PIN_HASH_VERSION,
    String(PBKDF2_ITERATIONS),
    bytesToBase64(salt),
    bytesToBase64(hash),
  ].join("$");
}

/**
 * Verify a PIN against a stored hash.
 * Returns an upgraded hash when legacy formats are detected.
 */
export async function verifyPin(
  pin: string,
  storedHash: string
): Promise<{ valid: boolean; upgradedHash?: string }> {
  if (storedHash.startsWith(`${PIN_HASH_PREFIX}$`)) {
    const parts = storedHash.split("$");
    if (parts.length !== 5) return { valid: false };
    const [, version, iterationsRaw, saltRaw, hashRaw] = parts;
    if (version !== PIN_HASH_VERSION) return { valid: false };
    const iterations = Number.parseInt(iterationsRaw, 10);
    if (!Number.isFinite(iterations) || iterations <= 0) return { valid: false };

    const salt = base64ToBytes(saltRaw);
    const expectedHash = base64ToBytes(hashRaw);
    const derived = await derivePbkdf2Key(pin, salt, iterations);

    if (derived.length !== expectedHash.length) return { valid: false };

    let match = true;
    for (let i = 0; i < derived.length; i += 1) {
      if (derived[i] !== expectedHash[i]) {
        match = false;
        break;
      }
    }

    return { valid: match };
  }

  // Legacy SHA-256 hash migration
  const legacyHash = await hashPinLegacy(pin);
  if (legacyHash === storedHash) {
    return { valid: true, upgradedHash: await hashPin(pin) };
  }

  return { valid: false };
}
