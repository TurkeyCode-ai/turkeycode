/**
 * The audit inventory: every file git tracks, sorted into what the audit can
 * read deterministically and what it cannot.
 *
 *   - manifests and lock files -> crypto-relevant libraries and versions
 *   - key and certificate files -> parsed with Node crypto (no key material)
 *   - candidate files           -> a wide text search for crypto APIs and
 *                                  imports; a locator only, it never classifies
 *   - secrets                   -> file, line, type, masked preview
 *   - outside the scan          -> binaries, archives, model weights, minified
 *                                  bundles, keystores, oversized files
 *
 * Reads the target only. inventory.json is written through the masker, and
 * never inside the target repository.
 */

import { execFileSync } from 'child_process';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, statSync } from 'fs';
import { basename, extname, join, resolve } from 'path';
import { isKeyFileName, KeyFinding, looksLikeKeyContent, OutsideScan, parseKeyFile } from './keys';
import { ManifestResult, readManifest, isManifestFile } from './manifests';
import { findSecrets, writeMasked } from './mask';
import { isInside } from './paths';

export const INVENTORY_FILE = 'inventory.json';
export const INVENTORY_SCHEMA_VERSION = 1;

/** Text files larger than this are listed as outside the scan rather than read. */
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
/** Hit lines recorded per candidate file (the count is always complete). */
export const MAX_HITS_PER_FILE = 50;

export interface CandidateHit {
  line: number;
  /** The matched term, lower-cased. Never the line's text, which may hold a secret. */
  term: string;
}

export interface CandidateFile {
  file: string;
  language: string;
  hitCount: number;
  hits: CandidateHit[];
}

export interface SecretLocation {
  file: string;
  line: number;
  type: string;
  masked: string;
}

export interface Inventory {
  schemaVersion: number;
  generatedAt: string;
  target: string;
  commit: string | null;
  fileCount: number;
  manifests: ManifestResult[];
  keys: KeyFinding[];
  candidates: CandidateFile[];
  secrets: SecretLocation[];
  outsideScan: OutsideScan[];
}

const ARCHIVE_EXT = new Set([
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz', '.zst', '.7z', '.rar', '.jar', '.war', '.ear', '.aar', '.apk',
  '.ipa', '.whl', '.egg', '.nupkg', '.gem', '.deb', '.rpm', '.dmg', '.iso', '.msi', '.crx', '.xpi', '.vsix',
]);
const MODEL_EXT = new Set([
  '.onnx', '.pt', '.pth', '.safetensors', '.gguf', '.ggml', '.h5', '.hdf5', '.pb', '.tflite', '.ckpt', '.pkl', '.joblib',
  '.mlmodel', '.npy', '.npz', '.caffemodel', '.params',
]);
const BINARY_EXT = new Set([
  '.exe', '.dll', '.so', '.dylib', '.a', '.lib', '.o', '.obj', '.class', '.pyc', '.pyo', '.wasm', '.bin', '.dat', '.db',
  '.sqlite', '.sqlite3', '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.tiff', '.psd', '.pdf', '.woff', '.woff2',
  '.ttf', '.otf', '.eot', '.mp3', '.mp4', '.wav', '.ogg', '.mov', '.avi', '.webm', '.flac',
]);
const LOCK_FILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'poetry.lock', 'Pipfile.lock',
  'go.sum', 'Cargo.lock', 'packages.lock.json', 'Gemfile.lock', 'composer.lock', 'uv.lock', 'gradle.lockfile',
]);

const LANGUAGES: Record<string, string> = {
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript', '.ts': 'typescript', '.tsx': 'typescript',
  '.mts': 'typescript', '.cts': 'typescript', '.py': 'python', '.go': 'go', '.java': 'java', '.kt': 'kotlin', '.kts': 'kotlin',
  '.scala': 'scala', '.groovy': 'groovy', '.cs': 'csharp', '.fs': 'fsharp', '.vb': 'vb', '.rb': 'ruby', '.rs': 'rust', '.php': 'php',
  '.c': 'c', '.h': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.m': 'objective-c', '.mm': 'objective-c',
  '.swift': 'swift', '.dart': 'dart', '.ex': 'elixir', '.exs': 'elixir', '.erl': 'erlang', '.clj': 'clojure', '.lua': 'lua',
  '.pl': 'perl', '.r': 'r', '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell', '.ps1': 'powershell', '.sql': 'sql',
  '.cob': 'cobol', '.cbl': 'cobol', '.yaml': 'yaml', '.yml': 'yaml', '.json': 'json', '.toml': 'toml', '.xml': 'xml',
  '.ini': 'config', '.conf': 'config', '.cfg': 'config', '.properties': 'config', '.env': 'config', '.tf': 'terraform',
  '.hcl': 'terraform', '.vue': 'vue', '.svelte': 'svelte', '.html': 'html', '.md': 'markdown', '.txt': 'text',
};

