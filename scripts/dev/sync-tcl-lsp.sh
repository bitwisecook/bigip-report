#!/usr/bin/env bash
# Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
# SPDX-License-Identifier: MIT

set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
tag=$(<"$root/tcl-lsp.rev")
if [[ ! "$tag" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]; then
    echo "Expected a tcl-lsp tag in tcl-lsp.rev" >&2
    exit 1
fi

ref="refs/tags/$tag"
destination="$root/.deps/tcl-lsp"
upstream=https://github.com/bitwisecook/tcl-lsp.git
if [[ ! -e "$destination" ]]; then
    mkdir -p "$root/.deps"
    scratch=$(mktemp -d "$root/.deps/tcl-lsp.XXXXXX")
    trap 'rm -rf "$scratch"' EXIT
    git clone --quiet --depth 1 --branch "$tag" --no-checkout "$upstream" "$scratch"
    git -C "$scratch" checkout --quiet --detach "$ref^{commit}"
    mv "$scratch" "$destination"
else
    if [[ "$(git -C "$destination" config --local --get remote.origin.url)" != "$upstream" ]]; then
        echo "Move the existing path before fetching tcl-lsp: $destination" >&2
        exit 1
    fi
    changes=$(git -C "$destination" status --porcelain)
    if [[ -n "$changes" ]]; then
        echo "Preserve your changes in $destination before updating the pin" >&2
        exit 1
    fi
    if ! git -C "$destination" rev-parse --verify --quiet "$ref^{commit}" >/dev/null; then
        git -C "$destination" fetch --quiet --depth 1 origin "$ref:$ref"
    fi
    revision=$(git -C "$destination" rev-parse --verify "$ref^{commit}")
    if [[ "$(git -C "$destination" rev-parse HEAD)" != "$revision" ]]; then
        git -C "$destination" checkout --quiet --detach "$revision"
    fi
fi

bash "$destination/scripts/dev/sync-bigip-control-rs.sh"
