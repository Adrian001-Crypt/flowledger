# release-candidate

Verification evidence for the working tree on top of `52af4e4` (fifth review round), recorded 2026-11-01 22:47–22:52 CST.

- `logs/clean-install/`: fresh copy of the tracked files, `npm ci` through `build`. `summary.txt` lists every exit code.
- `logs/local-chain/`: fresh anvil chain, `local:up`, `deploy:verify -- local`, funded flow with the indexer, Playwright, and the same-origin production smoke test.
- `manifest.json`: environment and a fingerprint of the verified files.
- `transactions.json`: public transaction evidence (empty: there are no Arc transactions).

Local paths in the logs are replaced with `<repo>`, `<clean-copy>` and `<scratch>`. The logs contain only anvil's public dev addresses, and no keys.
