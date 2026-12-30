#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Rebuild src/network/address.wasm from the address parser of the pinned tcl-lsp.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
rustc --edition=2024 --target wasm32-unknown-unknown --crate-type cdylib \
  -C opt-level=z -C lto -C panic=abort -C strip=symbols \
  network_wasm.rs -o src/network/address.wasm
