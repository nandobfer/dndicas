# DND-96 · Validação de iluminação e visão

## Como reproduzir

Use o laboratório da DND-95 com Chromium, replica set temporário, armazenamento simulado e a conexão de laboratório do Hocuspocus. Com `LAB_HOCUS_FILE` e as bibliotecas do navegador configurados, rode separadamente:

```sh
node dev/campaign-maps/table.cjs --vision
node dev/campaign-maps/table.cjs --vision --audit --no-video
node dev/campaign-maps/table.cjs --vision --dense --no-video
```

O primeiro cenário grava vídeos. Os demais medem o navegador sem o custo do encoder. Use `DND96_OUT` para separar as saídas. O mapa de 1600 × 1000 contém dois ambientes separados por uma porta. Os sufixos `0`, `1` e `2` identificam mestre, Rui (personagem Lia com tocha) e Ada (visão no escuro). O pseudo-token privado emite luz azul direcional. A cena densa acrescenta 199 paredes e completa 100 tokens, dos quais 20 emitem luz. A porta fechada completa 200 segmentos sólidos; ao abrir, o vão divide a parede principal.

## Evidências

| Situação | Mestre | Rui | Ada |
| --- | --- | --- | --- |
| Individual | [Integral](dnd-96/individual-0.jpg) | [Tocha](dnd-96/individual-1.jpg) | [Escuro](dnd-96/individual-2.jpg) |
| Compartilhada | [Integral](dnd-96/grupo-0.jpg) | [União](dnd-96/grupo-1.jpg) | [União](dnd-96/grupo-2.jpg) |
| Porta aberta | [Edição](dnd-96/aberta-0.jpg) | [Passagem da luz](dnd-96/aberta-1.jpg) | [Passagem da luz](dnd-96/aberta-2.jpg) |
| Densa | [Integral](dnd-96/densa-0.jpg) | [Sombras](dnd-96/densa-1.jpg) | [Sombras](dnd-96/densa-2.jpg) |
| Vídeos | [Mestre](dnd-96/perspectiva-0.webm) | [Rui](dnd-96/perspectiva-1.webm) | [Ada](dnd-96/perspectiva-2.webm) |

Compare [Ver como Rui](dnd-96/ver-como.jpg) e [Ver como Rui na cena densa](dnd-96/ver-como-denso.jpg) com a coluna de Rui. As dimensões das janelas e a câmera local diferem. Há também uma [captura ampliada](dnd-96/zoom.jpg). A visão no escuro altera o terreno; retratos e indicadores preservam suas cores de identificação.

O roteiro confirma no servidor a mudança ambiental para escuridão, separação inicial, união compartilhada e operação da porta. O cenário simples também confirma a remoção ao retornar para individual. O laboratório procura a marca privada nas mensagens recebidas pelos jogadores. Os testes de recorte verificam os quatro canais do PNG e reconstroem os documentos Yjs após abrir e fechar a porta.

## Rodada 3 de revisão

Os testes exercitam o controlador da sala com transporte Hocuspocus simulado. Em `realtime-room.test.ts`, a expiração de uma das tochas durante uma troca de perspectiva bloqueada exige recomposição assim que a fila é liberada, sem novo movimento. No escuro, o autor continua recebendo a prévia e o outro jogador recebe a limpeza. Em `tokens.test.ts`, o mestre abre a porta distante por comando da sala com MongoDB isolado. O teste reconstrói o lote recebido pelo jogador e verifica o novo carimbo e a ausência de chamadas ao cálculo de percepção desse membro. Ao aproximar a porta, o cálculo volta a ocorrer.

## Rodada 2 de revisão

O teste de `tokens.test.ts` abre uma porta distante, verifica a troca do carimbo de colisão e confirma que o jogador reutiliza a mesma percepção (`objects: 0`). Ao aproximar a porta, a percepção muda e o controle aparece. `vision-assets.test.ts` mede o alfa na origem, na interseção e no destino escuro da tocha. `realtime-room.test.ts` confere as duas origens luminosas após saída sem cancelamento, expiração e substituição da sessão de um dos arrastes.

Na [nova execução densa](dnd-96/dense-review-2.json), a porta central fica dentro do alcance do grupo. Nenhum lote enviado registrou `objects: 0`. O reaproveitamento para a porta distante foi verificado no teste isolado. Percepção p50/p95: 1,40/54,86 ms (16 amostras). Projeção por conexão: 1.198,50/2.592,38 ms (25 amostras). Repouso, zoom, arraste e movimentos simultâneos: 27,0 / 24,0 / 26,3 / 26,5 FPS. Os três movimentos foram confirmados. Maior quadro: 32.179 bytes. As 22 requisições durante o arraste foram de presença, mesa e áudio. O ensaio em host compartilhado ficou abaixo da meta de fluidez e acima da meta de latência.

