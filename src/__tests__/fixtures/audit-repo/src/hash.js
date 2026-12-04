const crypto = require('crypto');

// Checksums for uploaded files.
function checksum(buffer) {
  return crypto.createHash('md5').update(buffer).digest('hex');
}

// Signing keys for the legacy partner API.
function partnerKeys() {
  return crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
}

// Session key agreement with the device.
function deviceSecret(devicePublicKey) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return ecdh.computeSecret(devicePublicKey);
}

module.exports = { checksum, partnerKeys, deviceSecret };
