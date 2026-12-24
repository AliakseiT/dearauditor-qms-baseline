import importlib.util
from pathlib import Path

TOOL = Path(__file__).resolve().parents[2] / "tools" / "export_github_qms.py"
spec = importlib.util.spec_from_file_location("export_github_qms", TOOL)
export = importlib.util.module_from_spec(spec)
spec.loader.exec_module(export)


def test_a_draft_does_not_replace_the_published_release(monkeypatch):
    releases = [{"tag_name": "sig-pr1-r01", "id": 2, "draft": True}, {"tag_name": "sig-pr1-r01", "id": 1, "draft": False}]
    monkeypatch.setattr(export, "gh_api_json", lambda *args, **kwargs: releases)
    assert [release["id"] for release in export.published_releases("gh", "owner/repo")] == [1]
