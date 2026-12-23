# Public trade recorder v0.1.0

## Goal

Record keyless public recent trades from Gate, KuCoin, Coinbase, Kraken, HTX and Hyperliquid for spot and linear perpetual markets. Expose the same recorder and serializers to ESM callers and the CLI.

## Decisions

- Poll the SDKs' public read endpoints. Resolve native instruments and contract units from public metadata where needed. Preserve numeric wire tokens before conversion and compute decimal notionals exactly.
- Write deterministic RFC 4180 CSV and compact JSONL. Bound deduplication to the current process. Use UTC trade dates and numbered parts for rotation. Resume existing parts in append mode.
- Default to one poll and CSV on stdout. Keep status on stderr. Finish active file writes before returning a summary on limits or interruption.
- Drain successful batches as they arrive, so a slow venue cannot delay a trade limit or discard another venue's completed response.
- Provide deterministic offline examples. Keep real network verification in a separate opt-in script.

## Acceptance criteria and test plan

- Exercise all twelve venue/market combinations with realistic offline responses, including fractional Gate contract sizes, venue multipliers, timestamp units and large trade IDs.
- Verify CSV quoting, append safety, rotation, both output formats, duplicate suppression, per-venue failures, limits, signals and CLI exit codes.
- Compare README examples byte-for-byte, run typecheck, build and the network-blocked suite. Verify the packed contents and CLI/ESM usage after tarball and local Git installations.
- Supply a live smoke check for all twelve listings. Leave execution to post-build verification.
