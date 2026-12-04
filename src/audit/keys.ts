/**
 * Key and certificate files, parsed with Node's crypto.
 *
 * Certificates yield key type and size or curve, signature algorithm,
 * subject, issuer and expiry. Public keys yield type and size or curve.
 * Private keys yield type, size or curve and a fingerprint of the matching
 * public key: never any key material. Files that cannot be opened (keystores,
 * encrypted keys, unknown formats) are listed as outside the scan.
 */

import { createHash, createPrivateKey, createPublicKey, KeyObject, X509Certificate } from 'crypto';
import { basename, extname } from 'path';

export const KEY_FILE_EXTENSIONS = ['.pem', '.der', '.cer', '.crt', '.pub', '.key', '.p8', '.csr', '.req'];
export const KEYSTORE_EXTENSIONS = ['.p12', '.pfx', '.jks', '.jceks', '.keystore', '.bks', '.kdb', '.ppk', '.gpg', '.pgp', '.asc'];
const KEY_FILE_NAMES = /^id_(rsa|dsa|ecdsa|ed25519|ecdsa_sk|ed25519_sk)(\.pub)?$/;

export interface KeyDetails {
  /** 'rsa', 'rsa-pss', 'ec', 'ed25519', 'x25519', 'dsa', 'dh', ... */
  type: string;
  /** Modulus or prime size in bits (RSA, DSA, DH). */
  size?: number;
  /** Named curve (EC keys). */
  curve?: string;
}

export interface CertificateFinding extends KeyDetails {
  file: string;
  kind: 'certificate';
  subject: string;
  issuer: string;
  validFrom: string;
  /** Expiry, ISO 8601. */
  validTo: string;
  expired: boolean;
  selfSigned: boolean;
  signatureAlgorithm: string;
  fingerprint256: string;
}

export interface PublicKeyFinding extends KeyDetails {
  file: string;
  kind: 'public-key';
  fingerprint: string;
}

export interface PrivateKeyFinding extends KeyDetails {
  file: string;
  kind: 'private-key';
  /** SHA-256 of the matching public key (SPKI DER), hex. Never the key itself. */
  fingerprint: string;
}

export type KeyFinding = CertificateFinding | PublicKeyFinding | PrivateKeyFinding;

export interface OutsideScan {
  file: string;
  reason: string;
}

export interface KeyFileResult {
  findings: KeyFinding[];
  outside: OutsideScan[];
}

/** True when the file name says key, certificate or keystore. */
export function isKeyFileName(file: string): boolean {
  const ext = extname(file).toLowerCase();
  return KEY_FILE_EXTENSIONS.includes(ext) || KEYSTORE_EXTENSIONS.includes(ext) || KEY_FILE_NAMES.test(basename(file));
}

export function isKeystoreName(file: string): boolean {
  return KEYSTORE_EXTENSIONS.includes(extname(file).toLowerCase());
}

/** True when the content starts like a PEM or OpenSSH key file, whatever its name. */
export function looksLikeKeyContent(head: string): boolean {
  return /^\s*-----BEGIN [A-Z0-9 ]+-----/.test(head) || /^(ssh-(rsa|dss|ed25519)|ecdsa-sha2-nistp\d+) AAAA/.test(head);
}

function details(key: KeyObject): KeyDetails {
  const d = key.asymmetricKeyDetails ?? {};
  const out: KeyDetails = { type: key.asymmetricKeyType ?? 'unknown' };
  if (typeof d.modulusLength === 'number') out.size = d.modulusLength;
  if (typeof d.namedCurve === 'string') out.curve = d.namedCurve;
  return out;
}

function spkiFingerprint(pub: KeyObject): string {
  return createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('hex');
}

// --- signature algorithm from DER, for Node versions without X509Certificate.signatureAlgorithm

