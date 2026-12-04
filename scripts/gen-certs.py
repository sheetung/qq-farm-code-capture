"""Generate the local MITM certificate used by the QQ Farm code capture plugin.

Repository policy: private keys are never committed. Run this once before using
the plugin:

    pip install cryptography
    python scripts/gen-certs.py

It writes ca.key / ca.crt / leaf.key / leaf.crt into ../certs (relative to this
script). The CA is per-user and only trusted after the plugin installs it, which
it removes again after a capture.
"""

import datetime
import os

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "certs")
OUT = os.path.abspath(OUT)
os.makedirs(OUT, exist_ok=True)
now = datetime.datetime.now(datetime.timezone.utc)


def dump_key(key, path):
    with open(path, "wb") as f:
        f.write(
            key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            )
        )


ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "QQFarmCodeCapture Root CA")])
ca_cert = (
    x509.CertificateBuilder()
    .subject_name(ca_name)
    .issuer_name(ca_name)
    .public_key(ca_key.public_key())
    .serial_number(x509.random_serial_number())
    .not_valid_before(now - datetime.timedelta(days=1))
    .not_valid_after(now + datetime.timedelta(days=3650))
    .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
    .add_extension(
        x509.KeyUsage(
            digital_signature=True, content_commitment=False, key_encipherment=False,
            data_encipherment=False, key_agreement=False, key_cert_sign=True, crl_sign=True,
            encipher_only=False, decipher_only=False,
        ),
        critical=True,
    )
    .sign(ca_key, hashes.SHA256())
)

leaf_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
leaf_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "gate-obt.nqf.qq.com")])
san = x509.SubjectAlternativeName([
    x509.DNSName("gate-obt.nqf.qq.com"),
    x509.DNSName("*.nqf.qq.com"),
    x509.DNSName("nqf.qq.com"),
])
leaf_cert = (
    x509.CertificateBuilder()
    .subject_name(leaf_name)
    .issuer_name(ca_name)
    .public_key(leaf_key.public_key())
    .serial_number(x509.random_serial_number())
    .not_valid_before(now - datetime.timedelta(days=1))
    .not_valid_after(now + datetime.timedelta(days=730))
    .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
    .add_extension(san, critical=False)
    .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
    .add_extension(
        x509.KeyUsage(
            digital_signature=True, content_commitment=False, key_encipherment=True,
            data_encipherment=False, key_agreement=False, key_cert_sign=False, crl_sign=False,
            encipher_only=False, decipher_only=False,
        ),
        critical=True,
    )
    .sign(ca_key, hashes.SHA256())
)

dump_key(ca_key, os.path.join(OUT, "ca.key"))
with open(os.path.join(OUT, "ca.crt"), "wb") as f:
    f.write(ca_cert.public_bytes(serialization.Encoding.PEM))
dump_key(leaf_key, os.path.join(OUT, "leaf.key"))
with open(os.path.join(OUT, "leaf.crt"), "wb") as f:
    f.write(leaf_cert.public_bytes(serialization.Encoding.PEM))

print("Wrote certificates to", OUT)
