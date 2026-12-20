# DND-95 — Validação de paredes, portas e movimento

## Laboratório · 20/12/2026

Worktree `dnd-95`, base `53a3a7b0`. Vitest com MongoMemoryReplSet isolado, transporte simulado e happy-dom. A execução de `vitest related --run` sobre as dependências de campanhas passou em 732 testes de 92 arquivos. Os testes abaixo também foram executados por caminho durante o desenvolvimento. As contagens das execuções se sobrepõem.

| Área | Evidência automatizada |
| --- | --- |
| Preparação | `tests/backend/campaigns/tokens.test.ts`: rascunho privado, publicação, duplicação com IDs novos, exclusão, conflito e histórico. |
| Geometria | `tests/backend/campaigns/barrier-{geometry,graph,collision,doors}.test.ts`: encaixe, divisão, intervalos, tangência, contorno, tamanhos, orientação e alcance. |
| Autorização | `barrier-access.test.ts` e `tokens.test.ts`: controle de acesso, projeção privada, sigilo, NPC delegado, revisão vencida, UUID, grupos, rota de gestos e reversão. |
| Sala | `realtime-room.test.ts`: quadro por destinatário, dados privados ausentes no cliente jogador, bloqueio de prévias e separação do documento Yjs. |
| Interface | `tests/frontend/campaigns/barrier-{interaction,workspace,realtime}.test.*` e `token-collision.test.ts`: ferramentas, propriedades, escolha de token, lotes de reconexão, dependências da fila, posição autorizada e limite da trajetória. |

A rodada final de regressão passou em 339 testes de 61 arquivos, incluindo a interface de campanhas, os gestos, o histórico, as cenas e o transporte. O teste de busca de mapas que falhou na primeira execução paralela passou isolado e na rodada final com dois workers. `pnpm exec tsc --noEmit` passou. O ESLint dos arquivos afetados apontou os mesmos 13 erros e 2 avisos também reproduzidos na base nos módulos `TokenWorkspace`, `useTableEditor`, `useTokenInteraction`, `room` e `session`.

O teste de cena densa com 2.000 paredes e 900 passos levou 3,91 ms e 4,29 ms em duas execuções locais com paredes distantes. A medição cobre a filtragem geométrica. O tempo de rede, a latência até a confirmação e a taxa de quadros ainda precisam de medição em navegador.

## Prévia com duas contas · pendente

Na consulta à mesa do Opex durante a implementação, `previa` estava nula. Sem URL vinculada, não foram capturadas imagens, gravações nem medições da partida real. Os resultados de laboratório não confirmam o alinhamento visual ou a fluidez em navegador.

Roteiro para dois contextos independentes, mestre e jogador, na mesma campanha:

1. **Preparação:** desenhar uma sala e um corredor sobre a grade calibrada. Dividir, unir e mover segmentos; criar portas comum, trancada e secreta. Desfazer, refazer, minimizar, restaurar e reabrir. Verificar o isolamento do jogador antes de publicar.
2. **Colisões:** testar passagem de uma e duas células pelo vão, arraste rápido, canto, tangência, Shift, encaixe final, contorno num único gesto, seleção mista e reposicionamento pelo mestre. Comparar o destino indicado com a posição confirmada em ambas as telas.
3. **Permissões:** alternar interação, distância, controle e delegação. Ocultar e revelar a porta; conferir a ausência de IDs e coordenadas privadas no HTTP, WebSocket, documento, Awareness, Pusher e cache.
4. **Concorrência:** fechar a porta durante o arraste, repetir com atraso e perda de amostras. Interromper a confirmação, reconectar e verificar por UUID e revisão que a posição persistida é a mesma nas duas telas, sem repetição da operação.
5. **Independência:** alternar duas cenas sobre o mesmo mapa e comparar paredes e estado das portas. Repetir a medição com a cena densa.

Reservar `docs/campaigns/dnd-95/` para as capturas das duas perspectivas, vídeos dos arrastes e registros de revisão e latência sem credenciais.
