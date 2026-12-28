# Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
# SPDX-License-Identifier: MIT

"""Tests for the native query-engine binding (`f5report._engine`)."""

from __future__ import annotations

import pathlib

import f5report
import pytest

DATA = pathlib.Path(__file__).resolve().parents[3] / "fixtures" / "report"
UCS1 = str(DATA / "lab-device-01.ucs")
CONF1 = str(DATA / "device-01.bigip.conf")


def test_version_exposed():
    assert f5report.__version__ == f5report._engine.__package_version__
    assert isinstance(f5report._engine.__version__, str)
    assert f5report.engine_version() == f5report._engine.__version__


def test_load_plain_conf():
    sources = f5report.load_paths([CONF1])
    assert len(sources) == 1
    uri, text = sources[0]
    assert uri == CONF1
    assert "ltm virtual" in text


def test_load_ucs_extracts_scf():
    sources = f5report.load_paths([UCS1])
    uri, text = sources[0]
    assert uri == UCS1
    # UCS is gzip-tar of /config; the reader flattens it to SCF text.
    assert "ltm virtual" in text
    assert "bigip-lab-01" in text  # hostname from the base-config member


def test_query_returns_native_objects():
    sources = f5report.load_paths([UCS1])
    rows = f5report.query(".ltm.virtual[] | {name:.name, dest:.destination}", sources)
    assert isinstance(rows, list)
    assert rows and isinstance(rows[0], dict)
    assert set(rows[0]) == {"name", "dest"}
    assert isinstance(rows[0]["name"], str)


def test_query_objectref_shape():
    sources = f5report.load_paths([UCS1])
    rows = f5report.query(".ltm.pool[]", sources)
    obj = rows[0]
    assert obj["kind"] == "ltm pool"
    assert obj["full-path"].startswith("/")
    assert isinstance(obj["fields"], dict)


def test_report_queries_preserve_observation_state():
    sources = [("checkout.conf", "ltm pool /Common/checkout {\n description ready\n}\n")]
    inventory = ".ltm.pool[]"
    status = '.ltm.pool[] | field_state(., "monitor")'
    results = f5report._engine.report_queries(sources, [inventory, status])
    row = results[inventory][0]
    assert row["full-path"] == "/Common/checkout"
    assert row["fields"]["description"] == "ready"
    assert row["fieldStates"]["monitor"] == results[status][0]
    assert "description" not in row["fieldStates"]


def test_referenced_by_graph():
    sources = f5report.load_paths([UCS1])
    # Every pool -> the objects that reference it (the engine's graph builtin).
    rows = f5report.query(".ltm.pool[] | {n:.name, by:referenced_by(.)}", sources)
    by_name = {r["n"]: r["by"] for r in rows}
    # app1_t80_pool is used by the 443 virtual in this config.
    assert any("app1_t443_vs" in v for v in by_name.get("app1_t80_pool", []))


def test_per_file_grouping():
    sources = f5report.load_paths([UCS1])
    grouped = f5report.query(".ltm.node[]", sources, per_file=True)
    assert isinstance(grouped, list)
    uri, values = grouped[0]
    assert uri == UCS1
    assert isinstance(values, list)


def test_merge_mode_crosses_files():
    # Two small, non-colliding configs merged into one namespace: `.ltm.pool[]`
    # then enumerates pools from both sources together.
    a = (
        "a.conf",
        "ltm pool /Common/pool_a {\n    members { /Common/n1:80 { address 10.0.0.1 } }\n}\n",
    )
    b = (
        "b.conf",
        "ltm pool /Common/pool_b {\n    members { /Common/n2:80 { address 10.0.0.2 } }\n}\n",
    )
    names = f5report.query(".ltm.pool[] | .name", [a, b], merge=True)
    assert sorted(names) == ["pool_a", "pool_b"]


def test_merge_refuses_colliding_identities():
    # Two configs defining the same object are refused (a safety property of the
    # engine, surfaced verbatim as a QueryError).
    a = ("a.conf", "ltm pool /Common/dup { }\n")
    b = ("b.conf", "ltm pool /Common/dup { }\n")
    with pytest.raises(f5report._engine.QueryError):
        f5report.query(".ltm.pool[]", [a, b], merge=True)


def test_unresolved_reference_is_none():
    sources = [
        (
            "virtual.conf",
            "ltm virtual /Common/app { pool /Common/missing_pool }\n",
        )
    ]
    rows = f5report.query(".ltm.virtual[] | .pool | .members", sources)
    assert rows == [None]


def test_bad_query_raises_queryerror():
    sources = f5report.load_paths([UCS1])
    with pytest.raises(f5report._engine.QueryError):
        f5report.query(".ltm.virtual[", sources)


def test_mutating_query_rejected():
    sources = f5report.load_paths([UCS1])
    with pytest.raises(f5report._engine.QueryError):
        f5report.query('.ltm.pool[] | .name = "x"', sources)


def test_sources_accept_dict():
    sources = dict(f5report.load_paths([CONF1]))
    rows = f5report.query("[.ltm.pool[]] | length", sources)
    assert rows[0] > 0
