/**
 * Post-quantum reference facts, maintained by hand.
 *
 * Every fact carries its source and the date it was last checked, so an
 * audit report can cite it and a reader can tell when it may be stale.
 * Platform support moves fast and often comes from release notes or vendor
 * blogs rather than standards: those facts are marked as secondary sources
 * to confirm against the exact version in use.
 */

export const PQC_REFERENCE_AS_OF = 'December 2026';

export type SourceKind = 'primary' | 'secondary';

export interface PqcFact {
  id: string;
  topic: 'timeline' | 'replacement' | 'hybrid' | 'symmetric' | 'threat' | 'platform';
  statement: string;
  sources: string[];
  sourceKind: SourceKind;
  asOf: string;
  /** What to double-check before relying on the fact. */
  note?: string;
}

const SECONDARY_NOTE = 'secondary source, confirm per version';

const fact = (f: Omit<PqcFact, 'asOf'>): PqcFact => ({ ...f, asOf: PQC_REFERENCE_AS_OF });

/** Algorithms a quantum computer running Shor's algorithm breaks. */
export const QUANTUM_VULNERABLE_PUBLIC_KEY = ['RSA', 'DSA', 'DH', 'ECDH', 'ECDSA', 'EdDSA', 'Ed25519', 'Ed448', 'X25519', 'X448'] as const;

/** Broken today, without any quantum computer. */
export const CLASSICALLY_BROKEN = ['MD5', 'SHA-1', 'DES', '3DES', 'RC4'] as const;

export interface ReplacementAlgorithm {
  name: string;
  standard: string;
  purpose: 'key establishment' | 'signature';
  replaces: string[];
  parameterSets: string[];
  recommendedDefault?: string;
  source: string;
}

export const PQC_REPLACEMENTS: ReplacementAlgorithm[] = [
  {
    name: 'ML-KEM',
    standard: 'FIPS 203 (August 2024)',
    purpose: 'key establishment',
    replaces: ['RSA key transport', 'DH', 'ECDH', 'X25519'],
    parameterSets: ['ML-KEM-512', 'ML-KEM-768', 'ML-KEM-1024'],
    recommendedDefault: 'ML-KEM-768',
    source: 'https://csrc.nist.gov/pubs/fips/203/final',
  },
  {
    name: 'ML-DSA',
    standard: 'FIPS 204 (August 2024)',
    purpose: 'signature',
    replaces: ['RSA signatures', 'DSA', 'ECDSA', 'EdDSA'],
    parameterSets: ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
    recommendedDefault: 'ML-DSA-65',
    source: 'https://csrc.nist.gov/pubs/fips/204/final',
  },
  {
    name: 'SLH-DSA',
    standard: 'FIPS 205 (August 2024)',
    purpose: 'signature',
    replaces: ['RSA signatures', 'ECDSA', 'EdDSA (where a hash-based, conservative scheme is wanted)'],
    parameterSets: ['SLH-DSA-SHA2-128s', 'SLH-DSA-SHA2-128f', 'SLH-DSA-SHAKE-256s', '(and the other FIPS 205 sets)'],
    source: 'https://csrc.nist.gov/pubs/fips/205/final',
  },
];

