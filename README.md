# BIG-IP report

Generate a self-contained HTML report from BIG-IP configurations and archives.
The Rust renderer, Python CLI, shared TypeScript front end, in-report query
console, and in-browser report generator are maintained here.

```sh
make setup
make assets
cargo run --locked -p bigip-report --features cli -- input.ucs -o report.html
```

## Install

On Linux (x86_64) and macOS (arm64), install the `bigip-report-gen` command from
the latest release. The installer checks the download against `SHA256SUMS` and
installs to `~/.local/bin`. Set `BIGIP_REPORT_PREFIX` to use another directory.

```sh
curl -fsSL https://github.com/bitwisecook/bigip-report/releases/latest/download/install.sh | sh
```

## Build from source

`make setup` fetches the published Tcl and F5Q tags. The F5Q tag pins the
configuration libraries and the standalone [archive reader](https://github.com/bitwisecook/bigip-archive-rs) used by every report target.

| Directory | Purpose |
| --- | --- |
| [`crates/bigip-report`](crates/bigip-report) | Shared Rust report renderer and `bigip-report-gen` CLI |
| [`bindings/python`](bindings/python) | `f5report` Python package and `f5-report` CLI |
| [`bindings/wasm`](bindings/wasm) | Browser report generator |
| [`bindings/query-wasm`](bindings/query-wasm) | In-report F5Q console |
| [`frontend`](frontend), [`templates`](templates), [`assets`](assets) | Shared UI source, HTML templates and bundled assets |
| [`fixtures`](fixtures) | Configuration archives shared by Rust and Python tests |

Use `make browser` to build the standalone browser generator. Its output is
`bindings/wasm/dist/index.html`. Use `make wheel` to produce the Python package
with maturin, and `make zipapp` to bundle it into `dist/f5-report.pyz` with
shiv. This repository owns the report CI, native CLI and browser downloads,
and Pages deployment.

## Report guides

- [APM policies](docs/apm-tab.md)
- [Profile defaults](docs/profile-defaults.md)
- [Security findings](docs/security-tab.md)

The report project uses the [MIT licence](LICENSE). Linked dependencies have
their own licences, including the AGPL-3.0-or-later licence for tcl-lsp.
