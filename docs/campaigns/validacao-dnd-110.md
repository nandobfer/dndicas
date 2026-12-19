# DND-110 · Validação local da mesa publicada

## O que foi exercitado

Em 19/12/2026, três contextos Chromium independentes abriram o mesmo mapa sintético em 1366×768 (mestre), 1920×1080 (jogador A) e 980×720 (jogador B). O jogador A arrastou a peça de (385, 455) a (805, 385) durante cinco segundos. O roteiro consultou o estado persistido fora da janela de contagem. O servidor usou MongoMemoryReplSet e S3rver descartáveis, com identidade, Perfix, auditoria e Pusher simulados. O Hocuspocus 4.11.0 compartilhado no host recebeu as conexões reais em loopback pelo namespace de prévia. Nenhum segredo é armazenado nos artefatos.

| Cenário | HTTP mestre / A / B | Prévia recebida por observador | P95 mestre / B | Confirmação de A |
|---|---|---:|---:|---:|
| [Cliente da #385, aviso via SSE](dnd-110/base/sem-video.json) | 75 / 79 / 75 | — | — | — |
| [Sem vídeo, primeira amostra](dnd-110/amostra-inicial.json) | 0 / 0 / 0 | 100 | 54 / 53 ms | 41 ms |
| [Sem vídeo, segunda amostra](dnd-110/sem-video.json) | 0 / 0 / 0 | 60 | 119 / 119 ms | 97 ms |
| [Com vídeo](dnd-110/loopback.json) | 0 / 0 / 0 | 32 | 283 / 292 ms | 342 ms |
| [WebSocket com atraso de 75 ms por sentido](dnd-110/rtt150/sem-video.json) | 0 / 0 / 0 | 27 | 292 / 292 ms | 708 ms |
| [Repetição com o mesmo atraso](dnd-110/rtt150/rapid/sem-video.json) | 0 / 0 / 0 | 89 | 93 / 96 ms | 227 ms |

No primeiro ensaio com atraso, a primeira prévia levou 694 e 700 ms, acima da meta de 400 ms. Na repetição, levou 362 ms nos dois observadores. A instrumentação do Mongoose registrou uma consulta à coleção de tokens, uma atualização de token e uma inserção no histórico por arraste. Os totais de `mongo` incluem as verificações periódicas de acesso e consultas de fundo dos três contextos. A rede HTTP continuou local.

Na repetição com atraso, o jogador também manteve a peça em movimento suspenso por 1,9 s e cancelou com Esc. A revisão permaneceu a mesma. Em seguida, fez três arrastes de 83 unidades com Shift, sem esperar a confirmação entre eles. A [conferência no banco pela API](dnd-110/rtt150/rapid/sequencia.json) encontrou três revisões e deslocamento de 249 unidades, sem requisições do navegador à API de tokens durante a sequência.

Cada contexto fez também duas consultas de fundo. `http` conta todas as requisições durante a janela, exceto consultas de presença e da publicação (`background`). `frames` conta mensagens stateless de prévia recebidas. Os percentis são intervalos entre essas mensagens observadas pelo Playwright; o tempo de apresentação de pixels não foi medido. `ack` mede a confirmação desde a soltura. A duração inclui a espera final de 900 ms. A variação entre execuções impede afirmar que a meta de 100 ms seja estável. O caminho da base usa o cliente do commit `21ec44f5` com os handlers compatíveis desta worktree e SSE local. A comparação mede requisições e não permite inferir latência do Soketi real.

O [cenário adicional](dnd-110/extras.json) abriu uma segunda aba do jogador A, fechou essa aba e conferiu três participantes. O mestre criou o texto “Ponte de pedra”, que apareceu no Canvas do observador. O laboratório encerrou os controladores locais, aguardou a reconexão, recarregou a página e conferiu o texto, um único desenho no banco e a posição oficial da peça. [Tela após recarga](dnd-110/reabertura.jpg).

| Participante | Captura | Vídeo do arraste |
|---|---|---|
| Mestre | [JPG](dnd-110/mesa-0.jpg) | [WebM](dnd-110/mesa-0.webm) |
| Jogador A | [JPG](dnd-110/mesa-1.jpg) | [WebM](dnd-110/mesa-1.webm) |
| Jogador B | [JPG](dnd-110/mesa-2.jpg) | [WebM](dnd-110/mesa-2.webm) |

## Reprodução

Use as dependências de navegador e S3rver do [laboratório de mapas](benchmark-dnd-86.md). `LAB_HOCUS_FILE` aponta para o arquivo privado de provisionamento do serviço com a chave do namespace de prévia. Restrinja o arquivo ao operador. `LAB_BASE_ROOT` aponta para um checkout da #385. Execute separadamente:

```sh
node dev/campaign-maps/table.cjs --realtime --baseline --no-video
node dev/campaign-maps/table.cjs --realtime --no-video
node dev/campaign-maps/table.cjs --realtime --no-video --extras
node dev/campaign-maps/table.cjs --realtime --no-video --rtt150
node dev/campaign-maps/table.cjs --realtime --no-video --rtt150 --rapid
node dev/campaign-maps/table.cjs --realtime
```

## Rodada 3 · contrato de origem do proxy

Em 19/12/2026, `python3 dev/campaign-maps/check-wss.py` executou os arquivos de `deploy/nginx/` no nginx 1.28.3 com certificado temporário validado em loopback e upstream compartilhado Hocuspocus 4.11.0, protocolo 1. O processo temporário foi encerrado após o teste.

| Requisição de upgrade TLS | HTTP | X-WebSocket-Error |
|---|---:|---|
| `/ws`, duas origens locais autorizadas | 101 em ambas | ausente |
| `/ws`, sem origem, origem recusada e domínio com sufixo adicional | 403 nas três | `origin-rejected` |
| `/internal` e `/health` | 404 em ambas | ausente |

## Rodada 4 · bloqueios para o aceite público

- **F2:** `get_workbench` retornou `previa: null`. As operações disponíveis da mesa são de leitura. `docker ps -a --filter name=dndicas` mostrou somente `dndicas`, e a rede compartilhada continha apenas `hocuspocus`. Não havia duas prévias para consumir ingressos em navegadores e comparar documentos, presença e gestos nos dois sentidos com os mesmos IDs de campanha, bancos e canais independentes.
- **F8:** não foi identificado o domínio WSS na tarefa nem uma rota para a porta 3011 em `/etc/nginx`. Os arquivos `snippets/hocuspocus-server.conf` e `hocuspocus-origins.map` estavam ausentes nesse diretório. O acesso administrativo ao nginx exigiu autenticação interativa. Nenhuma configuração do host foi alterada. A repetição local confirmou a tabela acima. Falta verificar o cabeçalho na borda e o diagnóstico do card com a origem de uma prévia temporariamente removida e depois restaurada, conforme o [procedimento público](hocuspocus.md#proxy-wss-e-recusa-de-origem).

## Limites

Rodada 2 (19/12/2026): a nova consulta à mesa da DND-110 ainda retornou `previa: null`, e `docker network inspect hocuspocus-network` listou apenas `hocuspocus`. A interface disponível da mesa é somente leitura e não oferece publicação. O teste do card simula o WebSocket e a resposta da sonda. A validação pública com duas implantações permanece bloqueada.

Rodada 1 (19/12/2026): `opex_mesa.get_workbench` devolveu `previa: null`. A inspeção da rede `hocuspocus-network` encontrou somente o serviço Hocuspocus. `docker compose -p dnd110-a config --networks` inclui essa rede na configuração local. O isolamento de duas implantações e o caminho WSS pelo cofre continuam sem evidência. O ensaio exige duas prévias publicadas pelo Opex, com origens, bancos, canais e registros de cofre isolados. Em cada uma, verificar ingresso, chave recusada, rotação e perda/retorno da conexão; repetir com IDs de campanha equivalentes e conferir que documentos, presença e gestos ficam restritos à respectiva implantação.

Faltam a prévia publicada pelo Opex, o diagnóstico administrativo com credenciais do cofre via WSS, duas prévias com bancos e canais isolados, a matriz completa a 150 ms, contagens de consultas MongoDB, consumo de memória e reinício coordenado do serviço. A DND-109 não integra esta base. Os ensaios locais não autorizam o aceite desses cenários. Veja [implantação e reversão](hocuspocus.md).
