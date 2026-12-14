#!/usr/bin/env bash
# Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
# SPDX-License-Identifier: MIT

set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
revision=$(<"$root/tcl-lsp.rev")
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ ]]; then
    echo "Expected a full tcl-lsp commit ID in tcl-lsp.rev" >&2
    exit 1
fi

destination="$root/.deps/tcl-lsp"
upstream=https://github.com/bitwisecook/tcl-lsp.git
if [[ ! -e "$destination" ]]; then
    mkdir -p "$root/.deps"
    scratch=$(mktemp -d "$root/.deps/tcl-lsp.XXXXXX")
    trap 'rm -rf "$scratch"' EXIT
    git init --quiet --object-format=sha1 "$scratch"
    git -C "$scratch" remote add origin "$upstream"
    git -C "$scratch" fetch --quiet --depth=1 origin "$revision"
    git -C "$scratch" checkout --quiet --detach "$revision"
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
    if [[ "$(git -C "$destination" rev-parse HEAD)" != "$revision" ]]; then
        if ! git -C "$destination" cat-file -e "$revision^{commit}" 2>/dev/null; then
            git -C "$destination" fetch --quiet --depth=1 origin "$revision"
        fi
        git -C "$destination" checkout --quiet --detach "$revision"
    fi
fi

bash "$destination/scripts/dev/sync-bigip-control-rs.sh"
