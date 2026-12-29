# Meridiano

Motor da mesa virtual em Rust. Guia de integração, contrato e pontos de extensão: `aicontext/modules/vtt-engine.md`.

- `crates/meridiano-core`: a matemática, em `f64`. Compila para WASM e nativo e não conhece navegador, React, Tauri nem regras de D&D. `segments`, `spatial`, `collision`, `light` e `sight` são reutilizáveis por qualquer mapa com obstáculos, `fog` por qualquer mapa explorado aos poucos, `movement` por qualquer cena com peças e grupos, e `compose` por qualquer Canvas com câmera.
- `crates/meridiano-wasm`: a interface numérica para a página.

```bash
# Na pasta engine/. Não precisa do alvo WASM.
cargo test --locked

# Na raiz. Precisa de: rustup target add wasm32-unknown-unknown
pnpm engine:build      # gera public/engine (fora do git)
pnpm exec vitest run tests/backend/vtt-engine/wasm.test.ts

# Regrava os vetores compartilhados. Só ao acrescentar casos.
pnpm engine:vectors
```

Sem `public/engine`, a mesa funciona no motor clássico, em TypeScript.

A versão do Rust se repete em `rust-toolchain.toml` e no `Dockerfile` (imagem, endereço e soma do alvo). `tests/backend/deployment.test.ts` confere.
