import crypto from 'node:crypto';

/**
 * A software passkey for the integration tests. There is no virtual
 * authenticator in Node, so this builds what a phone or security key would send,
 * with node:crypto: an ES256 (P-256) key pair, a "none" attestation for
 * registration, and signed assertions for sign-in. Every byte follows the WebAuthn
 * spec, so the server verifies it with the real library and the real routes.
 *
 * Knobs let a test break one thing at a time: the origin, the rpID, the user
 * verification flag, and the signature counter.
 */

/* --- a minimal CBOR encoder: unsigned and negative ints, bytes, text, maps --- */

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

type Cbor = number | string | Buffer | Map<Cbor, Cbor>;

function cbor(value: Cbor): Buffer {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') {
    const bytes = Buffer.from(value, 'utf8');
    return Buffer.concat([head(3, bytes.length), bytes]);
  }
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  const parts: Buffer[] = [head(5, value.size)];
  for (const [k, v] of value) parts.push(cbor(k), cbor(v));
  return Buffer.concat(parts);
}

const b64url = (buf: Buffer) => buf.toString('base64url');
const sha256 = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest();

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;

export type Ceremony = {
  origin?: string;
  rpId?: string;
  /** Leave the "user verified" flag off, as if no fingerprint or PIN was checked. */
  noUserVerification?: boolean;
  /** Override the signature counter for this one response. */
  counter?: number;
};

export const TEST_ORIGIN = 'http://localhost:5173';
export const TEST_RP_ID = 'localhost';

export class TestAuthenticator {
  readonly credentialId = crypto.randomBytes(32);
  private readonly keys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  /** The counter the next assertion reports. 0 forever means "keeps no counter". */
  counter: number;

  constructor(private readonly options: { counterStep?: number; synced?: boolean } = {}) {
    this.counter = 0;
  }

  get id(): string {
    return b64url(this.credentialId);
  }

  private flags(extra: number, ceremony: Ceremony) {
    let flags = FLAG_UP | extra;
    if (!ceremony.noUserVerification) flags |= FLAG_UV;
    if (this.options.synced) flags |= FLAG_BE | FLAG_BS;
    return flags;
  }

  private cosePublicKey(): Buffer {
    const jwk = this.keys.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    return cbor(
      new Map<Cbor, Cbor>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x, 'base64url')],
        [-3, Buffer.from(jwk.y, 'base64url')],
      ]),
    );
  }

  private clientData(type: string, challenge: string, ceremony: Ceremony): Buffer {
    return Buffer.from(
      JSON.stringify({ type, challenge, origin: ceremony.origin ?? TEST_ORIGIN, crossOrigin: false }),
    );
  }

  /** What navigator.credentials.create() would return, as @simplewebauthn/browser sends it. */
  register(options: { challenge: string }, ceremony: Ceremony = {}) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(ceremony.counter ?? this.counter);
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([
      sha256(ceremony.rpId ?? TEST_RP_ID),
      Buffer.from([this.flags(FLAG_AT, ceremony)]),
      counter,
      Buffer.alloc(16), // aaguid: none
      idLength,
      this.credentialId,
      this.cosePublicKey(),
    ]);
    const attestationObject = cbor(
      new Map<Cbor, Cbor>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      response: {
        clientDataJSON: b64url(this.clientData('webauthn.create', options.challenge, ceremony)),
        attestationObject: b64url(attestationObject),
        transports: ['internal', 'hybrid'],
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform' as const,
    };
  }

  /** What navigator.credentials.get() would return: a signed assertion. */
  assert(options: { challenge: string }, ceremony: Ceremony = {}) {
    if (ceremony.counter === undefined) this.counter += this.options.counterStep ?? 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(ceremony.counter ?? this.counter);
    const authData = Buffer.concat([
      sha256(ceremony.rpId ?? TEST_RP_ID),
      Buffer.from([this.flags(0, ceremony)]),
      counter,
    ]);
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, ceremony);
    // ECDSA over authenticatorData || SHA-256(clientDataJSON), DER encoded.
    const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), this.keys.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      response: {
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform' as const,
    };
  }
}
