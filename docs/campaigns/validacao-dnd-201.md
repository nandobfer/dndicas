# DND-201 · Exploração e névoa de guerra em Rust/WASM

## Conferido nesta entrega

| O quê | Como | Resultado |
|---|---|---|
| Vetores saem do código anterior à entrega | Comparação com `mask.ts`, `geometry.ts` e `darken` de antes da mudança | Idênticos |
| Equivalência do Rust nativo com o TypeScript | `fog_vectors`, 42 casos | Idêntica, byte a byte |
| Interface do binário, em Rust nativo | `meridiano-wasm`: todos os testes | Verde |
| Contrato, adaptador e respostas inválidas | `fog.test.ts`, com binário de mentira | Verde |
| Histórico igual com e sem Rust, isolado por jogador; divergência não chega ao banco | `server-fog.test.ts` | Verde |
| Repetição sem gravação, camadas manual e automática, transações concorrentes | `exploration-concurrency.test.ts` | Verde |
| Recusa, queda de rede, escopo vencido, andar e motor que falha | `exploration-access.test.ts` | Verde |
| Conferência, divergência e contagem no navegador | `engine-fog.test.ts` e `engine-diagnostics.test.tsx` | Verde |
| Recusa reenviada conta uma vez em `table.explore` | `tokens.test.ts`, só o caso novo e os da DND-191 | Verde |
| Descoberta compartilhada pelo caminho oficial (`explore`), gravada em `shared` e relida, com e sem Rust | `exploration-shared.test.ts` | Verde |
| 403 seguido de prazo ou 5xx mantém a lembrança coberta | `exploration-access.test.ts` | Verde |
| **Tentar novamente** solta o núcleo substituído com a camada aberta | `engine-fog.test.ts` | Verde |
| Contagem que não grava não repete a recusa nem a segura | `tokens.test.ts` | Verde |

Quinze defeitos provocados de propósito, um por vez, deixaram os testes vermelhos. O da regra do escuro passou na primeira vez, porque o cenário não era escuro de verdade; o cenário foi corrigido.

## Ainda não conferido

- **Binário WASM real**: limite de 64 KiB, memória e a mesma equivalência. Job **Motor da mesa (Rust)** no GitHub Actions. O último binário publicado tinha 64.702 dos 65.536 bytes. A interface passou a ser compilada para tamanho, mas o resultado só é conhecido no CI.
- **TypeScript do projeto** e suíte completa: GitHub Actions.
- **Aparência em navegador e PWA.** Nenhuma tela foi aberta.
- **Desempenho.** Nada aqui afirma que o Rust é mais rápido. No servidor ele soma custo, porque toda conta também roda no TypeScript.

## Roteiro manual (web e PWA)

Use uma cena com **Exploração persistente** e **Névoa manual** ligadas, parede, porta, trecho escuro e dois jogadores.

1. Como jogador, explore uma sala e saia. Ela fica escurecida e sem cor, e nenhum token aparece nela.
2. Em **Diagnóstico → Névoa de guerra**, confira o Rust em uso e **divergências** em 0.
3. Troque entre **Clássico**, **Automático** e **Rust** e explore mais. A aparência não muda.
4. Com o outro jogador, confira que a área do primeiro não aparece.
5. Ligue a visão compartilhada: vale o histórico do grupo. Desligue: volta o individual.
6. Num trecho escuro, só a visão no escuro ou a luz descobrem.
7. Como mestre, revele e oculte com pincel, retângulo e polígono, também na borda do mapa e no toque.
8. Reinicie a exploração de um jogador e confira que o outro não perde nada.
9. Recarregue, derrube a conexão e volte. A lembrança continua a mesma.
10. Troque de andar e volte. Cada andar tem a própria exploração.
11. Em **Ver como**, troque de jogador. Nada do anterior fica na tela.
12. Remova o acesso de um jogador com a mesa aberta: o que ele lembrava é coberto.
13. Repita com mapa em vídeo e com mapa grande.
14. Bloqueie `/engine/` e recarregue: a névoa funciona no clássico.
