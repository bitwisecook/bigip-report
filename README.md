# BIG-IP report

Generate a self-contained HTML report from BIG-IP configurations and archives.
The Rust renderer, Python CLI, shared TypeScript front end, in-report query
console, and in-browser report generator are maintained here.

[Try the browser generator or view the example report](https://bitwisecook.github.io/bigip-report/).

## Install

On Linux (x86_64) and macOS (arm64), install the `bigip-report-gen` command from
the latest release. The installer checks the download against `SHA256SUMS` and
installs to `~/.local/bin`. Set `BIGIP_REPORT_PREFIX` to use another directory.

```sh
# Download the newest release, make sure that it is complete, and install it.
curl -fsSL https://github.com/bitwisecook/bigip-report/releases/latest/download/install.sh | sh
```

## Make a report

The input can be a UCS, a QKView, an SCF or a `bigip.conf`. It can also be a
device, or an estate file that names many devices. The report only reads from a
device, and it never contains the password that you give for the device.

```sh
# Make a report from a UCS backup. The command changes nothing else.
bigip-report-gen backup.ucs -o backup.html

# Type the password of the devices. The command line does not show it.
read -rs F5_PASSWORD && export F5_PASSWORD

# Make a report of one device. The command uses iControl REST first.
# It reads with tmsh what REST does not give.
bigip-report-gen bigip://admin@192.0.2.1 -o device.html

# Make one report of each device in an estate file.
# If a device does not answer, the report names it and shows the other devices.
bigip-report-gen estate:site.estate -o estate.html
```

Use the [SDK estate definition](https://github.com/bitwisecook/bigip-control-rs/blob/main/docs/guides/estate.md)
for `estate:` inputs. The report uses its device names, tiers, declared links
and service providers. It identifies device reads that failed and shows the
results from the remaining sources.

The report does not hold the value of a password, a key or an SNMP community. In
its place is `<REDACTED>`, and the Secrets tab lists the objects that have one.
A secret without a name, for example in the text of an iRule, stays in the report.

```sh
# Make a report with the values, for example to find the passphrase of a key.
# The top of the report says that it holds secrets. Do not send it to others.
bigip-report-gen backup.ucs --f5mku-file master.key --show-secrets -o private.html
```

The report names the parts of a device that it cannot read. A live device does
not give the private keys, so only an archive shows if a certificate and a key
match. [How the F5 tools name and open their sources](https://github.com/bitwisecook/f5q-rs/blob/main/docs/design/f5/f5-sources.md)
describes the estate file and the credentials.

## Use the SDK estate definition

Start the file with `estate NAME`. Report reads the BIG-IP Control estate DSL with the shared SDK parser.
Use declarations that the report can resolve without host functions. The browser editor previews the topology and reports
invalid declarations. Export its `.tcl` file and pass it to the browser
builder, `bigip-report-gen`, or the Python CLI:

```sh
bigip-report-gen --manifest estate.tcl edge.ucs core.ucs -o report.html
f5-report --manifest estate.tcl edge.ucs core.ucs -o report.html
```

Use `estate:FILE` with `bigip-report-gen` when the definition also selects the
live devices or archives to read. Use `--manifest` when the sources are already
named on the command line. In a saved file, `report-source` is an optional device
label for matching an archive whose filename differs from its BIG-IP hostname.

Use `zone`, `network`, `interface`, `dns-zone` and `provider` to describe the
estate. A network label `report-cidr-name` supplies an address label in the
report. The `report/service-map`, `report/nat-map` and `report/dns-zone-file`
custom items name optional input files. The editor displays these references.
Apply uses the observations already in the report. Provider declarations describe
placement and consumers. Registration, allocation and authentication policy execution
run through the SDK’s host and adaptor APIs. Existing report manifests still open.

## Build from source

```sh
# Get the libraries that the report uses.
make setup

# Build the styles and the scripts that go into the report.
make assets

# Read a UCS backup and write one HTML file. The command changes nothing else.
cargo run --locked -p bigip-report --features cli -- input.ucs -o report.html
```

`make setup` fetches the revisions in this repository's `.rev` files.
F5Q and the report share [the typed configuration tree](https://github.com/bitwisecook/bigip-conf-tree-rs)
and the [archive reader](https://github.com/bitwisecook/bigip-archive-rs).
The report uses the [SDK estate](https://github.com/bitwisecook/bigip-control-rs)
for device and service topology. It uses one F5Q read-only session per source
for inventory and references. In the topology drawer, open **Configuration
field states** to see fields that are defaulted, unread, absent or unset.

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

## Live BIG-IP report

See the [live report setup guide](docs/live-report.md) for private HTTPS
access, authentication, browser CORS checks and the offline file workflow.

## Report guides

- [APM policies](docs/apm-tab.md)
- [Profile defaults](docs/profile-defaults.md)
- [Security findings](docs/security-tab.md)

The report project uses the [MIT licence](LICENSE). Linked dependencies have
their own licences, including the AGPL-3.0-or-later licence for tcl-lsp.
