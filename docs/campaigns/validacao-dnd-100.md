# DND-100 · Validação das sessões gravadas

**20–21/12/2026 · Linux · worktree da DND-100 sobre `7eb02482`.** A mesa do Opex informou `previa: null`. Não houve publicação de imagem, configuração de proxy, alteração de serviço compartilhado ou gravação de voz pessoal.

## Ensaios locais

### Revisão 4 · publicação breve e participantes durante a recuperação

Passaram os 129 testes selecionados em 23 arquivos, incluindo os ensaios de áudio com FFmpeg e FFprobe locais. `pnpm exec tsc --noEmit` e os diagnósticos dos arquivos afetados passaram sem erros.

- **F4:** dois intervalos na mesma sala, de 100 a 300 ms e de 500 a 700 ms no mesmo segundo. Publicação e remoção chegam duas vezes, sem observação pelo SFU. Com entrada em 520 ms, só o segundo encontro deve ter uma lacuna, iniciada em 520 ms. Sem horário preciso, ambos devem exibir “Lacuna indeterminada” na lista e no detalhe, sem criar segmentos ou participantes. Um terceiro caso verifica a retirada do aviso após resolução por SID.
- **F11:** três participantes persistidos e falha na abertura do storage. A primeira leitura da lista e do detalhe deve mostrar os três durante a recuperação do áudio.
- **F8:** a mesa retornou `previa: null` na quarta rodada. V12–V13 seguem bloqueados por falta da prévia HTTPS. Os testes locais usam serviços simulados; permanecem pendentes a observação do aviso, a comparação dos SIDs e segmentos e a medição das formas de onda durante a desconexão e a readmissão.

### Revisão 3 · sessões consecutivas

Passaram 125 testes em 23 arquivos, com `TEST_RECORDING_AUDIO=1`, FFmpeg e FFprobe locais, dois workers e limite de 30 s por caso. Os serviços externos foram simulados.

- **F1 — limite do contrato:** a seção 5.6 da versão 1 prevê a recepção privada do bruto com excedente, corte físico e descarte. Em `livekit-server-sdk@2.21.0`, `EgressClient.d.ts:152,185`, `startTrackEgress` recebe o destino e `stopEgress` recebe apenas o ID. O destino em `reconciliation.ts` é um arquivo direto no storage. A aplicação não controla cada amostra gravada pelo processo remoto. O ensaio de tons da revisão 2 demonstra o excedente temporário e sua remoção da saída. Impedir que o excedente chegue ao bruto exigiria mudar o caminho de captura previsto no plano. O risco de registro temporário permanece até a parada e a limpeza.
- **F4:** dois encontros na mesma sala e no mesmo segundo. Enquanto a publicação e a remoção forem ambíguas, conservam-se as duas candidatas sem criar lacuna em nenhuma. Uma evidência posterior do SID no segundo encontro permite resolver a associação na reentrega.
- **F10:** simulação de `NoSuchKey` na única faixa, abertura do segundo encontro, novas tentativas e exclusão explícita da mídia pendente do primeiro. O segundo encontro deve permanecer aberto.
- **F8:** `opex_mesa_get_workbench` continua retornando `previa: null` na rodada 3. Sem endpoint HTTPS, V12–V13 seguem bloqueados. Não há medição real dos SIDs, continuidade ou desvio entre faixas nesta rodada.

### Revisão 2 · limites da captura e recuperação

Em 21/12/2026, passaram os 122 testes selecionados em 23 arquivos, com `TEST_RECORDING_AUDIO=1`, FFmpeg e FFprobe locais, dois workers e limite de 20 s por caso. LiveKit, S3 e transporte de eventos foram simulados.

- **F1:** em `recordings/lifecycle.test.ts`, o pedido de pausa congela o trecho autorizado em 2 s. O Egress simulado ainda está ativo na consulta seguinte. O bruto sintético contém 440 Hz por 2 s e 880 Hz por 1 s durante o atraso. O teste compara a duração decodificada com o fim físico confirmado e mede os cruzamentos por zero da cauda e da saída AAC. O ensaio separa o horário do comando do fim da captura. A escrita direta pelo Egress permite que a cauda chegue ao staging privado até a parada; o corte exclui a cauda da reprodução. A medição do provedor real permanece pendente.
- **F4:** publicação e remoção entregues em ordem inversa, com repetição, após finalizar e revogar a admissão. A recuperação deve produzir uma lacuna, manter a sessão fechada e não iniciar Egress.
- **F9:** cinco falhas simuladas de cada tipo (disco cheio, executável ausente, upload indisponível), seguidas da recuperação do mesmo bruto. Com uma segunda faixa válida, a reprodução parcial fica disponível durante a recuperação.
- **F8:** nova consulta à mesa em 21/12/2026 retornou `previa: null`. V12–V13 continuam bloqueados. O roteiro da revisão 1 descreve o ensaio a executar quando houver prévia HTTPS.

### Revisão 1 · interrupção e reconexão

Em 21/12/2026, passaram 117 testes de gravação, chamada, mesa e LiveKit (23 arquivos), mais 67 da central de integrações (12 arquivos). O teste de corte com FFmpeg passou nas duas rodadas e foi contado uma vez. TypeScript sem erros.

O teste `call-continuity.test.tsx` exercita `TableSession`, o provider Hocuspocus e o cache de consultas. O transporte WebSocket em memória recebe um fechamento 1006. Durante a queda o Pusher simulado invalida a revisão 3 e o HTTP simulado devolve a 4. Após a readmissão, um evento antigo não gera outra leitura. A chamada conserva o mesmo elemento de áudio. O teste complementar em `recordings/lifecycle.test.ts` usa MongoDB efêmero e verifica os segmentos durante a desconexão e readmissão da mesa.

