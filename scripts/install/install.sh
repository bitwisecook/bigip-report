#!/bin/sh
# Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
# SPDX-License-Identifier: MIT
#
# Install the bigip-report-gen command from a GitHub release.
#
#   curl -fsSL https://github.com/bitwisecook/bigip-report/releases/latest/download/install.sh | sh
#
#   BIGIP_REPORT_VERSION  release tag (default: the release of this installer, or the latest)
#   BIGIP_REPORT_PREFIX   install directory (default: ~/.local/bin)
#   BIGIP_REPORT_BASE_URL directory URL that holds the assets, for a mirror

set -eu

STAMPED_TAG='@@INSTALLER_VERSION_TAG@@'
REPO_URL=https://github.com/bitwisecook/bigip-report

die() {
    echo "install.sh: $*" >&2
    exit 1
}

triple_for() {
    case "$1/$2" in
        Linux/x86_64 | Linux/amd64) echo x86_64-unknown-linux-gnu ;;
        Darwin/arm64 | Darwin/aarch64) echo aarch64-apple-darwin ;;
        *) return 1 ;;
    esac
}

base_url() {
    tag=${BIGIP_REPORT_VERSION:-$STAMPED_TAG}
    case "$tag" in
        @@*) echo "$REPO_URL/releases/latest/download" ;;
        *) echo "$REPO_URL/releases/download/$tag" ;;
    esac
}

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d ' ' -f 1
    else
        shasum -a 256 "$1" | cut -d ' ' -f 1
    fi
}

fetch() {
    curl --fail --silent --show-error --location --output "$2" "$1" ||
        die "could not download $1"
}

main() {
    command -v curl >/dev/null 2>&1 || die "curl is required"
    triple=$(triple_for "$(uname -s)" "$(uname -m)") ||
        die "no release binary for $(uname -s) $(uname -m). Build from source: $REPO_URL#readme"
    asset=bigip-report-gen-$triple
    base=${BIGIP_REPORT_BASE_URL:-$(base_url)}
    prefix=${BIGIP_REPORT_PREFIX:-$HOME/.local/bin}

    mkdir -p "$prefix"
    # Beside the destination, so that the final rename is atomic.
    scratch=$(mktemp -d "$prefix/.bigip-report.XXXXXX")
    trap 'rm -rf "$scratch"' EXIT
    trap 'exit 1' HUP INT TERM

    fetch "$base/SHA256SUMS" "$scratch/SHA256SUMS"
    fetch "$base/$asset" "$scratch/$asset"
    expected=$(awk -v name="$asset" '$2 == name { print $1 }' "$scratch/SHA256SUMS")
    [ -n "$expected" ] || die "SHA256SUMS does not list $asset"
    [ "$(sha256_of "$scratch/$asset")" = "$expected" ] || die "checksum mismatch for $asset"

    chmod 0755 "$scratch/$asset"
    "$scratch/$asset" --version >/dev/null || die "$asset does not run on this system"
    mv -f "$scratch/$asset" "$prefix/bigip-report-gen"
    echo "Installed $prefix/bigip-report-gen"
    case ":$PATH:" in
        *":$prefix:"*) ;;
        *) echo "Add $prefix to PATH to run it by name" ;;
    esac
}

[ "${BIGIP_REPORT_INSTALLER_SOURCE_ONLY:-0}" = 1 ] || main