## Rodada 1 de revisão

A [auditoria WebSocket](dnd-96/audit-review.json) reconstruiu os lotes dos dois jogadores na visão individual, abertura e fechamento da porta, visão de grupo, retorno à individual e atualização posterior à revogação. As 12 verificações passaram: ocupantes, notas Yjs, transparência dos pixels de referência e coordenadas de cursor. Ao encerrar o banco temporário, duas consultas pendentes (combate e desenhos) registraram `MongoClientClosedError` após a gravação dos resultados.

Na [cena densa revisada](dnd-96/dense-review.json), o laboratório exigiu confirmação do movimento isolado (1.500 ms) e dos dois simultâneos (1.538 e 3.424 ms). Esses intervalos vão do envio do comando ao recebimento do ACK. A geometria teve p50/p95 de 1,18/50,12 ms (16 amostras); a projeção por conexão, 1.137,14/1.472,77 ms (25 amostras). **A meta de 50 ms permanece pendente.** A projeção de uma alteração espacial agora começa com a cena já lida na transação comum. O tempo inclui o recorte e a revalidação e termina no envio dos lotes. O cache considera os segmentos relevantes por fragmento. Desenhos isolados reutilizam a perspectiva.

Repouso, zoom, arraste e movimentos simultâneos: 36,2 / 42,9 / 30,0 / 20,0 FPS. Maior quadro: 32.179 bytes. Durante o arraste houve 52 requisições de presença, mesa e áudio nas três janelas, nenhuma para transmitir posições ou buscar recortes por quadro. O host estava compartilhado e as execuções têm cargas distintas. A prévia substitui os fragmentos afetados com a máscara confirmada; a revelação de novos pixels e ocupantes aguarda o commit.

## Desempenho anterior à revisão

AMD EPYC 9355P, três contextos Chromium no host do laboratório. Valores brutos: [denso](dnd-96/dense.json) e [simples com vídeo](dnd-96/individual.json). O laboratório mede frequência de `requestAnimationFrame` na janela de Rui. A contagem de HTTP cobre o arraste principal. O tráfego WebSocket é o total recebido durante o roteiro.

| Métrica da cena densa | Resultado |
| --- | ---: |
| Repouso / zoom | 60,0 / 60,0 FPS |
| Arraste / dois arrastes simultâneos | 59,3 / 49,2 FPS |
| HTTP durante o arraste nas três janelas | 0 |
| Maior quadro WebSocket observado | 11.613 bytes |
| Recebidos por mestre / Rui / Ada | 724.054 / 489.106 / 320.468 bytes |
| Percepção geométrica, p50 / p95, 13 amostras | 0,55 / 0,73 ms |
| Reconstrução por conexão, p50 / p95, 20 amostras | 381,27 / 492,29 ms |

`calculationMs` mede o cálculo de percepção e ocupantes. `ms` mede desde a leitura do quadro até o envio dos lotes, incluindo consultas, recorte, compressão, nova verificação de acesso e espera concorrente. Inclui admissão, edição e troca de perspectiva. Não mede a chegada do último pixel ao navegador. O p95 de 50 ms só foi atingido no cálculo geométrico. A reconstrução ainda relê a cena por conexão. Os caches reutilizam imagens por publicação e recortes por geometria, observadores e emissores incidentes. O campo `objects` contabiliza entradas do cálculo, não uma contagem de invalidações de polígonos.

## Limites da validação inicial

- O cenário simples com três gravações simultâneas registrou 7,8 FPS no arraste. Cada janela fez três consultas de presença e uma da mesa durante esse intervalo. O desempenho varia com a carga do host; faltam uma série prolongada, a comparação controlada com a versão anterior e a medição de memória ao longo de reconexões.
- A prévia de luz em movimento usa até quatro amostras de 40 × 40 por grupo, sobre o terreno confirmado. A recomposição completa e a revelação de ocupantes ocorrem no commit.
- A autorização de NPC delegado é coberta por testes. Ainda falta reproduzir em navegador a revogação dessa delegação durante desconexão, rotação de grade e indisponibilidade de Pusher. Os testes de pacotes e de documentos cobrem casos específicos e não constituem auditoria de todo o tráfego.
