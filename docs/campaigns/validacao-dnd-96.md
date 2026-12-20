# DND-96 · Validação de iluminação e visão

## Como reproduzir

Use o laboratório da DND-95 com Chromium, replica set temporário, armazenamento simulado e a conexão de laboratório do Hocuspocus. Com `LAB_HOCUS_FILE` e as bibliotecas do navegador configurados, rode separadamente:

```sh
node dev/campaign-maps/table.cjs --vision
node dev/campaign-maps/table.cjs --vision --dense --no-video
```

O primeiro cenário grava vídeos. O segundo mede o navegador sem o custo do encoder. O mapa de 1600 × 1000 contém dois ambientes separados por uma porta. Os sufixos `0`, `1` e `2` identificam mestre, Rui (personagem Lia com tocha) e Ada (visão no escuro). O pseudo-token privado emite luz azul direcional. A cena densa acrescenta 199 paredes e completa 100 tokens, dos quais 20 emitem luz. A porta fechada completa 200 segmentos sólidos; ao abrir, o vão divide a parede principal.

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

## Desempenho observado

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

## Limites da validação

- O cenário simples com três gravações simultâneas registrou 7,8 FPS no arraste. Cada janela fez três consultas de presença e uma da mesa durante esse intervalo. O desempenho varia com a carga do host; faltam uma série prolongada, a comparação controlada com a versão anterior e a medição de memória ao longo de reconexões.
- A prévia de luz em movimento usa até quatro amostras de 40 × 40 por grupo, sobre o terreno confirmado. A recomposição completa e a revelação de ocupantes ocorrem no commit.
- A autorização de NPC delegado é coberta por testes. Ainda falta reproduzir em navegador a revogação dessa delegação durante desconexão, rotação de grade e indisponibilidade de Pusher. Os testes de pacotes e de documentos cobrem casos específicos e não constituem auditoria de todo o tráfego.