export function languageOf(file: string): string {
  const name = basename(file);
  if (name === 'Dockerfile' || name.startsWith('Dockerfile.')) return 'docker';
  if (name === 'Makefile') return 'make';
  return LANGUAGES[extname(file).toLowerCase()] ?? 'other';
}

/**
 * Wide, multi-language locator for cryptography: APIs, imports, algorithm
 * names, TLS settings. It is deliberately loose ("rsa" in rsa_total matches)
 * because it only says where to look; a reading session decides what a hit is.
 */
const CANDIDATE_TERMS = [
  // algorithm and primitive names
  'rsa', 'dsa', 'ecdsa', 'ecdh', 'ecdhe', 'ed25519', 'ed448', 'x25519', 'x448', 'curve25519', 'secp256k1', 'secp256r1', 'secp384r1',
  'prime256v1', 'p-256', 'p-384', 'p-521', 'diffie-?hellman', 'dhe', 'aes(?:-?\\d{3})?', 'des', '3des', 'des-?ede3?', 'triple-?des',
  'tripledes', 'rc2', 'rc4', 'arcfour', 'blowfish', 'chacha20', 'poly1305', 'salsa20', 'md4', 'md5', 'sha-?1', 'sha-?224',
  'sha-?256', 'sha-?384', 'sha-?512', 'sha3', 'blake2b?s?', 'blake3', 'hmac', 'pbkdf2', 'bcrypt', 'scrypt', 'argon2(?:id|i|d)?',
  'hkdf', 'gcm', 'cbc', 'ecb', 'ctr', 'oaep', 'pkcs#?1', 'pkcs#?8', 'pkcs#?12', 'pss', 'x\\.?509', 'kyber', 'ml-?kem', 'mlkem\\d*',
  'dilithium', 'ml-?dsa', 'sphincs\\+?', 'slh-?dsa', 'falcon', 'fn-?dsa', 'post-?quantum', 'pqc',
  // Node / browser
  'createhash', 'createhmac', 'createcipheriv?', 'createdecipheriv?', 'createsign', 'createverify', 'createecdh',
  'creatediffiehellman', 'generatekeypair(?:sync)?', 'generatekey(?:sync)?', 'publicencrypt', 'privatedecrypt', 'pbkdf2sync',
  'scryptsync', 'randombytes', 'webcrypto', 'crypto\\.subtle', 'subtle\\.(?:encrypt|decrypt|sign|verify|digest|generatekey|importkey|derivekey|derivebits)',
  "require\\(['\"](?:node:)?crypto['\"]\\)", "from ['\"](?:node:)?crypto['\"]", "from ['\"](?:node:)?tls['\"]", "require\\(['\"](?:node:)?tls['\"]\\)",
  'crypto-js', 'node-forge', 'jsonwebtoken', 'tweetnacl', 'libsodium', '@noble/\\w+', 'jose',
  // Python
  'hashlib', 'hmac\\.new', 'cryptography\\.\\w+', 'hazmat', 'from crypto\\b', 'cryptodome', 'pycryptodome', 'nacl', 'paramiko',
  'ssl\\.(?:create_default_context|sslcontext|protocol_\\w+|wrap_socket)', 'fernet', 'pyjwt', 'passlib',
  // Go
  'crypto/\\w+', 'golang\\.org/x/crypto', 'tls\\.config', 'minversion', 'maxversion', 'ciphersuites', 'curvepreferences',
  'insecureskipverify', 'tls\\.version\\w*', 'x509\\.\\w+',
  // Java / Kotlin / Scala
  'javax\\.crypto', 'java\\.security', 'messagedigest', 'cipher\\.getinstance', 'keypairgenerator', 'keygenerator', 'keyagreement',
  'signature\\.getinstance', 'secretkeyspec', 'secretkeyfactory', 'keystore', 'sslcontext', 'trustmanager', 'bouncycastle',
  'org\\.bouncycastle',
  // .NET
  'system\\.security\\.cryptography', 'rsacryptoserviceprovider', 'aesmanaged', 'aesgcm', 'ecdsacng', 'x509certificate2?',
  'sslprotocols', 'securityprotocoltype',
  // Rust / C / Ruby / PHP / generic
  'ring::\\w+', 'rustls', 'openssl', 'libressl', 'boringssl', 'evp_\\w+', 'ssl_ctx_\\w+', 'mbedtls', 'wolfssl', 'openssl::\\w+',
  'digest::\\w+', 'openssl_\\w+', 'sodium_\\w+', 'mcrypt_\\w+', 'password_hash',
  // TLS and certificates
  'tlsv1(?:\\.[0-3]|_[0-3])?', 'sslv[23]', 'ssl_?protocol', 'ssl_?ciphers', 'cipher_?suites?', 'certificate', 'begin [a-z ]*(?:private key|public key|certificate)',
  // tokens and signing
  'jwt', 'jwk', 'jws', 'jwe', 'hs256', 'rs256', 'es256', 'eddsa', 'pgp', 'gpg', 'kms', 'hsm', 'pkcs11',
];

