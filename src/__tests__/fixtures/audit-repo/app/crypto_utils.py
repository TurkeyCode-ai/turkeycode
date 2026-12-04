import hashlib

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa


def fingerprint(data: bytes) -> str:
    return hashlib.sha1(data).hexdigest()


def make_signing_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def sign(key, message: bytes) -> bytes:
    return key.sign(message, padding.PKCS1v15(), hashes.SHA256())
