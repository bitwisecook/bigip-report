#!/usr/bin/env bash
# Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
# SPDX-License-Identifier: MIT

# Build the BIG-IP report-generator WASM and assemble a single, self-contained
# hosting page (`dist/index.html`) that runs the whole pipeline in the browser —
# upload a UCS/SCF, get a standalone HTML report, entirely client-side.
#
# Requires: the rustup wasm32-unknown-unknown target, a WASM-capable C compiler
# (`make -C .deps/tcl-lsp ensure-rust-deps` provisions one), wasm-bindgen-cli (matching the
# wasm-bindgen crate version pinned in Cargo.toml), and python3 (for the byte-
# safe asset injection). Node, if present, is used to verify the module.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=../../.deps/tcl-lsp/scripts/dev/wasm-cc-env.sh
. "$here/../../.deps/tcl-lsp/scripts/dev/wasm-cc-env.sh"
dist="$here/dist"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
mkdir -p "$dist"

wasm_cc_prepare
echo "==> cargo build --locked --target wasm32-unknown-unknown --release"
( cd "$here" && cargo build --locked --target wasm32-unknown-unknown --release )
cargo_target_dir=${CARGO_TARGET_DIR:-$here/target}
case "$cargo_target_dir" in
    /*) ;;
    *) cargo_target_dir="$here/$cargo_target_dir" ;;
esac
wasm="$cargo_target_dir/wasm32-unknown-unknown/release/bigip_report_wasm.wasm"
test -f "$wasm" || {
    echo "built report WASM is missing from Cargo target directory: $wasm" >&2
    exit 1
}

echo "==> wasm-bindgen (no-modules)"
wasm-bindgen "$wasm" --out-dir "$out" --target no-modules --no-typescript

# Make the glue's script_src probe non-fatal.
#
# wasm-bindgen emits, at the top of `let wasm_bindgen = (function(){…})()`:
#
#     script_src = new URL(document.currentScript.src, location.href).toString();
#
# The glue is inlined, so `document.currentScript.src` is "" — and `new URL("",
# base)` THROWS when `base` is a blob: URL. This page IS the in-browser generator:
# it builds the report as a Blob and opens it, so `location.href` is
# `blob:https://bitwisecook.github.io/…` and the probe throws every time. (It is
# fine from https:// and file://, which is why it only bites the hosted app.)
#
# The `let` initialiser then never completes, trapping `wasm_bindgen` in the
# temporal dead zone — after which every `typeof wasm_bindgen` guard throws
# ReferenceError rather than returning "undefined", killing print.js, console.js
# and irule-format.js (no Print button, no Ctrl/Cmd-P, no query console).
#
# `script_src` only derives a default `_bg.wasm` path when the caller passes no
# module, and we always pass explicit bytes — so swallowing the failure is free.
echo "==> patching script_src probe (blob: URLs make new URL() throw)"
python3 - "$out"/*.js <<'PY'
import re, sys
pat = re.compile(
    r"(\s*)script_src = new URL\(document\.currentScript\.src, location\.href\)\.toString\(\);"
)
patched = 0
for p in sys.argv[1:]:
    s = open(p, encoding="utf-8").read()
    if not pat.search(s):
        continue
    s = pat.sub(
        lambda m: f"{m.group(1)}try {{ script_src = new URL(document.currentScript.src, location.href).toString(); }}"
                  f" catch (_) {{ script_src = undefined; }}  // blob: base throws; see build-wasm.sh",
        s, count=1,
    )
    open(p, "w", encoding="utf-8").write(s)
    patched += 1
if not patched:
    raise SystemExit("script_src probe not found — did wasm-bindgen change its glue?")
print(f"    patched {patched} glue file(s)")
PY

# wasm-opt is intentionally NOT run. On modern rustc layouts, binaryen rebinds
# the `__wbindgen_externrefs` export from the growable externref table onto the
# fixed-size funcref table, so `Table.grow` throws at runtime ("could not grow
# the table") and the page never initialises — the same regression that broke
# the compiler explorer. The raw wasm-bindgen output has the correct binding;
# gzipped it is within ~1% of the -Os output.
echo "==> verifying the externref table is growable"
if command -v node >/dev/null 2>&1; then
    node "$here/../../.deps/tcl-lsp/scripts/verify-wasm-externref.mjs" "$out/bigip_report_wasm_bg.wasm"
else
    echo "    note: node not found — skipping wasm growability check"
fi

echo "==> assembling single-file dist/index.html from the shared builder page"
# The builder page (styles + controller) is the shared front-end; this app just
# inlines the wasm generator behind it. `shared/dist/input.js` must be built
# first (`cd ../../frontend && npm run build`); CI builds it before this.
shared="$here/../../frontend"
# input.html is the shared builder-page template (canonical copy under the
# report-gen `templates/` dir — the same one build.mjs reads via `../templates`);
# input.css/input.js come from the front-end (src + built dist/).
python3 - \
    "$here/../../templates/input.html" "$shared/src/styles/input.css" \
    "$shared/dist/input.js" "$out/bigip_report_wasm.js" \
    "$out/bigip_report_wasm_bg.wasm" "$dist/index.html" "$here/../../assets" <<'PY'
import base64, os, sys
from datetime import datetime, timezone
tmpl_path, css_path, js_path, glue_path, wasm_path, out_path, assets_dir = sys.argv[1:8]
tmpl = open(tmpl_path, encoding="utf-8").read()
css = open(css_path, encoding="utf-8").read()
js = open(js_path, encoding="utf-8").read()
glue = open(glue_path, encoding="utf-8").read()
b64 = base64.b64encode(open(wasm_path, "rb").read()).decode("ascii")
payload = (
    '<script id="report-wasm" type="application/octet-stream">' + b64 + "</script>\n"
    "<script>" + glue + "</script>"
)
# The project marks, inlined as <svg> — the same asset files the report embeds.
LOGOS = {
    "__LOGO_F5Q__": "logo-f5q.svg",
    "__LOGO_TCL_LSP__": "logo-tcl-lsp.svg",
    "__LOGO_TCL_LSP_DARK__": "logo-tcl-lsp-dark.svg",
}
# Offline mode blocks all connections before the builder runs. Live mode
# starts with HTTPS only and adds a second policy for the selected BIG-IP
# origin before the first fetch. Generated reports keep their own no-egress CSP.
CSP = (
    "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; "
    "style-src 'unsafe-inline'; img-src data: blob:; connect-src https: http://127.0.0.1:*; "
    "base-uri 'none'; form-action 'none'"
)
offline_policy = """<script>
if (location.protocol !== "https:" || !new URLSearchParams(location.search).has("live")) {
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "connect-src 'none'";
  document.head.append(policy);
}
</script>"""
# str.replace is a literal replace (not regex), so backslashes/ampersands in the
# payload are safe.
tmpl = tmpl.replace("__RENDERED_AT__", datetime.now(timezone.utc).strftime("%Y-%b-%d %H:%M:%S UTC"))
tmpl = tmpl.replace("__CSP__", CSP)
tmpl = tmpl.replace("__STYLES__", offline_policy + "<style>" + css + "</style>")
tmpl = tmpl.replace("__WASM_PAYLOAD__", payload)
tmpl = tmpl.replace("__INPUT_JS__", "<script>" + js + "</script>")
for tok, name in LOGOS.items():
    mark = open(os.path.join(assets_dir, name), encoding="utf-8").read()
    tmpl = tmpl.replace(tok, mark)
for tok in ("__CSP__", "__STYLES__", "__WASM_PAYLOAD__", "__INPUT_JS__", *LOGOS):
    if tok in tmpl:
        raise SystemExit(f"placeholder {tok} substitution failed")
open(out_path, "w", encoding="utf-8").write(tmpl)
print(f"    wrote {out_path} ({len(tmpl)/1024/1024:.2f} MiB, wasm {len(b64)/1024/1024:.2f} MiB b64)")
PY

echo "==> done:"
ls -lh "$dist/index.html"
