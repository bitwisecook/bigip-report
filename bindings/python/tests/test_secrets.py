# Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
# SPDX-License-Identifier: MIT

"""No value of a secret is in a report, unless the caller asks for it."""

from pathlib import Path

import pytest

from f5report.__main__ import main
from f5report.report import build_report, collect_model

CONF = Path(__file__).parents[3] / "crates/bigip-report/tests/fixtures/secrets.conf"
SOURCES = [("bigip.conf", CONF.read_text(encoding="utf-8"))]


def test_a_report_hides_every_secret():
    html = build_report(SOURCES, embed_console=False)
    assert "SENTINEL" not in html
    assert "This report holds secrets." not in html
    secrets = collect_model(SOURCES)["devices"][0]["secrets"]
    assert secrets
    assert all(secret["field"] and secret["value"] is None for secret in secrets)


def test_a_report_with_secrets_says_so():
    html = build_report(SOURCES, embed_console=False, show_secrets=True)
    assert "SENTINEL-monitor" in html
    assert "This report holds secrets." in html


@pytest.mark.parametrize("flag", [[], ["--show-secrets"]])
def test_the_command(flag, tmp_path):
    out = tmp_path / "model.json"
    assert main([str(CONF), "--json", "-o", str(out), *flag]) == 0
    assert ("SENTINEL-monitor" in out.read_text(encoding="utf-8")) == bool(flag)
