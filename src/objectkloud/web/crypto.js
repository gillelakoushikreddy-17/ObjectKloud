/**
 * Browser-side Zero-Knowledge AES-256-GCM-CHUNKED-V1 module.
 *
 * Byte-for-byte compatible with `objectkloud_sdk.crypto`:
 * - KDF: PBKDF2-HMAC-SHA256 (16-byte random salt, 200,000 iterations default)
 * - Nonce (12 bytes): 8-byte random nonce_prefix || uint32be(chunk_index)
 * - AAD (5 bytes): uint32be(chunk_index) || uint8(is_last ? 1 : 0)
 * - Frame: ciphertext || 16-byte GCM authentication tag
 */

export const ALGORITHM_AES_256_GCM_CHUNKED = "AES-256-GCM-CHUNKED-V1";
export const KDF_PBKDF2_SHA256 = "PBKDF2-SHA256";
export const DEFAULT_CHUNK_SIZE_BYTES = 1024 * 1024;
export const DEFAULT_PBKDF2_ITERATIONS = 200000;
export const GCM_NONCE_PREFIX_BYTES = 8;
export const GCM_TAG_BYTES = 16;

const encoder = new TextEncoder();

export function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error("Invalid hex encoding in encryption metadata.");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function buildChunkNonce(noncePrefix, chunkIndex) {
  const nonce = new Uint8Array(12);
  nonce.set(noncePrefix, 0);
  const view = new DataView(nonce.buffer);
  view.setUint32(8, chunkIndex, false);
  return nonce;
}

function buildChunkAad(chunkIndex, isLast) {
  const aad = new Uint8Array(5);
  const view = new DataView(aad.buffer);
  view.setUint32(0, chunkIndex, false);
  aad[4] = isLast ? 1 : 0;
  return aad;
}

export function encryptedSizeForPlaintext(plaintextSize, chunkSize = DEFAULT_CHUNK_SIZE_BYTES) {
  if (plaintextSize === 0) {
    return GCM_TAG_BYTES;
  }
  const numChunks = Math.ceil(plaintextSize / chunkSize);
  return plaintextSize + numChunks * GCM_TAG_BYTES;
}

export async function deriveAesKeyFromPassphrase(
  passphrase,
  salt,
  iterations = DEFAULT_PBKDF2_ITERATIONS
) {
  if (!passphrase) {
    throw new Error("Passphrase must not be empty.");
  }
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Create a fresh client-side encryption envelope. Secret key material never leaves the browser.
 */
export async function createEncryptionEnvelope(
  passphrase,
  chunkSize = DEFAULT_CHUNK_SIZE_BYTES,
  iterations = DEFAULT_PBKDF2_ITERATIONS
) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const noncePrefix = crypto.getRandomValues(new Uint8Array(GCM_NONCE_PREFIX_BYTES));
  const cryptoKey = await deriveAesKeyFromPassphrase(passphrase, salt, iterations);

  return {
    cryptoKey,
    noncePrefix,
    chunkSize,
    metadata: {
      algorithm: ALGORITHM_AES_256_GCM_CHUNKED,
      kdf: KDF_PBKDF2_SHA256,
      salt: bytesToHex(salt),
      iterations: String(iterations),
      nonce_prefix: bytesToHex(noncePrefix),
      chunk_size: String(chunkSize),
    },
  };
}

export async function envelopeFromServerMetadata(metadata, passphrase) {
  if (!metadata || metadata.algorithm !== ALGORITHM_AES_256_GCM_CHUNKED) {
    throw new Error(`Unsupported encryption algorithm: ${metadata?.algorithm}`);
  }
  if (metadata.kdf !== KDF_PBKDF2_SHA256) {
    throw new Error(
      `Unsupported browser key derivation scheme '${metadata.kdf}'. Use Python SDK for RAW-KEY objects.`
    );
  }
  const noncePrefix = hexToBytes(metadata.nonce_prefix);
  const chunkSize = Number.parseInt(metadata.chunk_size, 10);
  const salt = hexToBytes(metadata.salt);
  const iterations = Number.parseInt(metadata.iterations, 10);

  if (
    noncePrefix.length !== GCM_NONCE_PREFIX_BYTES ||
    !Number.isFinite(chunkSize) ||
    chunkSize <= 0 ||
    !Number.isFinite(iterations) ||
    iterations < 1
  ) {
    throw new Error("Malformed encryption metadata returned by server.");
  }

  const cryptoKey = await deriveAesKeyFromPassphrase(passphrase, salt, iterations);
  return { cryptoKey, noncePrefix, chunkSize, metadata };
}

/**
 * Encrypt a browser File/Blob in chunks and yield encrypted Uint8Array frames.
 */
export async function* encryptBlobChunks(blob, envelope) {
  const totalSize = blob.size;
  if (totalSize === 0) {
    const encrypted = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: buildChunkNonce(envelope.noncePrefix, 0),
        additionalData: buildChunkAad(0, true),
        tagLength: 128,
      },
      envelope.cryptoKey,
      new Uint8Array(0)
    );
    yield new Uint8Array(encrypted);
    return;
  }

  let offset = 0;
  let chunkIndex = 0;
  while (offset < totalSize) {
    const end = Math.min(offset + envelope.chunkSize, totalSize);
    const isLast = end >= totalSize;
    const plainBuffer = await blob.slice(offset, end).arrayBuffer();
    const encrypted = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: buildChunkNonce(envelope.noncePrefix, chunkIndex),
        additionalData: buildChunkAad(chunkIndex, isLast),
        tagLength: 128,
      },
      envelope.cryptoKey,
      plainBuffer
    );
    yield new Uint8Array(encrypted);
    offset = end;
    chunkIndex += 1;
  }
}

/**
 * Decrypt a streaming fetch Response body using strict '>' re-framing to authenticate EOF.
 */
export async function decryptResponseToBlob(response, metadata, passphrase, mimeType) {
  const envelope = await envelopeFromServerMetadata(metadata, passphrase);
  const frameSize = envelope.chunkSize + GCM_TAG_BYTES;
  const plainParts = [];
  let pending = new Uint8Array(0);
  let chunkIndex = 0;

  const appendBytes = (incoming) => {
    if (!incoming.length) {
      return;
    }
    const merged = new Uint8Array(pending.length + incoming.length);
    merged.set(pending, 0);
    merged.set(incoming, pending.length);
    pending = merged;
  };

  if (!response.body) {
    throw new Error("Response body is empty.");
  }
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    appendBytes(value);
    while (pending.length > frameSize) {
      const frame = pending.slice(0, frameSize);
      pending = pending.slice(frameSize);
      const plain = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: buildChunkNonce(envelope.noncePrefix, chunkIndex),
          additionalData: buildChunkAad(chunkIndex, false),
          tagLength: 128,
        },
        envelope.cryptoKey,
        frame
      );
      plainParts.push(new Uint8Array(plain));
      chunkIndex += 1;
    }
  }

  if (pending.length < GCM_TAG_BYTES) {
    throw new Error("Encrypted payload is truncated or missing its authentication tag.");
  }

  const finalPlain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: buildChunkNonce(envelope.noncePrefix, chunkIndex),
      additionalData: buildChunkAad(chunkIndex, true),
      tagLength: 128,
    },
    envelope.cryptoKey,
    pending
  );
  plainParts.push(new Uint8Array(finalPlain));
  return new Blob(plainParts, { type: mimeType || "application/octet-stream" });
}
