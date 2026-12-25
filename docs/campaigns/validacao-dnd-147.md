# DND-147 · Telemetria para o Prognóstico e revisão integrada da Preparação

A coleta, os sinais e as consultas estão em [Telemetria da Preparação](../../aicontext/modules/preparation-telemetry.md). Aqui ficam a
revisão, as correções e o que foi ou não provado.

## O que é simulado e o que é real

| Evidência | Origem |
|---|---|
| Regras, contagens, privacidade, retomada e fiação da coleta | **Simulada.** Vitest, MongoDB em memória, coletor falso. IA, armazenamento e Pusher substituídos |
| Tempos de tela citados abaixo | **De entregas anteriores**, com as condições de cada uma. Nada foi medido de novo aqui |
| Sinais novos em produção | **Nenhum ainda.** Só existem depois da publicação e do cadastro no Opex |

Não houve teste de carga, navegador real, emulador, chamada de IA nem build do dndicas. O tempo dos testes não é medida de desempenho.

## Defeitos corrigidos

| Defeito | O que a pessoa via | Correção | Teste |
|---|---|---|---|
| F1. Sair da campanha não limpava as permissões do atlas | Quem saía e voltava por convite recuperava lugares, marcas e viagens liberados antes | A saída tira a pessoa de tudo no atlas, inclusive do que ficou retido de um lugar removido | `atlas/privacy.test.ts` |
| F2. Dois registros simultâneos da mesma sessão podiam valer | Sessão duplicada, com risco de pagar a análise duas vezes | O segundo pedido espera e encontra a sessão do primeiro. Vale também para a mesma gravação em dois pedidos | `closing/closing.test.ts` |
| F3. O elenco guardava o controle de quem saiu | A ficha criada depois era entregue a quem não estava mais na campanha | A saída zera o controle, e criar a ficha confere de novo se a pessoa participa | `cast/server.test.ts` |
| F4. A cópia de aventura levava a anotação interna da coleta | Nada na tela. O registro copiado guardava dados da rodada de origem. Surgiu nesta entrega | A cópia não leva a anotação | `adventures/server.test.ts` |

**F2 só se repete em campanha que já guardou a cópia do plano.** Na primeira sessão, gravar essa cópia já fazia os pedidos se esperarem.

### Rodada 1 da revisão independente

| Achado | Correção | Teste |
|---|---|---|
| R1. Sair e voltar enquanto a IA escrevia a ficha devolvia a permissão antiga | A ficha usa o controle gravado na hora de criá-la, dentro da transação | `cast/server.test.ts` |
| R2. Pedidos e retomadas não cobriam todas as operações e misturavam lote com item | Toda rodada conta o pedido na unidade do desfecho, e a retomada diz a causa | `tests/backend/telemetry/preparation.test.ts` e o teste de cada área |
| R3. Envio recusado na confirmação ficava sem desfecho | Quem encerra a reserva conta a recusa ou a falha, uma vez só | `materials/server.test.ts` |
| R4. Leitura parcial perdia o motivo | Vale o motivo da parte que falhou; entre vários, o técnico | `materials/server.test.ts` |
| R5. Outra aba podia fechar o ciclo da reconciliação sem tempo | A decisão que zera encerra o ciclo (refeito em R10 e R13) | `reconcile/server.test.ts` |
| R6. Sair durante a espera impedia medir a abertura seguinte | A área só conta como aberta quando responde ou falha | `tests/frontend/telemetry/preparation-visit.test.ts` |
| R7. Trocar de área gerava mais de uma amostra por minuto | O minuto é de cada área e continua aberto na troca | `preparation-visit.test.ts` |
| R8. O uso ia ao Umami mesmo com Global Privacy Control | O mesmo bloqueio da coleta vale para o uso | `preparation-visit.test.ts` |
| R9. Séries complementares e eventos sem entrega nem leitura definida | O cadastro liga cada um à entrega e diz onde ler | `tests/backend/telemetry/preparation-opex.test.ts` |

