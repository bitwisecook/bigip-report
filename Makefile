TEST_CARGO ?= cargo

.PHONY: setup assets test wheel zipapp browser console

setup:
	bash scripts/dev/sync-dependencies.sh

assets:
	cd frontend && npm ci && npm run build

test:
	$(TEST_CARGO) test --locked --workspace --all-features
	cd frontend && npm run typecheck && npm run lint && node --test src/network/address.test.mjs

wheel: assets
	maturin build --locked --release --manifest-path bindings/python/Cargo.toml --out report-wheels

zipapp: wheel
	mkdir -p dist
	shiv --console-script f5-report --output-file dist/f5-report.pyz --find-links report-wheels --reproducible f5report

browser:
	bash bindings/wasm/build-wasm.sh

console:
	bash bindings/query-wasm/build-wasm.sh "$(CURDIR)/assets"
