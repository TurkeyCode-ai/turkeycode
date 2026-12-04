/**
 * Manifest and lock file readers: which crypto-relevant libraries a project
 * declares, and the versions its lock files resolve them to.
 *
 * Only libraries on the curated list below are reported. The readers parse
 * each format's structure; they do not judge whether a library is used well.
 */

import { basename } from 'path';

export type Ecosystem = 'npm' | 'pip' | 'go' | 'maven' | 'gradle' | 'cargo' | 'nuget' | 'bundler';

export interface CryptoLibrary {
  name: string;
  /** Declared range (manifest) or resolved version (lock file); null when none is given. */
  version: string | null;
  /** 'lock' when the version comes from a lock file, so it is the one actually installed. */
  source: 'manifest' | 'lock';
}

export interface ManifestResult {
  file: string;
  ecosystem: Ecosystem;
  libraries: CryptoLibrary[];
}

/** Curated crypto library names per ecosystem. A trailing '*' matches a prefix. */
export const CRYPTO_LIBRARIES: Record<Ecosystem, string[]> = {
  npm: [
    'crypto-js', 'node-forge', 'jsonwebtoken', 'jose', 'jws', 'jwa', 'jwk-to-pem', 'jwks-rsa', 'bcrypt', 'bcryptjs', 'argon2',
    'tweetnacl', 'tweetnacl-util', 'libsodium-wrappers', 'libsodium-wrappers-sumo', 'sodium-native', 'elliptic', 'node-rsa',
    'jsrsasign', 'openpgp', '@noble/*', '@peculiar/*', 'pkijs', 'asn1.js', 'secp256k1', 'scrypt-js', 'hash.js', 'sha.js',
    'md5', 'blueimp-md5', 'js-md5', 'js-sha1', 'js-sha256', 'js-sha512', 'js-sha3', 'ssh2', 'selfsigned', 'pem', 'crypto-browserify',
    'browserify-sign', 'browserify-cipher', 'create-hash', 'create-hmac', 'pbkdf2', 'keypair', 'passport-jwt', 'express-jwt',
    'jwt-decode', 'njwt', 'paseto', 'otplib', 'speakeasy', 'mlkem', 'crystals-kyber', 'pqc-kyber', '@aws-crypto/*',
    '@aws-sdk/client-kms', '@google-cloud/kms', '@azure/keyvault-keys', 'node-jose', 'ursa', 'xml-crypto', 'saml2-js',
  ],
  pip: [
    'cryptography', 'pycryptodome', 'pycryptodomex', 'pycrypto', 'pyopenssl', 'pynacl', 'paramiko', 'pyjwt', 'python-jose',
    'jwcrypto', 'bcrypt', 'argon2-cffi', 'passlib', 'ecdsa', 'rsa', 'oscrypto', 'tlslite-ng', 'm2crypto', 'liboqs-python', 'oqs',
    'pqcrypto', 'kyber-py', 'google-cloud-kms', 'asn1crypto', 'authlib', 'itsdangerous', 'fernet', 'pyotp', 'gnupg',
    'python-gnupg', 'hashids', 'xmlsec', 'signxml', 'pysaml2', 'certifi', 'truststore', 'pyhanko',
  ],
  go: [
    'golang.org/x/crypto', 'github.com/cloudflare/circl', 'filippo.io/*', 'github.com/golang-jwt/*', 'github.com/dgrijalva/jwt-go',
    'github.com/lestrrat-go/jwx*', 'github.com/open-quantum-safe/*', 'github.com/go-jose/*', 'gopkg.in/square/go-jose*',
    'github.com/square/go-jose', 'github.com/ProtonMail/go-crypto', 'github.com/btcsuite/btcd/btcec*', 'github.com/decred/dcrd/dcrec/*',
    'github.com/minio/sha256-simd', 'github.com/zeebo/blake3', 'github.com/aead/*', 'github.com/pquerna/otp', 'go.step.sm/crypto',
    'github.com/smallstep/*', 'github.com/youmark/pkcs8', 'software.sslmate.com/src/go-pkcs12',
  ],
  maven: [
    'org.bouncycastle:*', 'com.nimbusds:nimbus-jose-jwt', 'io.jsonwebtoken:*', 'com.auth0:java-jwt', 'com.auth0:jwks-rsa',
    'org.conscrypt:*', 'com.google.crypto.tink:*', 'org.jasypt:*', 'commons-codec:commons-codec',
    'org.springframework.security:spring-security-crypto', 'org.openquantumsafe:*', 'org.bitbucket.b_c:jose4j',
    'com.amazonaws:aws-encryption-sdk-java', 'software.amazon.cryptography:*', 'com.goterl:lazysodium-java', 'org.mindrot:jbcrypt',
    'de.mkammerer:argon2-jvm', 'com.password4j:password4j', 'org.apache.santuario:xmlsec', 'com.github.mwiede:jsch', 'com.jcraft:jsch',
    'org.apache.sshd:*',
  ],
  // Gradle uses Maven coordinates.
  gradle: [],
  cargo: [
    'ring', 'rustls', 'rustls-webpki', 'webpki', 'openssl', 'openssl-sys', 'native-tls', 'rsa', 'ed25519-dalek', 'x25519-dalek',
    'curve25519-dalek', 'p256', 'p384', 'p521', 'k256', 'ecdsa', 'ed25519', 'sha1', 'sha2', 'sha3', 'md5', 'md-5', 'aes', 'aes-gcm',
    'aes-gcm-siv', 'chacha20poly1305', 'hmac', 'hkdf', 'pbkdf2', 'argon2', 'bcrypt', 'scrypt', 'blake2', 'blake3', 'pqcrypto*',
    'ml-kem', 'ml-dsa', 'slh-dsa', 'oqs', 'oqs-sys', 'jsonwebtoken', 'josekit', 'rcgen', 'x509-parser', 'x509-cert', 'sodiumoxide',
    'libsodium-sys', 'orion', 'aws-lc-rs', 'aws-lc-sys', 'boring', 'des', 'rc4', 'pkcs8', 'sequoia-openpgp', 'age',
  ],
  nuget: [
    'BouncyCastle', 'BouncyCastle.Cryptography', 'Portable.BouncyCastle', 'BouncyCastle.NetCore', 'System.Security.Cryptography.*',
    'System.IdentityModel.Tokens.Jwt', 'Microsoft.IdentityModel.Tokens', 'Microsoft.IdentityModel.JsonWebTokens', 'jose-jwt',
    'JWT', 'NSec.Cryptography', 'Sodium.Core', 'libsodium', 'BCrypt.Net-Next', 'BCrypt.Net-Core', 'Konscious.Security.Cryptography.Argon2',
    'Isopoh.Cryptography.Argon2', 'Azure.Security.KeyVault.Keys', 'Azure.Security.KeyVault.Certificates', 'AWSSDK.KeyManagementService',
    'SSH.NET', 'PgpCore', 'Microsoft.AspNetCore.DataProtection', 'Microsoft.AspNetCore.Cryptography.KeyDerivation',
  ],
  bundler: [
    'openssl', 'rbnacl', 'bcrypt', 'jwt', 'json-jwt', 'jose', 'ed25519', 'x25519', 'ecdsa', 'net-ssh', 'ruby-saml', 'rotp',
    'lockbox', 'attr_encrypted', 'scrypt', 'argon2', 'digest', 'xmlenc', 'gpgme', 'blind_index', 'symmetric-encryption',
  ],
};

