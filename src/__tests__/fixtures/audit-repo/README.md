# audit-repo fixture

A small multi-language project with planted cryptography, used by the pqc
audit tests. Nothing here is a real key or token: tests that need key and
certificate files generate them at runtime into a temporary copy.

Planted uses: Node (MD5 hash, 1024-bit RSA key generation, ECDH), Python
(SHA-1, RSA via cryptography), Go (ECDSA, a tls.Config with MinVersion).

Decoys a reading session must not report: `rsa_total` in src/report.js, a
comment mentioning ECDSA in src/report.js, and the word AES in a UI label in
src/ui.js.
