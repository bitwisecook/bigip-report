// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

//! Standalone HTML BIG-IP estate report, built from the `f5-query` engine.
//!
//! This is the Rust port of the `f5report` generator (which remains as the
//! PyO3/Python demonstration of driving the query engine as a library). Given
//! one or more loaded `(uri, scf_text)` configs it produces the exact same
//! single-file, self-contained interactive HTML report — object tables, a
//! reference/orphan analysis, an SSL-certificate expiry inventory, an elkjs
//! topology explorer, a listener/flow simulator and an in-browser `f5-query`
//! console — with no server and no external assets.
//!
//! The heavy lifting (config parsing, object projection, the `referenced_by`
//! reference-graph walk) is done by [`f5q_query`]; this crate only shapes
//! that output into a model ([`collect_model`]) and renders it ([`build_report`]).

// This crate is a faithful, line-for-line port of the Python `f5report`
// generator; its shaping functions mirror the original's structure rather than
// being re-decomposed, and it maps the DSL's unbounded integers to `usize` for
// lengths / counts. These pedantic lints fight that fidelity for no real gain.
#![allow(
    clippy::too_many_lines,
    clippy::cast_possible_truncation,
    clippy::manual_let_else
)]

mod apm;
mod certs;
mod clock;
mod crypt;
pub mod enrich;
mod forensics;
mod graph;
mod highlight;
mod jutil;
mod lifecycle;
mod markdown;
mod model;
mod query;
mod render;
mod rule_findings;
mod secrets;
mod security;
mod services;
mod tls;

pub use highlight::highlight_advisory_json;
pub use tcl_lexer::highlight_tcl;

pub use certs::certificate_file_members;
/// Architecture / topology detection, hoisted into the query engine so the
/// report, the Python binding, and the console wasm all share it. Re-exported
/// here for compatibility.
pub use f5q_query::build_architecture;
/// The full f5-query manual (grammar + builtins + cookbook), re-exported so the
/// wasm builder / report can embed a reference panel.
pub use f5q_query::manual::format_manual;
pub use forensics::collect_forensics;
pub use lifecycle::{K5903_URL, bigip_release_lifecycle};
pub use markdown::render_markdown;
pub use model::{
    ENGINE_VERSION, GIT_DESCRIBE, GIT_HASH, VexOptions, collect_config_diagnostics,
    collect_estate_model, collect_gtm_rules, collect_iapp_diagnostic_evidence, collect_model,
    collect_model_full, collect_model_with_architecture, collect_model_with_certs,
    collect_model_with_vex, collect_report_diagnostics, engine_build_version,
};
pub use query::{Estate, LiveDevice, ReportError, Source};
pub use render::{RenderOptions, build_estate_report, build_report, build_report_with_vex};
pub use secrets::{collect_secrets, count_encrypted_secrets, decrypt_secrets};

/// Install the shipped surfaces, as the binary does, before a test's first registry read.
#[cfg(test)]
pub(crate) fn install_surfaces() {
    tcl_catalogue::install().expect("the surface set installs");
}
