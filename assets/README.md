# Generated report assets

`f5query_wasm.js` and `f5query_wasm_bg.wasm` are generated from the reviewed
Rust sources in `bindings/query-wasm` and the revision in `f5q-rs.rev` by:

```bash
make setup
make console
make assets
```

They are committed because the native and Python report renderers embed them
to produce a self-contained report whose query console and estate editor work offline. Keeping
the generated module in the source distribution also lets those renderers
build without a WebAssembly toolchain. The build script pins the Rust crate
graph through `Cargo.lock`, patches the generated glue deterministically, and
runs `wasm-opt -Os` before replacing these two files. Rebuild them when an F5Q change affects the embedded query or estate APIs.

The report uses the unmodified `lib/elk.bundled.js` from elkjs 0.12.2
for offline diagram layout under EPL-2.0. [npm package](https://www.npmjs.com/package/elkjs/v/0.12.2)

The other files in this directory are SVG assets.