### Rodada 2 da revisão independente

| Achado | Correção | Teste |
|---|---|---|
| R2. Cena sem imagem contava o pedido da conferência com a IA, que nunca existiu | A conferência só vira pedido quando a procura acha uma imagem. Parar ou falhar antes encerra só a procura. O mesmo valia para a simulação cuja hipótese deixou de valer: agora termina como cancelada | `scene-prep/server.test.ts`, `coherence/server.test.ts` |
| R10. O ciclo podia usar a hora de uma decisão que não o zerou | Só a mudança que tira a última pendência o encerra com tempo. Duas decisões simultâneas se enxergam (a transação saiu em R13) | `reconcile/server.test.ts` |
| R11. Ocultar a aba congelava a amostra antes do fim do minuto | O máximo fica guardado até o minuto acabar ou a página fechar | `preparation-visit.test.ts`, com a duração publicada |

### Rodada 3 da revisão independente

| Achado | Correção | Teste |
|---|---|---|
| R12. Ao fechar a aba, a amostra do minuto entrava na fila depois do envio de saída | Ela sai na hora, em envio próprio que sobrevive ao fechamento, mesmo com outro lote no ar | `tests/frontend/telemetry/preparation-exit.test.ts`: cliente de verdade, transporte falso, ocultar e depois fechar |
| R13. A coleta relia tudo dentro da transação do mestre, e uma demora ali podia cancelar a decisão | Nada da coleta entra na transação. A leitura que já monta a resposta diz se o ciclo zerou, e uma falha só perde a medida | `reconcile/server.test.ts`: a transação é a mesma com a coleta ligada e desligada, e a decisão vale com a coleta falhando |

### Rodada 4 da revisão independente

| Achado | Correção | Teste |
|---|---|---|
| R14. Uma decisão parcial levava o crédito pelo fim do ciclo se outra aba zerasse as pendências antes da resposta dela | O tempo só sai se nada do que a decisão deixou esperava, ou se outra decisão simultânea o resolveu. Na dúvida, fecha sem tempo | `reconcile/server.test.ts`: a edição entre o commit e a resposta, na decisão e na aplicação, e duas decisões seguidas antes da primeira resposta |
| R15. O envio de saída ainda agendava novas tentativas | O cliente temporário é desligado com o lote já no ar: uma tentativa só | `tests/frontend/telemetry/preparation-exit.test.ts`: 429, 503 e falha de rede com a aba viva e relógio controlado |

### Rodada 5 da revisão independente

| Achado | Correção | Teste |
|---|---|---|
| R16. Uma decisão posterior fora dos lugares pedidos aumentava o tempo do ciclo | O fim é a hora da última decisão que tirou uma pendência necessária para zerar. Decidir em outro lugar, ou proteger um item já resolvido, não conta | `reconcile/server.test.ts`: as duas situações, uma hora depois e antes da primeira resposta, com relógio controlado |

## Revisão por critério

Caminhos a partir de `tests/backend/campaigns/`. Em **negrito**, os casos escritos nesta entrega.

### Importação, preparação e reuso

| Ponto | Evidência |
|---|---|
| Progresso | `materials.test.tsx` e `ready.test.tsx`, em `tests/frontend/campaigns/` |
| Estimativa e teto antes de gastar | `materials`, `scene-prep`, `atlas/assembly`, `ready` e `history`. Preço que falta aparece como parcial, nunca zero |
| Consumo registrado | `tests/backend/telemetry/preparation*.test.ts` e `tests/backend/ai/campaign-consumption.test.ts` |
| Queda sem nova cobrança | Material, elenco, atlas, histórico, cópia e **Preparar tudo** já tinham teste. **Estruturação e sessão contam agora as chamadas à IA** |
| Pedido e arquivo repetidos | `materials`, `adventures`, `ready`, `improvisation`, `history`, `atlas/assembly` |

### Escudo, improviso, encontros, pistas e encerramento