const CANDIDATE_RE = new RegExp(`(?<![a-z0-9])(?:${CANDIDATE_TERMS.join('|')})(?![a-z0-9])`, 'gi');

/** Wide text search of one file's content: every line with a crypto term, by line number and term. */
export function searchCandidates(text: string): { hitCount: number; hits: CandidateHit[] } {
  const hits: CandidateHit[] = [];
  let hitCount = 0;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 4000) continue;
    CANDIDATE_RE.lastIndex = 0;
    const terms = new Set<string>();
    for (let m = CANDIDATE_RE.exec(line); m; m = CANDIDATE_RE.exec(line)) {
      terms.add(m[0].toLowerCase().slice(0, 48));
      if (m[0].length === 0) CANDIDATE_RE.lastIndex++;
    }
    for (const term of terms) {
      hitCount++;
      if (hits.length < MAX_HITS_PER_FILE) hits.push({ line: i + 1, term });
    }
  }
  return { hitCount, hits };
}

function readHead(path: string, bytes = 8192): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function isBinaryContent(head: Buffer): boolean {
  return head.includes(0);
}

/** Minified or bundled vendor code: by name, or a file whose lines are very long on average. */
function isMinified(file: string, text: string): boolean {
  const name = basename(file).toLowerCase();
  if (/\.min\.(js|mjs|cjs|css)$/.test(name) || /[.-]bundle\.(js|mjs)$/.test(name) || /\.(js|mjs|cjs)\.map$/.test(name)) return true;
  if (!/\.(js|mjs|cjs|css)$/.test(name)) return false;
  const lines = text.split('\n');
  return text.length > 5000 && text.length / lines.length > 500;
}

/** Why a file cannot be read as text by name alone, or null. */
export function outsideByName(file: string): string | null {
  const ext = extname(file).toLowerCase();
  const name = basename(file).toLowerCase();
  if (ARCHIVE_EXT.has(ext) || /\.tar\.(gz|bz2|xz|zst)$/.test(name)) return 'archive (contents not scanned)';
  if (MODEL_EXT.has(ext)) return 'model weights or serialized data (not scanned)';
  if (BINARY_EXT.has(ext)) return 'binary file (not scanned)';
  if (/\.min\.(js|mjs|cjs|css)$/.test(name) || /[.-]bundle\.(js|mjs)$/.test(name)) return 'minified or bundled vendor code (not scanned)';
  return null;
}

function git(target: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotepath=off', ...args], {
    cwd: target,
    encoding: 'utf-8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Never take index.lock or refresh the index: the target is read only.
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
}

