.PHONY: setup assets test wheel zipapp browser console

setup:
	bash scripts/dev/sync-tcl-lsp.sh

assets:
	cd report/frontend && npm ci && npm run build

test:
	cargo test --locked --workspace --all-features
	cd report/frontend && npm run typecheck && npm run lint

wheel: assets
	maturin build --locked --release --manifest-path report/python/Cargo.toml --out report-wheels

zipapp: wheel
	mkdir -p dist
	shiv --console-script f5-report --output-file dist/f5-report.pyz --find-links report-wheels --reproducible f5report

browser:
	bash report/wasm/build-wasm.sh

console:
	bash report/query-wasm/build-wasm.sh "$(CURDIR)/report/assets"
