#!/usr/bin/env bash
# Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
# SPDX-License-Identifier: MIT

# Test the installer against a local release directory, without the network.

set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
release="$scratch/release"
mkdir -p "$release" "$scratch/stub"

fail() {
    echo "FAIL: $*" >&2
    exit 1
}

for triple in x86_64-unknown-linux-gnu aarch64-apple-darwin; do
    printf '#!/bin/sh\necho "bigip-report-gen test"\n' > "$release/bigip-report-gen-$triple"
done
sums() {
    (cd "$release" && if command -v sha256sum >/dev/null; then sha256sum bigip-*; else shasum -a 256 bigip-*; fi > SHA256SUMS)
}
sums
install_to() {
    BIGIP_REPORT_BASE_URL="file://$release" BIGIP_REPORT_PREFIX="$1" sh "$root/install.sh"
}

# The test runs on platforms without a release binary too.
printf '#!/bin/sh\ncase "$1" in -m) echo x86_64 ;; *) echo Linux ;; esac\n' > "$scratch/stub/uname"
chmod +x "$scratch/stub/uname"
PATH="$scratch/stub:$PATH"

install_to "$scratch/a b" >/dev/null
[[ $("$scratch/a b/bigip-report-gen" --version) == "bigip-report-gen test" ]] || fail "install"
[[ -z $(find "$scratch/a b" -name '.bigip-report.*') ]] || fail "scratch directory remains"

echo tampered >> "$release/bigip-report-gen-x86_64-unknown-linux-gnu"
if install_to "$scratch/tampered" 2>"$scratch/err"; then fail "a tampered binary was installed"; fi
grep -q 'checksum mismatch' "$scratch/err" || fail "mismatch message"
[[ ! -e "$scratch/tampered/bigip-report-gen" ]] || fail "a tampered binary remains"

: > "$release/SHA256SUMS"
if install_to "$scratch/unlisted" 2>"$scratch/err"; then fail "an unlisted binary was installed"; fi
grep -q 'does not list' "$scratch/err" || fail "unlisted message"

(
    export BIGIP_REPORT_INSTALLER_SOURCE_ONLY=1
    # shellcheck source=install.sh
    . "$root/install.sh"
    url=https://github.com/bitwisecook/bigip-report/releases
    [[ $(base_url) == "$url/latest/download" ]] || fail "latest URL"
    [[ $(BIGIP_REPORT_VERSION=v1.2.3 base_url) == "$url/download/v1.2.3" ]] || fail "tag URL"
    if triple_for Linux sparc64; then fail "unsupported platform"; fi
)
echo "installer tests passed"
