// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

//! WebAssembly binding for the F5 BIG-IP query engine.
//!
//! Exposes a single entry point, [`run_query`], that the report's in-page
//! console calls: given a query expression, the loaded configs (as an ordered
//! `[[uri, text], …]` JSON array) and a render mode, it evaluates the query
//! entirely in the browser and returns the rendered output.
//!
//! The network-probe builtins are compiled out (`tcl-bigip-query` with
//! `default-features = false`), so this binary has no socket / TLS / x509
//! dependency — only the pure parse / project / evaluate / render pipeline.

use wasm_bindgen::prelude::*;

mod analyze;

use tcl_bigip_query::output;
use tcl_bigip_query::value::Value;
use tcl_bigip_query::{QueryOptions, run_query as engine_run_query};

/// Run a `f5-query` expression against the embedded configs.
///
/// * `expr` — the query expression.
/// * `sources_json` — an ordered JSON array of `[uri, text]` pairs.
/// * `mode` — an output mode (`json`, `auto`, `raw`, `paths`, `table`,
///   `table-lineart`, `scf`); empty defaults to `json`.
/// * `merge` — treat every config as one namespace (`--merge`).
///
/// Returns the rendered output string, or a `JsError` carrying the engine's
/// error message (parse error, evaluation error, unknown builtin — including
/// the probe builtins, which are absent from this build).
#[wasm_bindgen]
pub fn run_query(
    expr: &str,
    sources_json: &str,
    mode: &str,
    merge: bool,
) -> Result<String, JsError> {
    let sources: Vec<(String, String)> = serde_json::from_str(sources_json)
        .map_err(|e| JsError::new(&format!("invalid sources JSON: {e}")))?;

    let opts = QueryOptions {
        merge,
        ..QueryOptions::default()
    };
    let result =
        engine_run_query(expr, &sources, &opts).map_err(|e| JsError::new(&e.to_string()))?;

    if result.has_mutation {
        return Err(JsError::new(
            "mutating queries are not supported in the browser console (read-only)",
        ));
    }

    // Flatten every file's values into one stream, matching `f5 query`'s
    // multi-file output, then render in the requested mode.
    let flat: Vec<Value> = result
        .values_per_file
        .into_iter()
        .flat_map(|(_uri, vals)| vals)
        .collect();
    let mode = if mode.is_empty() { "json" } else { mode };
    output::render(&flat, mode).map_err(|e| JsError::new(&e.to_string()))
}

/// The engine version string (for the console's status line).
///
/// `tcl_version::VERSION`, not `CARGO_PKG_VERSION`: the workspace manifest
/// carries `0.1.0` and is never bumped (releases are tag-only), so the manifest
/// version would report `0.1.0` forever. `tcl-version` resolves the tag instead.
#[wasm_bindgen]
pub fn engine_version() -> String {
    tcl_version::VERSION.to_string()
}

/// Re-run cross-device architecture / topology detection for the in-report
/// architecture editor. `devices_json` is the model's `devices` array;
/// `manifest` is the topology DSL. Returns the `architecture` object as JSON.
#[wasm_bindgen]
pub fn build_architecture(devices_json: &str, manifest: &str) -> Result<String, JsError> {
    let devices: Vec<serde_json::Value> = serde_json::from_str(devices_json)
        .map_err(|e| JsError::new(&format!("invalid devices JSON: {e}")))?;
    let m = if manifest.trim().is_empty() {
        None
    } else {
        Some(manifest)
    };
    let arch = tcl_bigip_query::build_architecture(&devices, m);
    serde_json::to_string(&arch).map_err(|e| JsError::new(&e.to_string()))
}

/// The full f5-query manual (grammar + builtins + cookbook) for the console's
/// reference panel.
#[wasm_bindgen]
pub fn manual(_topic: &str) -> String {
    tcl_bigip_query::manual::format_manual()
}

/// Format an iRule / Tcl body and return **syntax-highlighted HTML** of the
/// result, ready to drop straight into the report's `<pre class="code tcl">`.
///
/// Uses the same Tcl formatter the LSP and `tcl` CLI use (the F5 iRules Style
/// Guide defaults) with the `f5-irules` command registry, then the shared
/// highlighter — so the report's Format button runs entirely client-side, no
/// server, keeping the report self-contained. The formatter is a pure,
/// idempotent function, so re-formatting already-formatted source is a no-op.
#[wasm_bindgen]
pub fn format_irule(source: &str) -> String {
    tcl_lexer::highlight_tcl_with_config(
        &analyze::format_irule_source(source),
        analyze::irules_file_config(),
    )
}

/// Analyse an iRule body with the full analyser (diagnostics + optimiser
/// suggestions, `f5-irules` dialect) and return a JSON object
/// `{ html, diagnostics, counts }` — the source re-highlighted with each
/// diagnostic range underlined inline (tooltip = code + message), plus the
/// structured finding list for a summary panel. Client-side, so the report's
/// inline-diagnostics toggle needs no server.
#[wasm_bindgen]
pub fn analyze_irule(source: &str) -> String {
    analyze::analyze_irule(source)
}
