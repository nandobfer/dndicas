# DND-200 · Memória e ciclo de vida dos recursos da mesa

## Conferido nesta entrega

Testes executados por arquivo, com rede, Canvas, heap e binário simulados.

| O quê | Como |
|---|---|
| Orçamento único, prioridade, empate sem expulsão mútua, donos e descarte repetido | `table-resources.test.ts` |
| Redução, recuperação gradual, intervalo entre limites e página oculta | `resource-budget.test.ts` |
| A → B → A, acesso retirado, arquivo trocado, resultado atrasado, vinte trocas e saída | `region-store.test.ts` |
| Preferência preservada; papel e acesso novos invalidam o guardado | `table-resources-hook.test.tsx` |
| Regiões e carregamento sobre o orçamento comum | `map-region-cache.test.ts`, `map-progressive-loader.test.ts` |
| Lembranças e regiões numa cota pequena | `table-resources.test.ts`, `exploration-reconnect.test.tsx` |
| Janela minimizada entrega Canvas e original; volta sem perder a câmera | `region-store.test.ts`, `map-interaction.test.ts`, `map-progressive-loader.test.ts` |
| Janela restaurada: o original é lido, desenhado sem gesto, e só então o editor salva | `map-editor-restore.test.tsx` |
| Regiões voltam a ser preparadas após a recuperação | `map-progressive-loader.test.ts` |
| Falha na coleta e troca de motor no meio da abertura | `table-resources.test.ts` |
| Canvas perdido denuncia falta de memória | `map-viewport.test.tsx` |
| Índice de colisão, vídeo, retratos e dados parados soltos | `engine-collision.test.ts`, `map-video.test.ts`, `token-animation.test.ts`, `dice-box-loader.test.tsx` |
| Janela Diagnóstico | `engine-diagnostics.test.tsx` |

## Ainda não conferido

- **TypeScript do projeto** e suíte completa: ficam no GitHub Actions.
- **Binário WASM real:** roda só no job **Motor da mesa (Rust)**.
- **Navegador e aparelho reais.** Nenhuma medição de memória, fluidez ou tempo de troca foi feita. Os limites (85%, 95%, 70%, 30 s) são escolhas iniciais, sem calibração.

## Limites conhecidos

- O navegador não informa quanto uma imagem, um Canvas ou um vídeo ocupa: esses valores são estimados pelas dimensões.
- A ocupação do heap só existe no Chromium. Nos outros, a mesa reage à falha de preparação e ao Canvas perdido.
- A volta rápida depende da cópia da imagem no cache do navegador para saber o `ETag`. Sem ela, o mapa abre do começo.
- A volta rápida vale para mapas abertos por etapas; os pequenos e os vídeos abrem do começo.

## Roteiro manual (web e PWA, mestre e jogador)

1. Com **Diagnóstico** aberto, publique um mapa grande A, depois B, e volte a A. **Regiões reaproveitadas** sobe, e a nitidez volta antes.
2. Retire o acesso de um jogador com A guardado. Ele não pode ver nenhum trecho de A ao voltar.
3. Troque de cena vinte vezes, também durante o carregamento. **Ocupado agora** não pode crescer a cada volta.
4. Abra a Preparação com outro mapa grande sobre a mesa. O mapa da mesa não pode perder nitidez. Minimize e repita.
5. Num celular modesto, com mapa grande, luz, vídeo e dados, jogue até **Uso de memória** mudar. Câmera, grade e visão ficam iguais, e o menu **Qualidade** avisa.
6. Provoque a redução no meio de um arraste: o token termina onde foi solto.
7. Espere a recuperação. A qualidade escolhida volta sozinha, sem ficar alternando.
8. Use **Ver como**, troque de andar e republique a mesma cena: nada do estado anterior aparece.
9. Saia da mesa e entre de novo. Anote **Restante na última saída da mesa**, que deve ser zero.
