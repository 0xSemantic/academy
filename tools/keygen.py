#!/usr/bin/env python3
"""Create the Ed25519 certificate signing keypair.

Prints the base64 PRIVATE key once: store it as the GitHub secret CERT_SIGNING_KEY and nowhere else.
Writes the PUBLIC key to static/certs_pubkey.js (commit that file and rebuild).
Usage: python3 tools/keygen.py [--pubkey-out PATH]"""
import argparse, base64, os
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ap = argparse.ArgumentParser()
ap.add_argument("--pubkey-out", default=os.path.join(ROOT, "static", "certs_pubkey.js"))
a = ap.parse_args()
k = Ed25519PrivateKey.generate()
priv = k.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
pub = k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
with open(a.pubkey_out, "w") as f:
    f.write("/* Ed25519 public key that verifies Semantic Academy certificates (written by tools/keygen.py). */\n")
    f.write(f'window.ACADEMY_CERT_PUBKEY = "{base64.b64encode(pub).decode()}";\n')
print("Public key written to", a.pubkey_out)
print("PRIVATE KEY (put this in the GitHub secret CERT_SIGNING_KEY, then clear your terminal):")
print(base64.b64encode(priv).decode())