const SIG_OIDS: Record<string, string> = {
  '1.2.840.113549.1.1.4': 'md5WithRSAEncryption',
  '1.2.840.113549.1.1.5': 'sha1WithRSAEncryption',
  '1.2.840.113549.1.1.10': 'RSASSA-PSS',
  '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
  '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
  '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
  '1.2.840.10040.4.3': 'dsa-with-sha1',
  '2.16.840.1.101.3.4.3.2': 'dsa-with-sha256',
  '1.2.840.10045.4.1': 'ecdsa-with-SHA1',
  '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
  '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
  '1.2.840.10045.4.3.4': 'ecdsa-with-SHA512',
  '1.3.101.112': 'ED25519',
  '1.3.101.113': 'ED448',
  '2.16.840.1.101.3.4.3.17': 'ML-DSA-44',
  '2.16.840.1.101.3.4.3.18': 'ML-DSA-65',
  '2.16.840.1.101.3.4.3.19': 'ML-DSA-87',
};

/** Reads one DER TLV at `pos`: returns [tag, contentStart, contentEnd]. */
function tlv(der: Buffer, pos: number): [number, number, number] {
  const tag = der[pos];
  let len = der[pos + 1];
  let start = pos + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + der[start + i];
    start += n;
  }
  return [tag, start, start + len];
}

