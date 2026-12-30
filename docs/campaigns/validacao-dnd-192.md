# DND-192 · Abertura por etapas de mapas grandes

## Conferido nesta entrega

Testes executados por arquivo, com rede, armazenamento e Canvas simulados.

| O quê | Como |
|---|---|
| Regiões, níveis, bordas e entradas inválidas em Rust | `cargo test --offline --locked -p meridiano-core --test map` |
| Interface numérica, sem mexer na grade e na trajetória | `cargo test --offline --locked -p meridiano-wasm --test abi` |
| Mesma resposta no TypeScript, com igualdade exata | `map-equivalence.test.ts` |
| Isolamento entre mapa e gesto da régua | `runtime.test.ts` |
| Ordem de chegada, falhas, troca A → B → A e descarte | `map-progressive-loader.test.ts` |
| Orçamento, reserva, prioridade e descarte de regiões | `map-region-cache.test.ts` |
| Estados na tela, sem refazer o controle | `map-viewport.test.tsx` |
| Mesa montada: miniatura, original no meio de uma medição | `engine-table.test.tsx` |
| Lembrança refeita com a mesma máscara | `exploration-reconnect.test.tsx` |
| Contagem local e janela Diagnóstico | `engine-map.test.ts`, `engine-diagnostics.test.tsx` |
| Miniatura publicada: acesso, versão, andar, `ETag` e revogação | `scenes.test.ts`, `floors.test.ts` |
| EXIF e limites por metadados | `map-assets.test.ts` |
| Cota de séries sem mudança | `budget.test.ts` |

## Ainda não conferido

- **TypeScript do projeto** e suíte completa: ficam no GitHub Actions.
- **Binário WASM real.** O servidor não tem o alvo `wasm32-unknown-unknown`. O job **Motor da mesa (Rust)** compila e roda `wasm.test.ts`; aqui ele se pula.
- **Navegador real.** Nitidez, emendas entre regiões e fluidez não foram vistas em tela. `createImageBitmap` foi simulado.
- **Desempenho e memória.** Não há medição em aparelho, e nada aqui afirma que o Rust ou o caminho por etapas é mais rápido.

## Limites conhecidos

- O navegador ainda baixa e decodifica o original inteiro. Um mapa de 32 milhões de pixels ocupa cerca de 122 MiB só nisso, fora do pico mostrado no Diagnóstico.
- Mapas gerados na revisão de battlemap não têm miniatura e abrem só pelo original.

## Roteiro manual (web e PWA, mestre e jogador)

1. Na Preparação, abra um mapa perto do limite (por exemplo, 8.000 × 4.000) com a rede limitada nas ferramentas do navegador. A miniatura aparece primeiro.
2. Mova e aproxime antes de "Refinando mapa…" sumir. A câmera não pode saltar quando o original chegar.
3. Aproxime uma referência alinhada à grade. Em vários zooms, procure frestas, linhas claras ou deslocamento entre regiões.
4. Na mesa, confira paredes, portas, tokens, luz e lembranças depois do refinamento. Como jogador, nada escondido pode aparecer em nenhuma etapa.
5. Repita em cada nível de **Qualidade**.
6. Troque de cena e de andar durante o carregamento, inclusive voltando ao primeiro.
7. Bloqueie só `/table/image/`: a mesa segue com a miniatura e oferece **Tentar novamente**. Bloqueie também `/table/thumbnail/`: aparece "Não foi possível abrir o mapa."
8. Em **Diagnóstico**, escolha **Clássico** em Mapas e imagens, reabra o mapa, e repita em **Rust**. Use **Zerar amostra** entre rodadas e o mesmo estado de cache.
9. Anote tempo até o mapa utilizável, tempo até a qualidade final e pico das regiões de cada caminho.
10. Abra um mapa em vídeo: reprodução, sincronia e imagem de reserva seguem como antes.
11. Envie uma foto de celular em pé (com EXIF): miniatura e original ficam na mesma posição.
