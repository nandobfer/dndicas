# DND-93 — evidências de 19/12/2026 (horário de Brasília)

**Aceite parcial em laboratório local.** Linux, Chromium headless 161.0.8219.4, `livekit-client` 2.26.3, `livekit-server-sdk` 2.21.0, SFU v1.14.1, Egress v1.15.0 e MinIO do host. Contextos separados do Chromium na mesma máquina, câmeras e microfones sintéticos. Sem prévia HTTPS configurada e sem duas contas em redes externas. A sinalização foi direta ao serviço publicado no loopback. Não houve mudança de configuração compartilhada.

## Card e mídia

O ensaio empacotou o componente `CampaignCall`, hook, sessão e estilos da aplicação em uma página de teste com `QueryClientProvider`. A rota de ingresso foi substituída no Playwright por uma resposta com JWT real restrito à sala descartável e participantes fictícios. Em cada contexto foram acionados **Entrar na chamada**, **Ligar microfone**, **Ligar câmera** (exceto grupo de quatro) e **Sair da chamada**. Os dois contextos com vídeo mostraram uma faixa remota de áudio cada, câmera local 1280 px e vídeo remoto de 640 ou 320 px. Larguras de viewport e documento coincidiram. Restaram zero participantes após cada rodada.

[Mestre, viewport 1030 px](dnd-93/d93-0.png) · [Jogadora, viewport 390 px](dnd-93/d93-1.png). O quadro verde com contador é a câmera de teste do Chromium.

| Participantes | Publicação | Ingresso local (ms) | CPU SFU | Memória SFU | Áudios remotos por contexto |
|---:|---|---:|---:|---:|---:|
| 2 | áudio e vídeo | 348–521 | 7,51% | 73,17 MiB | 1 |
| 4 | áudio | 569–901 | 6,29% | 77,54 MiB | 3 |
| 6 | áudio e vídeo | 461–972 | 8,06% | 115,2 MiB | 5 |
| 8 | áudio e vídeo | 444–2828 | 6,77% | 139,9 MiB | 7 |

Amostras pontuais de `docker stats --no-stream` com limite de 2 CPUs e 2 GiB. Ingresso medido do início da interação até “Conectado”. Em 6 e 8 clientes, soma de deltas de bytes RTP em aproximadamente 4,5 s, nos navegadores:

| Clientes | Enviado / recebido (Mbit/s) | Publicado médio por cliente | Perdas acumuladas | Jitter / RTT máximos observados | Saída recebida extrapolada |
|---|---|---|---:|---|---|
| 6 | 4,088 / 3,887 | 681 kbit/s | 0 | 45 / 49 ms | 1,75 GB/h |
| 8 | 4,149 / 4,552 | 519 kbit/s | 74 | 101 / 139 ms | 2,05 GB/h |

Com envio integral a todos, as estimativas seriam 20,44 e 29,04 Mbit/s. O vídeo sintético, simulcast e assinaturas adaptativas limitam a comparação. Na amostra, 2 dos 36 elementos de vídeo no grupo de seis e 6 dos 64 no grupo de oito tinham largura de mídia zero. Não foi verificado se todos passaram a decodificar após rolagem. Oito clientes no próprio host também competem por CPU. Sem garantia de capacidade sustentada; repetir fora do servidor.

## Transporte e revogação

Em ensaio direto via SDK, dois contextos receberam 34.446 / 35.802 bytes de áudio e 114.292 / 142.176 bytes de vídeo em UDP, sem perdas reportadas. Ao repetir com `iceTransportPolicy: relay`, houve tráfego bidirecional, porém o par selecionado indicou `prflx` com `relayProtocol: udp`. **Relay não comprovado** pelo critério de candidato `relay`. `RemoveParticipant` com `revokeTokenTs` deixou apenas um participante e a conexão com o JWT anterior foi recusada nas duas rodadas. A revogação de identidade ausente também retornou sucesso.

## Track Egress

Ensaio técnico via SDK com dois osciladores Web Audio, uma sala descartável, duas faixas, dois `DirectFileOutput` privados no MinIO com `forcePathStyle`. Duas capturas ativas simultâneas; ambas chegaram a `EGRESS_COMPLETE`. O Chromium decodificou os arquivos Ogg/Opus separadamente. A projeção espectral no tom correto foi superior a 0,48 e no tom oposto inferior a 0,00004.

| Tom | Bytes | Duração |
|---|---:|---:|
| 440 Hz | 82.183 | 5,020 s |
| 880 Hz | 81.409 | 4,967 s |