**Roteiro V12–V13 na prévia (pendente, `previa: null`):** em campanha de teste, publicar três tons distintos e contínuos (440, 660 e 880 Hz). Anotar revisão, contador, SIDs e identificadores de segmento. Interromper apenas o WebSocket `/ws` da mesa por 15 s, criar um marcador, conferir aviso e avanço do contador nos três clientes. Restaurar o transporte e aguardar o roster. Conferir uma sessão, os mesmos três segmentos, uma captura por SID e o marcador na posição esperada. Encerrar, comparar as frequências antes, durante e depois da queda e medir o desvio entre faixas. Repetir com pausa e atraso de parada: enquanto houver escritor ou bruto, o estado deve continuar pendente. Ao confirmar a pausa, verificar ausência dos brutos no bucket e ausência do tom de pausa na reprodução. Registrar horários, contagens e desvio sem anexar credenciais ou áudio pessoal.

| Ensaio | Evidência | Alcance |
| --- | --- | --- |
| Persistência | `tests/backend/campaigns/recordings/lifecycle.test.ts` com `MongoMemoryReplSet` | Transações reais em banco efêmero. SFU, Egress, Pusher, credenciais e S3 simulados. |
| Corte físico | `tests/backend/livekit/audio-processing.test.ts` com `TEST_RECORDING_AUDIO=1`, FFmpeg e FFprobe no PATH | Uma faixa sintética Ogg/Opus, 2 s a 440 Hz seguidos de 2 s a 880 Hz. Saída AAC/M4A de 2 s, uma faixa de áudio, contagem de cruzamentos ascendentes dentro de 880 ± 25. O teste não mede o relógio do Egress. |
| Interface | `tests/frontend/campaigns/recordings/` em happy-dom | Aviso, pausa, revisão, marcador e duas faixas simuladas. Ao buscar 12 s, o participante com entrada em 10 s deve estar em 2 s. Silenciar e revogar liberam os recursos. |
| Mutação | Transformação Vite temporária, sem gravar mutações nas fontes | Oito casos ficaram vermelhos: simulação, expiração, ausência de JWT, falta de perfil, arquivamento, remoção de membro, câmera e leitura de áudio privado. O caso autorizado continuou verde. As mutações foram aplicadas em conjunto; não houve prova individual de cada entrada da recuperação. |

O teste `reconciliation.test.ts` cobre entrada sem microfone, troca de SID, silêncio, retorno, mudança de sala, revogação, início com resposta perdida e pausa durante o início remoto. Em uma segunda rodada de mutação, remover a recuperação do LiveKit e o disparo pelo webhook derrubou os três casos esperados (subida, cron e webhook). Os demais pontos de entrada não receberam prova individual por mutação.

`pnpm exec vitest run --changed origin/main --maxWorkers=3 --testTimeout=30000` selecionou 156 arquivos. Foram 1.663 sucessos e 11 falhas na primeira passagem, entre limites de tempo e asserções de campanhas, Maddox e Engramind. Os 11 casos passaram nas repetições com um worker, incluindo nova execução isolada das duas travas de turno com `--testTimeout=45000`. Não houve alteração em Maddox nem Engramind. A rodada ampliada antecede os últimos ajustes de recuperação e notificação e a inclusão de testes adicionais.

Na rodada final, **99 testes em 22 arquivos passaram**, incluindo gravações, chamada, LiveKit, card administrativo e FFmpeg. `pnpm exec tsc --noEmit` terminou sem erros. O diagnóstico de 27 arquivos não encontrou erros nem avisos de TypeScript.

## Aceite externo

Todos os casos abaixo estão **bloqueados pela ausência de prévia**. Os testes locais não comprovam o aceite externo.

| Casos | Ensaio a registrar |
| --- | --- |
| V01–V04 | Lobby e mesa sem gravação automática. Mestre e dois jogadores, cada um com sinal distinto antes e depois do início. Conferir três arquivos e ausência dos sinais anteriores. |
| V05–V07 | Marcar, pausar mantendo a chamada e retomar. Buscar pelo marcador e verificar fisicamente a ausência do tom emitido na pausa. |
| V08–V11 | Entrada tardia, troca de dispositivo, saída, retorno e desconexão do mestre. Comparar os períodos com a forma de onda. |
| V12–V14 | Interromper e restaurar Hocuspocus e Pusher separadamente; verificar continuidade da chamada e reconciliação HTTP. |
| V15–V17 | Falha individual, encerramento e reprodução. Medir o desvio entre faixas no início e no fim (meta ≤ 250 ms). Conferir o sinal posterior ao encerramento. |
| V18–V20 | Comparar histórico, detalhe, GET, HEAD e Range como mestre, membro ativo, removido e terceiro antes e depois de compartilhar e restringir. |
| V21–V23 | Confirmar exclusão física de objetos e versões, expiração antes do cron, preservação dos metadados e retomada após interrupção da finalização. |

Antes do ensaio, verificar HTTPS, proteção dos logs, entrega de webhooks, conectividade LiveKit/MinIO, política de versões e bloqueio do bucket, Pusher, Hocuspocus, rotina de recuperação e executáveis de mídia. Capturar lobby, mesa, histórico, pausa, finalização e player sem dados privados. Registrar versões dos navegadores (inclusive WebKit), duração, memória, CPU, tamanho dos objetos e tempo de finalização. O limite anteriormente documentado de 2 CPUs e 2 GiB não comprova capacidade para três participantes.