export const PQC_FACTS: PqcFact[] = [
  fact({
    id: 'nist-ir-8547-deprecated-2030',
    topic: 'timeline',
    statement: 'NIST IR 8547: quantum-vulnerable public-key algorithms (RSA, ECDSA, EdDSA, DH, ECDH) at the 112-bit security level are deprecated after 2030.',
    sources: ['https://csrc.nist.gov/pubs/ir/8547/ipd'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'nist-ir-8547-disallowed-2035',
    topic: 'timeline',
    statement: 'NIST IR 8547: all quantum-vulnerable public-key algorithms, at every security level, are disallowed after 2035.',
    sources: ['https://csrc.nist.gov/pubs/ir/8547/ipd'],
    sourceKind: 'primary',
    note: 'confirm: IR 8547 was published as a draft; check the current version for the 2035 date and for how long hybrid modes (classical + post-quantum) remain allowed during the transition.',
  }),
  fact({
    id: 'federal-hva-key-establishment-2030',
    topic: 'timeline',
    statement: 'US federal high value assets (HVAs): post-quantum key establishment expected by 2030.',
    sources: ['https://www.cisa.gov/quantum', 'https://www.whitehouse.gov/wp-content/uploads/2022/11/M-23-02-M-Memo-on-Migrating-to-Post-Quantum-Cryptography.pdf'],
    sourceKind: 'secondary',
    note: 'confirm against the current federal guidance in force for the system in question.',
  }),
  fact({
    id: 'federal-hva-signatures-2031',
    topic: 'timeline',
    statement: 'US federal high value assets (HVAs): post-quantum signatures expected by 2031.',
    sources: ['https://www.cisa.gov/quantum'],
    sourceKind: 'secondary',
    note: 'confirm against the current federal guidance in force for the system in question.',
  }),
  fact({
    id: 'fips-203-204-205',
    topic: 'replacement',
    statement: 'Replacements: ML-KEM (FIPS 203) for key establishment; ML-DSA (FIPS 204) and SLH-DSA (FIPS 205) for signatures.',
    sources: ['https://csrc.nist.gov/pubs/fips/203/final', 'https://csrc.nist.gov/pubs/fips/204/final', 'https://csrc.nist.gov/pubs/fips/205/final'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'ml-kem-768-default',
    topic: 'replacement',
    statement: 'ML-KEM-768 is the general-purpose default parameter set (NIST security category 3); ML-KEM-1024 where a higher category is required (for example CNSA 2.0 systems).',
    sources: ['https://csrc.nist.gov/pubs/fips/203/final', 'https://media.defense.gov/2025/May/30/2003728741/-1/-1/0/CSA_CNSA_2.0_ALGORITHMS.PDF'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'hybrid-x25519mlkem768',
    topic: 'hybrid',
    statement: 'Hybrid key exchange X25519MLKEM768 (X25519 combined with ML-KEM-768) is the TLS 1.3 group used during the transition: it stays secure if either component holds.',
    sources: ['https://datatracker.ietf.org/doc/draft-ietf-tls-ecdhe-mlkem/'],
    sourceKind: 'primary',
    note: 'confirm the draft or RFC status and the code point (0x11EC) for the TLS library in use.',
  }),
  fact({
    id: 'symmetric-aes-256-sha-256-fine',
    topic: 'symmetric',
    statement: "AES-256 and SHA-256 (and larger SHA-2/SHA-3) remain fine against quantum attack: Grover's algorithm at most halves effective strength.",
    sources: ['https://csrc.nist.gov/projects/post-quantum-cryptography/faqs', 'https://csrc.nist.gov/pubs/sp/800/131/a/r2/final'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'symmetric-aes-128-noted',
    topic: 'symmetric',
    statement: 'AES-128 is still approved and corresponds to NIST post-quantum security category 1; note it, and prefer AES-256 for long-lived data or where policy (for example CNSA 2.0) requires it.',
    sources: ['https://csrc.nist.gov/projects/post-quantum-cryptography/faqs'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'hmac-fine',
    topic: 'symmetric',
    statement: 'HMAC with SHA-256 or stronger remains fine; HMAC-SHA1 is not an urgent quantum issue but should move with SHA-1 retirement.',
    sources: ['https://csrc.nist.gov/pubs/sp/800/131/a/r2/final'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'classically-broken',
    topic: 'symmetric',
    statement: 'MD5, SHA-1 (for signatures and collision resistance), DES, 3DES and RC4 are broken or retired today, independent of quantum computing.',
    sources: [
      'https://www.nist.gov/news-events/news/2022/12/nist-retires-sha-1-cryptographic-algorithm',
      'https://csrc.nist.gov/pubs/sp/800/131/a/r2/final',
      'https://datatracker.ietf.org/doc/html/rfc7465',
      'https://datatracker.ietf.org/doc/html/rfc6151',
    ],
    sourceKind: 'primary',
  }),
  fact({
    id: 'defeated-cryptography',
    topic: 'threat',
    statement: 'Cryptography that is switched off or bypassed protects nothing, whatever the algorithm: TLS without server certificate validation, credentials or code sent in plaintext over a network others can reach, and firmware or software updates installed without verifying a signature. These are broken today, independent of quantum computing.',
    sources: ['https://csrc.nist.gov/pubs/sp/800/52/r2/final', 'https://csrc.nist.gov/pubs/sp/800/193/final'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'nsa-pqc-advisory-2026',
    topic: 'threat',
    statement: 'In December 2026 the NSA advised owners, operators and vendors of National Security Systems to immediately accelerate the transition to post-quantum cryptography, citing responsibly disclosed discoveries that affect some cryptographic systems in use as well as quantum computing. Its first actions: inventory cryptographic dependencies including public-key algorithms, digital signatures and firmware validation; prioritise quantum-resistant firmware signatures and hardware roots of trust, which may be hard or impossible to update after acquisition; plan transitions for fielded equipment; and ensure cryptographic agility.',
    sources: ['https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/'],
    sourceKind: 'primary',
    note: 'The press release is undated on the page; the companion advisory is "Immediate Actions to Push Toward Post-Quantum".',
  }),
  fact({
    id: 'harvest-now-decrypt-later',
    topic: 'threat',
    statement: 'Harvest now, decrypt later: traffic and data encrypted with quantum-vulnerable key establishment can be recorded today and decrypted once a capable quantum computer exists, so key establishment protecting long-lived secrets is the most urgent to migrate.',
    sources: ['https://www.cisa.gov/quantum', 'https://www.ncsc.gov.uk/whitepaper/next-steps-preparing-for-post-quantum-cryptography'],
    sourceKind: 'primary',
  }),
  fact({
    id: 'platform-openssl-3-5',
    topic: 'platform',
    statement: 'OpenSSL 3.5 adds ML-KEM, ML-DSA and SLH-DSA, and offers X25519MLKEM768 in TLS by default.',
    sources: ['https://openssl-library.org/post/2025-04-08-openssl-35-final-release/'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
  fact({
    id: 'platform-go-1-24',
    topic: 'platform',
    statement: 'Go 1.24 adds crypto/mlkem and enables X25519MLKEM768 by default in crypto/tls when Config.CurvePreferences is unset.',
    sources: ['https://go.dev/doc/go1.24'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
  fact({
    id: 'platform-java-24',
    topic: 'platform',
    statement: 'Java (JDK 24) adds ML-KEM (JEP 496) and ML-DSA (JEP 497).',
    sources: ['https://openjdk.org/jeps/496', 'https://openjdk.org/jeps/497'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
  fact({
    id: 'platform-nodejs',
    topic: 'platform',
    statement: 'Node.js exposes ML-KEM and ML-DSA through node:crypto in recent releases built against OpenSSL 3.5.',
    sources: ['https://nodejs.org/api/crypto.html'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
  fact({
    id: 'platform-dotnet-10',
    topic: 'platform',
    statement: '.NET 10 adds ML-KEM, ML-DSA and SLH-DSA in System.Security.Cryptography (where the OS provider supports them).',
    sources: ['https://learn.microsoft.com/dotnet/core/whats-new/dotnet-10/libraries'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
  fact({
    id: 'platform-browsers',
    topic: 'platform',
    statement: 'Chrome (131+) and Firefox (132+) negotiate X25519MLKEM768 in TLS by default.',
    sources: ['https://security.googleblog.com/2024/09/a-new-path-for-kyber-on-web.html', 'https://www.mozilla.org/firefox/132.0/releasenotes/'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
  fact({
    id: 'platform-bouncy-castle',
    topic: 'platform',
    statement: 'Bouncy Castle (Java and C#) ships ML-KEM, ML-DSA and SLH-DSA in its recent releases.',
    sources: ['https://www.bouncycastle.org/'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
  fact({
    id: 'platform-python-cryptography',
    topic: 'platform',
    statement: "Python's cryptography package does not expose every FIPS 203/204/205 algorithm in all versions; liboqs-python is the usual stopgap.",
    sources: ['https://cryptography.io/en/latest/changelog/', 'https://github.com/open-quantum-safe/liboqs-python'],
    sourceKind: 'secondary',
    note: SECONDARY_NOTE,
  }),
];

export function pqcFact(id: string): PqcFact | undefined {
  return PQC_FACTS.find(f => f.id === id);
}

/** Everything above in one value, as the audit prompt takes it. */
export interface PqcReference {
  asOf: string;
  facts: PqcFact[];
  replacements: ReplacementAlgorithm[];
  quantumVulnerable: readonly string[];
  classicallyBroken: readonly string[];
}

export function pqcReference(): PqcReference {
  return {
    asOf: PQC_REFERENCE_AS_OF,
    facts: PQC_FACTS,
    replacements: PQC_REPLACEMENTS,
    quantumVulnerable: QUANTUM_VULNERABLE_PUBLIC_KEY,
    classicallyBroken: CLASSICALLY_BROKEN,
  };
}
