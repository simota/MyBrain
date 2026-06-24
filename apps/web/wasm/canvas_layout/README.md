# Canvas Layout Wasm

Small Rust/Wasm module for deterministic MyBrain canvas layout math.

The React canvas still owns DOM/SVG rendering, pointer input, accessibility, and measured link centers. This module only computes confirmed-node auto-layout positions behind the existing TypeScript fallback.

Build from `apps/web`:

```bash
npm run build:wasm
```