| Ponto | Evidência |
|---|---|
| Autoria do improviso | **Guarda quem incorporou, em que partida nasceu e o que virou cada registro** (`improvisation/server.test.ts`) |
| Improviso não muda o plano sozinho | `improvisation/server.test.ts`, `improvisation/agent-tools.test.ts`, `divergence/server.test.ts` |
| Fichas, ND e iniciativa | `cast/server.test.ts`, `encounters/server.test.ts` |
| Pista do Escudo ao Diário | **Só entra pela mão do mestre, ligada à partida e sem a verdade dela** (`plays/server.test.ts`) |
| Encerramento por resumo | `closing/apply.test.ts` |
| Encerramento por transcrição fictícia | **A cena narrada traz a fala e o falante. A que só foi citada, ou que a IA inventou, fica sem registro** (`closing/apply.test.ts`) |
| Estado histórico e atual | `plays/server.test.ts`, `closing/moments.test.ts` |

### Plano original, história vivida e plano atual

| Ponto | Evidência |
|---|---|
| As três linhas | `divergence/compare.test.ts`, `plan/server.test.ts`, `history/server.test.ts` |
| Aplicação parcial, com o resto pendente | `reconcile/server.test.ts` |
| Edição no meio | `reconcile/server.test.ts`: recusa até o mestre escolher, sem gravar parte |
| Restaurar e desfazer | `reconcile/server.test.ts`, `plan/server.test.ts`: a edição posterior e o que foi jogado ficam |
| Item protegido | **Continua fora de uma nova rodada da IA** (`reconcile/server.test.ts`) |

### Permissões e segredos

| Ponto | Evidência |
|---|---|
| Perda de acesso, em toda área | `world/privacy`, `plays`, `divergence`, `materials`, `atlas/privacy`. **Coerência, histórico e encontros ganharam o caso de quem saiu** |
| Arquivos por endereço | `materials/server.test.ts`, `atlas/privacy.test.ts`, `media-library.test.ts` |
| Avisos em tempo real | Só o identificador da campanha, só a quem pode ler |
| Memória do navegador | **A perda de acesso apaga o que a tela guardou** (`tests/frontend/campaigns/campaigns.test.tsx`) |
| Agente do Opex | **A hipótese "E se…" não aparece em nada que ele lê** (`improvisation/agent-tools.test.ts`) |
| Reconstrução | **O jogador não recebe nada do que foi reconstruído, nem pelo Diário nem por aviso** (`history/server.test.ts`) |
| Reuso | **Não leva nada do grupo de origem nem mexe no que o destino já tinha** (`adventures/server.test.ts`) |

## Desempenho: o que já se sabe

| Área | Evidência existente | Lacuna |
|---|---|---|
| Linha do tempo | 600 itens: quadro mediano de 16,7 ms, 95% até 33,3 ms, pior de 50 ms. Chromium sem janela e API simulada ([DND-149](validacao-dnd-149.md)) | Abertura com API real, celular e Safari |
| Retorno à cena | Volta ao mesmo trecho e foco, sem tempo (DND-149) | Tempo |
| Busca, rede, atlas e calendário | Só funcionamento, sem número | Todos os tempos |

**Nenhum gargalo foi demonstrado, e isso não quer dizer que não exista.** Fora da linha do tempo não há medida. As aberturas, o retorno e a
interação passam a ser medidos em uso real por esta entrega.

## Orçamento da coleta

Com tudo ligado, o processo publica até 1.258 de 1.300 séries e 3.620 amostras. O teste falha acima de 4.500, porque o Prometheus recusa a
coleta inteira acima de 5.000, inclusive as métricas HTTP. Exigiu a versão 0.37.0 de `@nandobfer/integracoes`, já publicada.

## Execução

- **Testes afetados:** 272 arquivos, 4.720 testes passaram e 1 foi pulado. Os arquivos de teste criados ou alterados depois disso, e todos os da
  coleta, rodaram de novo: 27 arquivos, 815 testes, todos passaram. A suíte completa fica para o CI.
