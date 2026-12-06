# Build Windows EXE - instructions

Ce fichier a ete depose automatiquement (test d'ecriture du 2026-12-06).

## Ce que fait le workflow `.github/workflows/build-exe.yml`

1. `npm ci` + `pip install -r scripts/requirements-build.txt`
2. Build du moteur Rust/WebAssembly via `.github/actions/engine-build` (optimize: true)
3. `npm run build:vfw` + `npm run build:video-encoder`
4. `npm run dist:win -- --x64 --publish never`
5. Checksums SHA-256 + prerelease avec les deux .exe (Setup + Portable)
