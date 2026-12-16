# BIG-IP report

Generate a self-contained HTML report from BIG-IP configurations and archives.
The Rust renderer, Python CLI, shared TypeScript front end, in-report query
console, and in-browser report generator are maintained here.

```sh
make setup
make assets
cargo run --locked -p bigip-report-gen-rust --features cli -- input.ucs -o report.html
```

`make setup` fetches the pinned [tcl-lsp](https://github.com/bitwisecook/tcl-lsp)
checkout and the library revisions it selects. The native, Python and browser
builds use Tcl analysis from tcl-lsp, the query engine from
[f5q-rs](https://github.com/bitwisecook/f5q-rs), configuration analysis from [bigip-conf-rs](https://github.com/bitwisecook/bigip-conf-rs), and archive reading from [bigip-conf-tree-rs](https://github.com/bitwisecook/bigip-conf-tree-rs).

Use `make browser` to build the standalone browser generator. Its output is
`report/wasm/dist/index.html`. Use `make wheel` to produce the Python package
with maturin, and `make zipapp` to bundle it into `dist/f5-report.pyz` with
shiv. This repository owns the report CI, native CLI and browser downloads,
and Pages deployment.

## Report guides

- [APM policies](docs/apm-tab.md)
- [Profile defaults](docs/profile-defaults.md)
- [Security findings](docs/security-tab.md)

The report project uses the [MIT licence](LICENSE). Linked dependencies have
their own licences, including the AGPL-3.0-or-later licence for tcl-lsp.