Ao final, zero capturas ativas e os dois pedidos de exclusão concluídos. Amostra SFU 5,15% / 72,8 MiB; Egress 12,79% / 142,3 MiB. Após o ensaio anterior em repouso, SFU 0,04% / 67,21 MiB e Egress 0,89% / 20,54 MiB. Os números cobrem apenas esse ensaio curto. [Capacidade e operação](livekit.md).

Uma segunda rodada passou pelo `LiveKitCard`, `diagnose`, handler `diagnostic`, `capture`, `cleanup` e serviço S3 do projeto, com MongoDB de laboratório. A identidade administrativa, a resolução de configurações e a auditoria foram substituídas no laboratório; a comunicação HTTP foi encaminhada pelo Playwright para o handler e o endereço WSS substituído pela sinalização de loopback. O navegador confirmou a captura, recebeu HTTP 200 para `open` e `capture`, identificou ICE/UDP nos dois sentidos e validou 56.004 e 56.646 bytes com 4,5 s por faixa. Ao fim havia zero registros em `livekit_diagnostics`.

## Matriz de aceite

### Revisões 2 e 3 — aceite externo pendente

Em 19/12/2026 (Brasília), nas duas revisões a consulta à mesa da DND-93 retornou `previa: null`. A listagem `docker ps --filter name=dndicas --format '{{.Names}}'` retornou apenas `dndicas`. Sem o lobby publicado da tarefa e dois dispositivos em redes externas distintas, não houve nova medição de ICE, TURN/TLS com UDP bloqueado, tráfego bidirecional ou reconexão. A remoção e a reentrada pelo lobby publicado continuam pendentes. A regressão de expiração do lease e readmissão usa MongoDB isolado e SFU simulado.

Na revisão 3, o teste de V11 em `call-lifecycle.test.ts` sincronizou dois POSTs antes da primeira gravação no replica set isolado. Antes da correção as respostas foram 200 e 503. Depois, ambas foram 200, com uma única admissão e os dois JWTs verificados para a mesma identidade. A troca de aba no navegador continua sendo uma verificação separada.

### Revisão 1 — bloqueios externos

**Ensaio de proxy isolado (19/12, Brasília).** `nginx -t` passou com o fragmento `dnd-93/livekit-logs.conf` em nginx 1.28.3 temporário, escutando somente em loopback e encaminhando ao SFU real. O marcador sintético na query recebeu 401. Dois Chromium na mesma máquina entraram em 323 e 397 ms com emissão de laboratório e trocaram mídia sintética (um áudio remoto por tela, dois vídeos com largura positiva por tela, zero perdas na amostra). Após fechar os WebSockets e o processo temporário, os logs locais tiveram zero ocorrências do marcador, de `access_token=` e do prefixo JWT. Em `docker logs --since 6m livekit`, 30 linhas, zero ocorrências da query e de JWT por padrão de cabeçalho e payload. O teste não passou pelo domínio público, coletores ou redes externas.

Em 19/12/2026 (Brasília), `opex_mesa.get_workbench` indicou `previa: null` e `docker ps --filter name=dndicas --format '{{.Names}}'` mostrou somente `dndicas`. A inspeção de `/etc/nginx/sites-enabled/livekit.nandoburgos.dev` confirmou que os dois servidores ainda herdam os logs. A configuração proposta está no repositório, sem aplicação no host. Nenhuma chamada pública foi iniciada nesta rodada. A emissão de JWT passou a exigir a [liberação operacional](livekit.md#liberação-da-sinalização).

O teste de regressão em `tests/backend/campaigns/call-lifecycle.test.ts` agora executa os handlers de ingresso e remoção com os mesmos documentos no replica set isolado, observa a expulsão antes do cron e confirma HTTP 404 no novo ingresso. O SFU e as identidades são simulados. Continuam faltando as duas contas no lobby HTTPS em redes distintas, uma com UDP bloqueado, o par ICE selecionado e bytes recebidos nos dois sentidos, a reconexão cronometrada, a remoção pelo botão do mestre, a tentativa com o JWT anterior e a inspeção dos logs após a chamada pública.

- V01–V02, V04–V12, V15–V17, V20, V23–V24: há cobertura parcial em testes isolados e no laboratório. Pendente repetir no lobby publicado com Auth.js, Pusher, duas contas, duas prévias, dispositivos reais, interrupção de rede, indisponibilidade de serviços e reinício durante captura. Cronometrar reconexão nessa etapa.
- V03, V18 e V19: pendentes duas redes externas, confirmação de relay e rede com UDP bloqueado, incluindo TURN/TLS 5349.
- V13–V14: revogação no SFU comprovada diretamente. Pendente o fluxo completo pelo botão de remoção da campanha com tentativa de reentrada.
- V21–V22: infraestrutura e card administrativo validados em laboratório. Repetir com autorização e configuração reais na prévia.