/** Tracked files plus untracked files git does not ignore. */
export function listFiles(target: string): string[] {
  const out = git(target, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(out.split('\0').filter(Boolean))].sort();
}

export interface BuildInventoryOptions {
  /** Folder to write inventory.json into (must be outside the target). Omit to only return the inventory. */
  outDir?: string;
  now?: Date;
}

/**
 * Builds the inventory of a git repository. Reads only; when outDir is given,
 * writes outDir/inventory.json through the secret masker.
 */
export function buildInventory(target: string, options: BuildInventoryOptions = {}): Inventory {
  const root = resolve(target);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`Not a folder: ${target}`);
  if (options.outDir && isInside(options.outDir, root)) {
    throw new Error(`The audit output folder must be outside the audited repository: ${options.outDir}`);
  }
  let files: string[];
  try {
    files = listFiles(root);
  } catch (err) {
    throw new Error(`Not a git repository (git ls-files failed) at ${target}: ${(err as Error).message.split('\n')[0]}`);
  }
  let commit: string | null = null;
  try { commit = git(root, ['rev-parse', 'HEAD']).trim() || null; } catch { /* no commits yet */ }

  const now = options.now ?? new Date();
  const manifests: ManifestResult[] = [];
  const keys: KeyFinding[] = [];
  const candidates: CandidateFile[] = [];
  const secrets: SecretLocation[] = [];
  const outsideScan: OutsideScan[] = [];

  for (const file of files) {
    const abs = join(root, file);
    let st;
    try { st = lstatSync(abs); } catch { continue; /* listed but deleted from the working tree */ }
    if (st.isSymbolicLink()) { outsideScan.push({ file, reason: 'symbolic link (target not followed)' }); continue; }
    if (st.isDirectory()) { outsideScan.push({ file, reason: 'git submodule (separate repository, not scanned)' }); continue; }
    if (!st.isFile()) continue;

    if (isKeyFileName(file)) {
      const r = parseKeyFile(file, readFileSync(abs), now);
      keys.push(...r.findings);
      outsideScan.push(...r.outside);
      if (r.findings.some(f => f.kind === 'private-key')) {
        secrets.push({ file, line: 1, type: 'private key file', masked: '[private key: see keys for type and fingerprint]' });
      }
      continue;
    }
    const byName = outsideByName(file);
    if (byName) { outsideScan.push({ file, reason: byName }); continue; }
    if (st.size > MAX_TEXT_BYTES) { outsideScan.push({ file, reason: `larger than ${MAX_TEXT_BYTES / 1024 / 1024} MB (not scanned)` }); continue; }
    if (isBinaryContent(readHead(abs))) { outsideScan.push({ file, reason: 'binary file (not scanned)' }); continue; }

    const text = readFileSync(abs, 'utf-8');
    if (isMinified(file, text)) { outsideScan.push({ file, reason: 'minified or bundled vendor code (not scanned)' }); continue; }

    if (looksLikeKeyContent(text.slice(0, 200))) {
      const r = parseKeyFile(file, Buffer.from(text, 'utf-8'), now);
      keys.push(...r.findings);
      outsideScan.push(...r.outside);
    }

    for (const s of findSecrets(text)) secrets.push({ file, ...s });

    if (isManifestFile(file)) {
      try {
        const m = readManifest(file, text);
        if (m) manifests.push(m);
      } catch (err) {
        outsideScan.push({ file, reason: `manifest could not be parsed: ${(err as Error).message.split('\n')[0]}` });
      }
    }
    if (LOCK_FILES.has(basename(file))) continue;

    const { hitCount, hits } = searchCandidates(text);
    if (hitCount > 0) candidates.push({ file, language: languageOf(file), hitCount, hits });
  }

  const inventory: Inventory = {
    schemaVersion: INVENTORY_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    target: root,
    commit,
    fileCount: files.length,
    manifests,
    keys,
    candidates,
    secrets,
    outsideScan,
  };
  if (options.outDir) writeInventory(options.outDir, inventory);
  return inventory;
}

/** Writes outDir/inventory.json through the secret masker. Returns the path. */
export function writeInventory(outDir: string, inventory: Inventory): string {
  const path = join(outDir, INVENTORY_FILE);
  writeMasked(path, inventory);
  return path;
}