function decodeOid(bytes: Buffer): string {
  const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
  let v = 0;
  for (let i = 1; i < bytes.length; i++) {
    v = v * 128 + (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join('.');
}

/** Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signature } */
export function signatureAlgorithmFromDer(der: Buffer): string {
  try {
    const [, certStart] = tlv(der, 0);
    const [, , tbsEnd] = tlv(der, certStart);
    const [, algStart] = tlv(der, tbsEnd);
    const [oidTag, oidStart, oidEnd] = tlv(der, algStart);
    if (oidTag !== 0x06) return 'unknown';
    const oid = decodeOid(der.subarray(oidStart, oidEnd));
    return SIG_OIDS[oid] ?? oid;
  } catch {
    return 'unknown';
  }
}

function certificateFinding(file: string, cert: X509Certificate, now: Date): CertificateFinding {
  const sigAlg = (cert as unknown as { signatureAlgorithm?: string }).signatureAlgorithm || signatureAlgorithmFromDer(cert.raw);
  const validTo = new Date(cert.validTo);
  let selfSigned = cert.subject === cert.issuer;
  try { selfSigned = selfSigned && cert.verify(cert.publicKey); } catch { /* keep the name comparison */ }
  return {
    file,
    kind: 'certificate',
    ...details(cert.publicKey),
    subject: cert.subject.replace(/\n/g, ', '),
    issuer: cert.issuer.replace(/\n/g, ', '),
    validFrom: new Date(cert.validFrom).toISOString(),
    validTo: validTo.toISOString(),
    expired: validTo.getTime() < now.getTime(),
    selfSigned,
    signatureAlgorithm: sigAlg,
    fingerprint256: cert.fingerprint256,
  };
}

function privateFinding(file: string, key: KeyObject): PrivateKeyFinding {
  return { file, kind: 'private-key', ...details(key), fingerprint: spkiFingerprint(createPublicKey(key)) };
}

function publicFinding(file: string, key: KeyObject): PublicKeyFinding {
  return { file, kind: 'public-key', ...details(key), fingerprint: spkiFingerprint(key) };
}

// --- OpenSSH public keys ("ssh-rsa AAAA... comment"), which createPublicKey does not read

function sshPublicKey(file: string, line: string): PublicKeyFinding | null {
  const m = /^(ssh-rsa|ssh-dss|ssh-ed25519|ecdsa-sha2-nistp(256|384|521))\s+([A-Za-z0-9+/=]+)/.exec(line.trim());
  if (!m) return null;
  const blob = Buffer.from(m[3], 'base64');
  const fingerprint = `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
  if (m[1] === 'ssh-ed25519') return { file, kind: 'public-key', type: 'ed25519', fingerprint };
  if (m[2]) return { file, kind: 'public-key', type: 'ec', curve: `nistp${m[2]}`, fingerprint };
  // ssh-rsa: string type, mpint e, mpint n. ssh-dss: string type, mpint p, ...
  try {
    let pos = 0;
    const next = () => { const len = blob.readUInt32BE(pos); const v = blob.subarray(pos + 4, pos + 4 + len); pos += 4 + len; return v; };
    next();
    let mp = next();
    if (m[1] === 'ssh-rsa') mp = next();
    let i = 0;
    while (i < mp.length && mp[i] === 0) i++;
    const bits = mp.length - i === 0 ? 0 : (mp.length - i - 1) * 8 + Math.floor(Math.log2(mp[i])) + 1;
    return { file, kind: 'public-key', type: m[1] === 'ssh-rsa' ? 'rsa' : 'dsa', size: bits, fingerprint };
  } catch {
    return { file, kind: 'public-key', type: m[1] === 'ssh-rsa' ? 'rsa' : 'dsa', fingerprint };
  }
}

function parsePemBlock(file: string, label: string, block: string, now: Date): KeyFinding | OutsideScan {
  try {
    if (label === 'CERTIFICATE' || label === 'TRUSTED CERTIFICATE' || label === 'X509 CERTIFICATE') {
      return certificateFinding(file, new X509Certificate(block), now);
    }
    if (label === 'ENCRYPTED PRIVATE KEY' || /Proc-Type:\s*4,ENCRYPTED/.test(block)) {
      return { file, reason: 'encrypted private key (not opened; no passphrase)' };
    }
    if (label === 'OPENSSH PRIVATE KEY') return { file, reason: 'OpenSSH private key format (not parsed by Node crypto)' };
    if (label.endsWith('PRIVATE KEY')) return privateFinding(file, createPrivateKey(block));
    if (label.endsWith('PUBLIC KEY')) return publicFinding(file, createPublicKey(block));
    if (label.includes('CERTIFICATE REQUEST')) return { file, reason: 'certificate signing request (not a key or certificate)' };
    return { file, reason: `PEM block "${label}" not recognised` };
  } catch (err) {
    return { file, reason: `could not parse PEM block "${label}": ${(err as Error).message.split('\n')[0]}` };
  }
}

function parseDer(file: string, der: Buffer, now: Date): KeyFinding | null {
  try { return certificateFinding(file, new X509Certificate(der), now); } catch { /* next */ }
  // Private first: createPublicKey also accepts a private key and derives its public half.
  for (const type of ['pkcs8', 'pkcs1', 'sec1'] as const) {
    try { return privateFinding(file, createPrivateKey({ key: der, format: 'der', type })); } catch { /* next */ }
  }
  for (const type of ['spki', 'pkcs1'] as const) {
    try { return publicFinding(file, createPublicKey({ key: der, format: 'der', type })); } catch { /* next */ }
  }
  return null;
}

/**
 * Parses one key, certificate or keystore file. `file` is the path reported
 * (repository-relative); `content` is the file's bytes.
 */
export function parseKeyFile(file: string, content: Buffer, now: Date = new Date()): KeyFileResult {
  const findings: KeyFinding[] = [];
  const outside: OutsideScan[] = [];
  if (isKeystoreName(file)) {
    outside.push({ file, reason: 'keystore or key container (password-protected; not opened)' });
    return { findings, outside };
  }
  const text = content.toString('latin1');
  const blocks = [...text.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----[\s\S]*?-----END \1-----/g)];
  if (blocks.length) {
    for (const b of blocks) {
      const r = parsePemBlock(file, b[1], b[0], now);
      if ('kind' in r) findings.push(r); else outside.push(r);
    }
    return { findings, outside };
  }
  const sshLines = text.split(/\r?\n/).map(l => sshPublicKey(file, l)).filter((f): f is PublicKeyFinding => f !== null);
  if (sshLines.length) return { findings: sshLines, outside };
  const der = parseDer(file, content, now);
  if (der) findings.push(der);
  else outside.push({ file, reason: 'key or certificate file in an unrecognised format' });
  return { findings, outside };
}