- **Depois da rodada 1:** todos os testes de Campanhas e da coleta, no servidor e na tela: 318 arquivos, 5.244 testes passaram e 1 foi pulado.
- **Tipos e lint:** `tsc --noEmit` e ESLint sem erros.
- **Prova por mutação:** 41 trechos desfeitos um por vez, numa cópia: as quatro correções, a limpeza da memória do navegador e as regras de
  contagem. Na primeira passada, 3 não derrubaram nenhum teste (posicionamento parcial, bloqueios preservados e link repetido). Ganharam teste, e
  agora todos derrubam.
- **Mutação da rodada 1:** 13 trechos de R1 a R8 desfeitos um por vez. Um não derrubou nada na primeira passada (duas confirmações simultâneas do
  mesmo envio recusado). Ganhou teste, e agora todos derrubam.
- **Depois da rodada 2:** cenas, reconciliação, coerência, "preparar tudo", divergências, cópias, coleta e todas as telas de Campanhas: 166 arquivos,
  2.405 testes passaram. O caso acrescentado depois passou junto com os de reconciliação e os da coleta no navegador. Tipos e lint sem erros.
- **Mutação da rodada 2:** 17 trechos desfeitos um por vez. Dois não derrubaram nada na primeira passada (decisão fora do pedido com o ciclo já
  zerado, e a entrega ao fechar a página); com os testes corrigidos, os 17 derrubam.
- **Depois da rodada 3:** reconciliação, divergências, coerência, "preparar tudo", histórico, cópias, coleta e todas as telas de Campanhas: 167
  arquivos, 2.398 testes passaram. Tipos e lint sem erros.
- **Mutação da rodada 3:** 12 trechos desfeitos um por vez. Um não derrubou nada na primeira passada (falha só ao encerrar o ciclo) e ganhou teste.
  Outro, a releitura dentro da transação, estava mal montado e foi refeito. Agora os 12 derrubam.
- **Depois da rodada 4:** os testes que dependem do código alterado: 243 arquivos, 4.257 testes passaram e 1 foi pulado. Quatro arquivos da coleta
  ficaram fora dessa rodada e passaram na seguinte. Tipos e lint sem erros. Os 8 trechos desfeitos um por vez derrubam algum teste.
- **Teste instável corrigido:** um caso de cenas falhou uma vez com a máquina carregada. Era só do teste: depois de recarregar os módulos, uma cópia
  do agendador ficava solta e rodava a fila no meio do caso. Reproduzido com 16 s simulados; com a correção, passa na mesma simulação.
- **Depois da rodada 5:** os testes que dependem do ciclo, todos os da coleta, os de divergências e os das telas da Preparação: 24 arquivos,
  367 testes passaram. Tipos e lint sem erros. Os 6
  trechos desfeitos um por vez derrubam algum teste.

## Lacunas

- **Não conferido em navegador.** Os roteiros pendentes de DND-134, DND-145, DND-159 e DND-160 continuam pendentes.
- **IA real não foi chamada.** A qualidade das leituras não foi avaliada.
- **Segredo revelado pelo Escudo** só tem teste de tela, com a API simulada. O servidor do Diário tem o próprio (`journal/reveal.test.ts`).
- **Pista sem entrada ligada:** o caso novo cobre a pista que já tem entrada no Diário.
- **Do registro ao improviso de origem** só há uma chave interna. Nenhuma tela mostra essa ligação, nem a documentação a promete.
- **Estruturação, capítulos e sessões** não têm teto em dinheiro. O custo passa a ser medido.
- **Cobertura do Prometheus:** a DND-108 achou o alvo respondendo em cerca de 55% das amostras. Limita qualquer comparação.

## Depois da publicação

1. Cadastrar no Opex o grupo principal e os complementares de [`opex.json`](dnd-147/opex.json). O do ciclo, só depois do primeiro encerrado.
2. Conferir em Integrações › Telemetria se a coleta está ligada.
3. Esperar algumas dezenas de usos por operação antes de concluir sobre p95. A análise cabe ao Prognóstico.
