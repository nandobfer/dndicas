# DND-190 · Grade e régua em Rust/WASM

## Conferido nesta entrega

| O quê | Como | Resultado |
|---|---|---|
| Núcleo nativo | `cargo test --offline --locked` em `engine/` | 13 testes verdes, com os vetores compartilhados |
| Referência em TypeScript | `equivalence.test.ts` | Igualdade exata com os vetores |
| Adaptador, carregador e escolha do motor | `runtime.test.ts`, com binário de mentira | Verde |
| Amostras com relógio controlado, com redesenhos de outra origem no meio | `diagnostics.test.ts` e `engine-measurement.test.ts` | Verde |
| Ferramenta Medir, falha no gesto e troca de motor | `engine-measurement.test.ts` | Verde |
| Janela, foco e estados | `engine-diagnostics.test.tsx` | Verde |
| Mesa montada, do `CampaignTable` ao `onDraw` do Canvas, com soltura antes do primeiro quadro e falha na ponta final | `engine-table.test.tsx`, com rede, sala, binário e contexto 2D simulados | Verde |
| Contagem por gesto | `tests/frontend/telemetry/engine.test.ts` | Verde |
| Regressão de ferramentas, Canvas, cabeçalho e telemetria | Arquivos existentes, por caminho | Verde |

## Ainda não conferido

- **Binário WASM real.** O servidor não tem o alvo `wasm32-unknown-unknown`, e nada foi instalado. O job **Motor da mesa (Rust)** compila e roda `wasm.test.ts`; nos demais ambientes esse arquivo se pula.
- **Estágio Rust do `Dockerfile`.** Nenhuma imagem foi construída.
- **TypeScript do projeto** e suíte completa: ficam no GitHub Actions.
- **Desempenho.** Não há medição em aparelho real, e nada aqui afirma que o Rust é mais rápido.

## Ocupação da telemetria

| Momento | Séries | Amostras |
|---|---:|---:|
| Tudo o que Campanhas e Preparação publicam | 1.626 | 4.474 |
| Depois de um lote do navegador com perdas | 1.629 (limite) | 4.477 |

O mesmo lote já fez o SDK descartar 2 séries próprias, antes de qualquer mudança desta entrega. Por isso nenhum indicador do motor é publicado.

## Roteiro manual (web e PWA, mestre e jogador)

1. Abra a mesa numa cena com grade rotacionada. Abra **Diagnóstico**: nenhuma operação ainda.
2. Com **Medir (R)**, meça entre dois cruzamentos. Confira a versão do Meridiano e, na segunda medição, **Rust (WASM)** em uso.
3. Troque os dois recursos para **Clássico** e repita a medida: o rótulo é o mesmo.
4. Repita com zoom diferente, trajetória com F e Backspace, Shift, Livre, e num mapa sem grade.
5. Compare os quadros e as operações de cada motor. Use **Zerar amostra** entre rodadas.
6. Bloqueie `/engine/` nas ferramentas do navegador e recarregue: a régua segue funcionando e o Diagnóstico oferece **Tentar novamente**.
7. Com duas pessoas em motores diferentes, confira que cada uma vê a medição da outra.
8. No celular: trajetória por toques, pinça durante o traçado e a janela com a tela estreita.
