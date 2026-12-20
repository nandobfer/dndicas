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

## Prévia local em Chromium · revisão 1

Dois contextos independentes do Chromium abriram a mesma mesa, com os participantes de teste Lia (mestre) e Rui (jogador). O laboratório usa o Canvas da aplicação, os handlers HTTP, o controlador da sala e o Hocuspocus local na porta 3011. Identidades de teste, eventos de presença simulados, MongoDB e armazenamento descartáveis. O roteiro prepara a geometria pela API e usa o mouse para operar as portas e mover a criatura.

| Conferência | Mestre | Jogador |
| --- | --- | --- |
| Paredes sobre a grade de 70 px, porta comum, secreta e trancada | [Editor e três portas](dnd-95/mestre.jpg) | [Duas portas conhecidas](dnd-95/jogador.jpg) |
| Arraste pelo vão aberto pelo jogador | [Posição remota](dnd-95/mestre-aberta.jpg) | [Prévia autorizada](dnd-95/jogador-aberta.jpg) |
| Mestre fecha durante o arraste; conexão do jogador cai | [Após fechar](dnd-95/mestre-fechamento.jpg) | [Após reconectar](dnd-95/jogador-fechamento.jpg) |
| Gravações | [Vídeo do mestre](dnd-95/mestre.webm) | [Vídeo do jogador](dnd-95/jogador.webm) |

- A leitura do jogador antes de publicar continha zero portas. Depois da publicação, continha duas e omitia o identificador secreto. Outra cena com o mesmo mapa começou sem paredes.
- O [arraste com Shift](dnd-95/bloqueio.jpg) encontrou a porta fechada. O jogador cancelou com Esc, abriu a passagem e iniciou outro arraste. A primeira abertura levou 157 ms entre o clique e a leitura HTTP que observou a mudança, incluindo o intervalo de consulta do roteiro.
- O teste reteve as atualizações do socket do jogador enquanto o mestre fechava a porta. Ao soltar, a sala recusou o movimento. O teste interrompeu a conexão antes de entregar a recusa. Conferiu a consulta por UUID, o mesmo UUID no reenvio e a igualdade integral do corpo HTTP com o comando WebSocket, inclusive a revisão e os 19 pontos. O servidor respondeu **409**. Após reconectar, o token permaneceu em `(385,455)`, revisão 7.
- Após reabrir a porta, a [nova travessia](dnd-95/passagem.jpg) terminou em `(595,455)`, revisão 12. As leituras das duas contas convergiram. [Medições e revisões](dnd-95/medidas.json).

Para reproduzir: `node dev/campaign-maps/table.cjs --barriers`, com Chromium e FFmpeg do Playwright, dependências de sistema do Chromium, `s3rver` disponível via `NODE_PATH` e `LAB_HOCUS_FILE` apontando ao arquivo privado do namespace de prévia. O comando substitui as evidências locais.

## Prévia publicada pelo Opex · pendente

A mesa retornou `previa: null` também na revisão 1. A execução local cobre os cenários acima. Ainda falta validar na implantação do Opex, inclusive a criação manual da geometria, as demais combinações de tamanho e delegação e o desempenho com cena densa.

Roteiro para dois contextos independentes, mestre e jogador, na mesma campanha:

1. **Preparação:** desenhar uma sala e um corredor sobre a grade calibrada. Dividir, unir e mover segmentos; criar portas comum, trancada e secreta. Desfazer, refazer, minimizar, restaurar e reabrir. Verificar o isolamento do jogador antes de publicar.
2. **Colisões:** testar passagem de uma e duas células pelo vão, arraste rápido, canto, tangência, Shift, encaixe final, contorno num único gesto, seleção mista e reposicionamento pelo mestre. Comparar o destino indicado com a posição confirmada em ambas as telas.
3. **Permissões:** alternar interação, distância, controle e delegação. Ocultar e revelar a porta; conferir a ausência de IDs e coordenadas privadas no HTTP, WebSocket, documento, Awareness, Pusher e cache.
4. **Concorrência:** fechar a porta durante o arraste, repetir com atraso e perda de amostras. Interromper a confirmação, reconectar e verificar por UUID e revisão que a posição persistida é a mesma nas duas telas, sem repetição da operação.
5. **Independência:** alternar duas cenas sobre o mesmo mapa e comparar paredes e estado das portas. Repetir a medição com a cena densa.

Guardar evidências adicionais da implantação em `docs/campaigns/dnd-95/opex/`, sem credenciais.