function normalize(ecosystem: Ecosystem, name: string): string {
  if (ecosystem === 'pip') return name.toLowerCase().replace(/[-_.]+/g, '-');
  if (ecosystem === 'nuget') return name.toLowerCase();
  return name;
}

/** True when the package is on the curated crypto list for its ecosystem. */
export function isCryptoLibrary(ecosystem: Ecosystem, name: string): boolean {
  const eco = ecosystem === 'gradle' ? 'maven' : ecosystem;
  const n = normalize(eco, name);
  return CRYPTO_LIBRARIES[eco].some(entry => {
    const e = normalize(eco, entry);
    return e.endsWith('*') ? n.startsWith(e.slice(0, -1)) : n === e;
  });
}

function keep(ecosystem: Ecosystem, libs: CryptoLibrary[]): CryptoLibrary[] {
  const seen = new Set<string>();
  return libs.filter(l => {
    if (!isCryptoLibrary(ecosystem, l.name)) return false;
    const key = `${l.name}@${l.version ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '');

// ---------------------------------------------------------------- npm

function readPackageJson(text: string): CryptoLibrary[] {
  const pkg = JSON.parse(text) as Record<string, unknown>;
  const out: CryptoLibrary[] = [];
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = pkg[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, v] of Object.entries(deps as Record<string, unknown>)) {
      out.push({ name, version: typeof v === 'string' ? v : null, source: 'manifest' });
    }
  }
  return out;
}

function readPackageLock(text: string): CryptoLibrary[] {
  const lock = JSON.parse(text) as { packages?: Record<string, { version?: string }>; dependencies?: Record<string, { version?: string }> };
  const out: CryptoLibrary[] = [];
  if (lock.packages) {
    for (const [path, info] of Object.entries(lock.packages)) {
      const i = path.lastIndexOf('node_modules/');
      if (i < 0) continue;
      out.push({ name: path.slice(i + 'node_modules/'.length), version: info?.version ?? null, source: 'lock' });
    }
  } else if (lock.dependencies) {
    const walk = (deps: Record<string, { version?: string; dependencies?: Record<string, { version?: string }> }>) => {
      for (const [name, info] of Object.entries(deps)) {
        out.push({ name, version: info?.version ?? null, source: 'lock' });
        if (info?.dependencies) walk(info.dependencies as typeof deps);
      }
    };
    walk(lock.dependencies as Parameters<typeof walk>[0]);
  }
  return out;
}

// ---------------------------------------------------------------- pip / poetry

function splitPep508(spec: string): CryptoLibrary | null {
  const s = spec.split(';')[0].split('#')[0].trim();
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(.*)$/.exec(s);
  if (!m) return null;
  const version = m[2].trim().replace(/^\(|\)$/g, '').trim();
  return { name: m[1], version: version || null, source: 'manifest' };
}

function readRequirements(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const lib = splitPep508(line);
    if (lib) out.push(lib);
  }
  return out;
}

/** Splits TOML into [section] -> body lines. Enough for dependency tables; not a full TOML parser. */
function tomlSections(text: string): Array<{ name: string; lines: string[] }> {
  const sections: Array<{ name: string; lines: string[] }> = [{ name: '', lines: [] }];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '');
    const head = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*$/.exec(line);
    if (head) sections.push({ name: head[1], lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }
  return sections;
}

/** Strings of a TOML array value that starts on `key = [` (may span lines). */
function tomlArray(lines: string[], key: string): string[] {
  const body = lines.join('\n');
  const m = new RegExp(`^\\s*${key}\\s*=\\s*\\[`, 'm').exec(body);
  if (!m) return [];
  const out: string[] = [];
  let quote: string | null = null;
  let current = '';
  for (let i = m.index + m[0].length; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === '\\' && quote === '"') { current += body[++i] ?? ''; continue; }
      if (c === quote) { out.push(current); current = ''; quote = null; } else current += c;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#') { while (i < body.length && body[i] !== '\n') i++; }
    else if (c === ']') break;
  }
  return out;
}

/** `name = "1.0"` or `name = { version = "1.0", ... }` lines of a dependency table. */
function tomlDependencyTable(lines: string[]): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  for (const line of lines) {
    const m = /^\s*([A-Za-z0-9_.-]+|"[^"]+")\s*=\s*(.+?)\s*$/.exec(line);
    if (!m) continue;
    const name = unquote(m[1]);
    const value = m[2];
    let version: string | null = null;
    if (/^["']/.test(value)) version = unquote(value);
    else {
      const v = /\bversion\s*=\s*["']([^"']+)["']/.exec(value);
      if (v) version = v[1];
    }
    out.push({ name, version, source: 'manifest' });
  }
  return out;
}

function readPyproject(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  for (const s of tomlSections(text)) {
    if (s.name === 'project') {
      for (const spec of tomlArray(s.lines, 'dependencies')) {
        const lib = splitPep508(spec);
        if (lib) out.push(lib);
      }
    } else if (s.name === 'project.optional-dependencies' || s.name === 'dependency-groups') {
      for (const spec of s.lines.join('\n').matchAll(/"([^"]+)"|'([^']+)'/g)) {
        const lib = splitPep508(spec[1] ?? spec[2]);
        if (lib) out.push(lib);
      }
    } else if (/^tool\.poetry\.(?:dev-)?dependencies$|^tool\.poetry\.group\.[^.]+\.dependencies$/.test(s.name)) {
      out.push(...tomlDependencyTable(s.lines).filter(l => l.name.toLowerCase() !== 'python'));
    }
  }
  return out;
}

/** [[package]] tables with name and version (poetry.lock, Cargo.lock). */
function readTomlPackages(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  for (const s of tomlSections(text)) {
    if (s.name !== 'package') continue;
    const body = s.lines.join('\n');
    const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(body);
    const version = /^\s*version\s*=\s*"([^"]+)"/m.exec(body);
    if (name) out.push({ name: name[1], version: version ? version[1] : null, source: 'lock' });
  }
  return out;
}

// ---------------------------------------------------------------- Go

function readGoMod(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  let inBlock = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (/^require\s*\($/.test(line)) { inBlock = true; continue; }
    if (inBlock && line === ')') { inBlock = false; continue; }
    const m = inBlock ? /^(\S+)\s+(v\S+)/.exec(line) : /^require\s+(\S+)\s+(v\S+)/.exec(line);
    if (m) out.push({ name: m[1], version: m[2], source: 'manifest' });
  }
  return out;
}

function readGoSum(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\S+)\s+(v[^\s/]+)(\/go\.mod)?\s+h1:/.exec(line.trim());
    if (m) out.push({ name: m[1], version: m[2], source: 'lock' });
  }
  return out;
}

// ---------------------------------------------------------------- Maven / Gradle

function xmlTag(block: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(block);
  return m ? m[1] : null;
}

function readPom(text: string): CryptoLibrary[] {
  const xml = text.replace(/<!--[\s\S]*?-->/g, '');
  const props = new Map<string, string>();
  const propsBlock = /<properties>([\s\S]*?)<\/properties>/.exec(xml);
  if (propsBlock) {
    for (const m of propsBlock[1].matchAll(/<([A-Za-z0-9_.-]+)>\s*([^<]*?)\s*<\/\1>/g)) props.set(m[1], m[2]);
  }
  const out: CryptoLibrary[] = [];
  for (const m of xml.matchAll(/<(dependency|plugin)>([\s\S]*?)<\/\1>/g)) {
    const group = xmlTag(m[2], 'groupId');
    const artifact = xmlTag(m[2], 'artifactId');
    if (!group || !artifact) continue;
    let version = xmlTag(m[2], 'version');
    if (version) version = version.replace(/\$\{([^}]+)\}/g, (all, key: string) => props.get(key) ?? all);
    out.push({ name: `${group}:${artifact}`, version, source: 'manifest' });
  }
  return out;
}

function readGradle(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  for (const m of src.matchAll(/["']([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)(?::([^"'@:\s]+))?(?:@[a-z]+)?["']/g)) {
    out.push({ name: `${m[1]}:${m[2]}`, version: m[3] ?? null, source: 'manifest' });
  }
  for (const m of src.matchAll(/group\s*[:=]\s*["']([^"']+)["']\s*,\s*name\s*[:=]\s*["']([^"']+)["'](?:\s*,\s*version\s*[:=]\s*["']([^"']+)["'])?/g)) {
    out.push({ name: `${m[1]}:${m[2]}`, version: m[3] ?? null, source: 'manifest' });
  }
  return out;
}

// ---------------------------------------------------------------- Cargo

function readCargoToml(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  for (const s of tomlSections(text)) {
    if (/(^|\.)(dev-|build-)?dependencies$/.test(s.name)) out.push(...tomlDependencyTable(s.lines));
    const single = /(?:^|\.)(?:dev-|build-)?dependencies\.([A-Za-z0-9_-]+)$/.exec(s.name);
    if (single) {
      const v = /^\s*version\s*=\s*"([^"]+)"/m.exec(s.lines.join('\n'));
      out.push({ name: single[1], version: v ? v[1] : null, source: 'manifest' });
    }
  }
  return out;
}

// ---------------------------------------------------------------- NuGet

function readCsproj(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  const xml = text.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of xml.matchAll(/<PackageReference\b([^>]*?)(\/>|>([\s\S]*?)<\/PackageReference>)/g)) {
    const attrs = m[1];
    const name = /\bInclude\s*=\s*"([^"]+)"/.exec(attrs)?.[1];
    if (!name) continue;
    const version = /\bVersion\s*=\s*"([^"]+)"/.exec(attrs)?.[1] ?? (m[3] ? xmlTag(m[3], 'Version') : null) ?? null;
    out.push({ name, version, source: 'manifest' });
  }
  return out;
}

function readNugetLock(text: string): CryptoLibrary[] {
  const lock = JSON.parse(text) as { dependencies?: Record<string, Record<string, { resolved?: string }>> };
  const out: CryptoLibrary[] = [];
  for (const framework of Object.values(lock.dependencies ?? {})) {
    for (const [name, info] of Object.entries(framework ?? {})) {
      out.push({ name, version: info?.resolved ?? null, source: 'lock' });
    }
  }
  return out;
}

// ---------------------------------------------------------------- Bundler

function readGemfile(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*gem\s+["']([^"']+)["']((?:\s*,\s*["'][^"']*["'])*)/.exec(raw);
    if (!m) continue;
    const versions = [...m[2].matchAll(/["']([^"']*)["']/g)].map(x => x[1]);
    out.push({ name: m[1], version: versions.length ? versions.join(', ') : null, source: 'manifest' });
  }
  return out;
}

function readGemfileLock(text: string): CryptoLibrary[] {
  const out: CryptoLibrary[] = [];
  let inSpecs = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^  specs:\s*$/.test(line)) { inSpecs = true; continue; }
    if (!/^ {4}/.test(line)) { inSpecs = false; continue; }
    if (!inSpecs) continue;
    const m = /^ {4}([A-Za-z0-9_.-]+) \(([^)]+)\)\s*$/.exec(line);
    if (m) out.push({ name: m[1], version: m[2], source: 'lock' });
  }
  return out;
}

// ---------------------------------------------------------------- dispatch

interface Reader { ecosystem: Ecosystem; read: (text: string) => CryptoLibrary[] }

/** The reader for a file, by its name; null when it is not a manifest or lock file. */
export function manifestReader(file: string): Reader | null {
  const name = basename(file);
  const lower = name.toLowerCase();
  if (name === 'package.json') return { ecosystem: 'npm', read: readPackageJson };
  if (name === 'package-lock.json' || name === 'npm-shrinkwrap.json') return { ecosystem: 'npm', read: readPackageLock };
  if (/^requirements.*\.txt$/i.test(name) || /^requirements\/.*\.txt$/i.test(file)) return { ecosystem: 'pip', read: readRequirements };
  if (name === 'pyproject.toml') return { ecosystem: 'pip', read: readPyproject };
  if (name === 'poetry.lock') return { ecosystem: 'pip', read: readTomlPackages };
  if (name === 'go.mod') return { ecosystem: 'go', read: readGoMod };
  if (name === 'go.sum') return { ecosystem: 'go', read: readGoSum };
  if (name === 'pom.xml') return { ecosystem: 'maven', read: readPom };
  if (name === 'build.gradle' || name === 'build.gradle.kts') return { ecosystem: 'gradle', read: readGradle };
  if (name === 'Cargo.toml') return { ecosystem: 'cargo', read: readCargoToml };
  if (name === 'Cargo.lock') return { ecosystem: 'cargo', read: readTomlPackages };
  if (lower.endsWith('.csproj') || lower.endsWith('.fsproj') || lower.endsWith('.vbproj') || name === 'Directory.Packages.props') {
    return { ecosystem: 'nuget', read: readCsproj };
  }
  if (name === 'packages.lock.json') return { ecosystem: 'nuget', read: readNugetLock };
  if (name === 'Gemfile' || name === 'gems.rb') return { ecosystem: 'bundler', read: readGemfile };
  if (name === 'Gemfile.lock' || name === 'gems.locked') return { ecosystem: 'bundler', read: readGemfileLock };
  return null;
}

export function isManifestFile(file: string): boolean {
  return manifestReader(file) !== null;
}

/**
 * The crypto-relevant libraries one manifest or lock file declares. Throws
 * when the file is malformed, so the caller can list it as outside the scan.
 */
export function readManifest(file: string, text: string): ManifestResult | null {
  const reader = manifestReader(file);
  if (!reader) return null;
  return { file, ecosystem: reader.ecosystem, libraries: keep(reader.ecosystem, reader.read(text)) };
}
