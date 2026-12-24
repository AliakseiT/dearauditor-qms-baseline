"""The certificate shows what 21 CFR 11.50 asks for, and claims nothing the evidence does not have."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from pypdf import PdfReader

SCRIPT = Path(__file__).resolve().parents[1] / "generate_part11_title_page.py"
SIGNER = {
    "user_id": "alice",
    "signer_full_name": "Alice Example",
    "signer_role": "Quality Assurance Lead",
    "signer_job_title": "QA Lead",
    "meaning_of_signature": "Approved Quality Record",
    "timestamp": "2026-01-02T03:04:05Z",
}


def render(tmp_path: Path, signer: dict, **attestation: object) -> str:
    source = tmp_path / "signed_attestation.json"
    source.write_text(json.dumps({"part11_target_hash": "a" * 64, "signed_attestations": [signer], **attestation}))
    target = tmp_path / "certificate.pdf"
    subprocess.run([sys.executable, str(SCRIPT), "--attestation", str(source), "--output", str(target)], check=True)
    return " ".join(" ".join(page.extract_text() for page in PdfReader(target).pages).split())


def test_shows_name_role_meaning_time_method_and_key(tmp_path: Path) -> None:
    text = render(
        tmp_path,
        {**SIGNER, "attestation_id": "0123abcd", "auth_method": "QMS passkey", "service_signature": {"kid": "key-1"}, "attestation_payload": {"policy": "strict"}},
    )
    for expected in ("Alice Example", "@alice", "Quality Assurance Lead", "Approved Quality Record", "02 Jan 2026", "0123abcd", "QMS passkey, strict mode", "key-1"):
        assert expected in text


def test_older_evidence_has_no_method_or_key(tmp_path: Path) -> None:
    text = render(tmp_path, {**SIGNER, "attestation_sha256": "0123abcd"})
    assert "0123abcd" in text
    for claim in ("Signer Confirmed With", "Service Signing Key", "Signature Hash", "Sigstore", "cryptographically secure"):
        assert claim not in text
