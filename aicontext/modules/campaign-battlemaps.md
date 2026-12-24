# Battlemaps · DND-99 (fluxo redesenhado no DND-115)

## Uso

1. Em **Integrações → Agentes → Battlemaps**, ligue a chave **Planta por IA** e escolha um modelo de texto. Em **Detecção e conferência por IA** (opcional), escolha um modelo multimodal que receba imagens. Cada etapa tem a sua chave, independente da outra. Não há cota interna de análises nem de imagens (DND-115). A arte requer o Gerador de imagens (**Integrações → Agentes → Gerador de imagens**) com modelo que aceite referências.
2. Em **Campanhas → Preparação → Mapas → Gerar mapa com IA**, informe nome, ambiente, descrição, dimensões, escala e estilo. O padrão é Interior, 40 × 30, 1,5 m. Pela janela do lugar de uma cena, a descrição e o tamanho sugerido vêm da [própria cena](campaign-scene-prep.md) e ficam salvos nela. **Solicitar planta** cria o rascunho e já reserva a planta numa ação só. A opção de reforço recompõe paredes e vãos com `sharp`. Revise a planta, guarde ajustes, **Aprovar planta** e **Gerar arte**.
3. Na revisão, **Aprovar revisão** é a ação principal: o mestre confere a sobreposição e aprova manualmente. **Conferir com IA** é secundária e voluntária; desligada ou indisponível, mostra o motivo e não bloqueia a aprovação. Se uma análise foi feita, as pendências dela precisam ser decididas antes de aprovar.
4. Para uploads, confirme a grade no editor. No menu do mapa ou na preparação de uma cena, abra o battlemap da versão. **Detectar paredes e portas** é opcional; também dá para desenhar e aprovar manualmente. A entrada pela cena inclui o grafo existente. Segredos desenhados no upload podem ser vistos por jogadores depois da publicação.
5. Use as camadas, a comparação com a versão aceita, o histórico e as ferramentas T12. Para cada ocorrência, confira o local, aceite a sugestão ou mantenha o resultado manual. **Testar passagem** posiciona e move um token local por cliques. Marcadores de luz podem ser ajustados ou descartados e não alteram a iluminação da cena.
6. Guarde os ajustes antes de sair. Com a revisão aprovada, **Salvar mapa** e, em **Aplicar à cena**, escolha cena nova ou existente. A substituição é explícita (chave **Substituir a geometria existente**). Numa cena guardada, a aplicação é preparação privada. Na que [está na mesa](campaign-scenes.md), a janela avisa e o grupo vê o resultado na hora (DND-159).
7. Sem passar por **Aplicar à cena**, a geometria também acompanha a versão do mapa (DND-117). A versão do mapa (`MapVersions`) guarda só arte e grade. `savedGeometry` (`server/battlemaps/geometry.ts`) considera os rascunhos do dono com `data.versionId` igual à versão e `data.lastSaved.asset` igual à arte dela e escolhe o **último Salvar mapa efetivo**, não o documento mais novo: toda edição cria um documento que herda `lastSaved`, então editar sem salvar um rascunho antigo não pode trocar a geometria. `save` grava `data.savedAt` (ISO), que segue junto de `lastSaved` nas revisões seguintes; vale o maior `savedAt`. Rascunhos anteriores ao campo (sem migração) caem em `legacySave`: entre as revisões com `data.saved === revision` (só `save` e `discard` deixam assim), vale a mais recente cujo comando é provado positivamente como Salvar mapa. A prova é a auditoria que a rota grava para cada operação (`AuditLog` `Battlemap`, `details.depois.operation` e `details.depois.action === "save"`), qualquer que tenha sido o corpo; sem auditoria (a revisão é persistida antes e `recordAudit` não propaga falha), a criação ou alteração de `lastSaved` em relação à revisão anterior (só `save` escreve o campo), e, com `lastSaved` inalterado, a assinatura da operação `save` com corpo `{}` ou `null`. O conteúdo não serve de prova: `save` normaliza aprovações anteriores à DND-115 (`approve`), e um descarte sem efeito num rascunho já salvo grava o mesmo estado de um salvamento, com qualquer corpo. **Cena nova** criada na biblioteca com essa versão recebe as paredes e portas como preparação privada, na mesma transação (auditoria `barriers: "battlemap"`), e só a ativação as publica. **Cena existente** usa o botão **Usar paredes do battlemap** no editor de paredes da preparação (comando `battlemap`, mescla com `mergeSaved`, conflito recusado). A falta de parede **ou de vão de porta** liga o botão (`missingFrom`); `mergeSaved` acrescenta paredes novas e encaixa vãos ausentes na parede equivalente da cena (com o estado aprovado), preserva IDs e estado das portas já existentes e trata como conflito parede nova que cruza a cena ou vão que se sobrepõe a uma porta diferente. Uma versão nova do mapa com outra grade não herda a geometria, de propósito, para não desalinhar. Índice parcial `{ campaignId, data.versionId, createdAt }` sustenta a busca.

## Fluxo, aprovação e confirmações (DND-115)

- `battlemaps/flow.ts` (`battlemapFlow`) deriva, de forma pura, as etapas do stepper (Solicitar → Planta → Arte → Revisão → Salvar e aplicar; upload: Detecção → Revisão → Salvar e aplicar), **uma** ação principal por estado, as secundárias (Conferir com IA, repetir etapa), as destrutivas (descartar candidata, restaurar mapa salvo, sempre separadas do avanço) e os avisos. A janela só renderiza o que ela devolve; o stepper apenas consulta etapas.
- `Content.checked` significa só "existe resultado de análise visual". A aprovação do mestre fica em `Content.approval` (`"manual"` sem análise, `"ai"` depois de decidir as pendências de uma análise). `approve()` exige planta ou arte, geometria válida e pendências decididas, mas não exige análise. `save()` exige arte e a versão aprovada (`isApproved`: `approval` ou `checked` legado). Toda mudança de conteúdo (`edit`, resultados de imagem/detecção/conferência) limpa `approval`. A auditoria de `approve` registra `approval`. A origem vem de `analyzed()`/`approvalOf()` (`battlemaps/schema.ts`): um upload legado com `checked` criado só pela pendência manual (`MANUAL_ISSUE`) é aprovação manual, não conferência por IA. Repetir planta, repetir arte e conferir/detectar continuam como ações secundárias mesmo com o mapa salvo. Consultar uma etapa anterior pelo stepper só oferece "Voltar para …"; quando o fluxo avança, a consulta é encerrada. A prévia só recarrega quando o conteúdo muda (reservas de job não a remontam) e mantém a imagem anterior até a próxima decodificar. "Solicitar planta" lembra o rascunho já criado: repetir a confirmação depois de uma falha retoma a planta dele com o mesmo `X-Operation`.
- Sem cotas internas. A duplicidade é contida por `X-Operation`, `If-Match`, `X-Access-Version` e um trabalho por rascunho (`data.job`). `GET availability` devolve `{ plan, vision, image }` com `{ available, reason?: "disabled" | "model" | "provider" | "references" }` e `configurable` (o ator tem `integrations.ai.view`, para o link da configuração), sem saldo. O cliente traduz o código em pt-BR (`unavailableMessage`).
- A configuração é gravada pelo schema estrito sem `campaign`/`user`; a leitura usa `storedBattlemapSettings`, que descarta esses campos de documentos antigos sem perder modelos e instruções.
- Falha de etapa grava `Draft.failure = { stage, code }` além de `error`. O rascunho, a imagem e os ajustes ficam preservados, e a mensagem avisa da possível cobrança quando o pedido saiu.

## Prazos e causas de falha (DND-156)

- `battlemaps/stages.ts` é a única tabela de prazos: 10 minutos para a planta e 3 para arte, detecção e conferência. A execução, a recuperação de trabalhos sem posse (prazo da etapa + 1 minuto) e o aviso na tela leem dela. Não escreva outro prazo em rota, job ou componente.
- A planta roda dentro de `withLongResponse` ([IA](ai.md)): sem isso o `fetch` do Node desistiria aos 5 minutos. Um intermediário do provedor ainda pode cortar antes; nesse caso o código é `provider`.
- A planta tem duas vagas próprias na fila (`lanes`, em `server/media/generations.ts`) e não segura as imagens das outras campanhas.
- `server/battlemaps/failures.ts` define a causa pela **fase** em que a tentativa estava, nunca pelo texto do erro, salvo o limite do provedor (`providerLimited`):

| Código | Causa |
|---|---|
| `timeout` | O **nosso** prazo venceu. Só esta mensagem cita os minutos |
| `provider-limit` | 429, plano ou limite de uso do provedor |
| `provider` | Rede, erro ou prazo do próprio provedor |
| `unreadable` | A resposta não é JSON |
| `contract` | JSON fora do formato |
| `invalid` | Geometria reprovada. Só aqui a tela pede para conferir a descrição e as dimensões |
| `interrupted` | O processo caiu e a recuperação encerrou a etapa. A mensagem só cita cobrança quando o pedido já tinha saído |
| `unavailable`, `failed` | Configuração ou falha interna |

- `finish` encerra o trabalho uma única vez e informa se foi ele: uma resposta tardia não muda o rascunho nem gera outro registro.
- Cada tentativa deixa um registro de log, no sucesso e na falha. Ver [Registros](#registros-dnd-158).
- Nenhuma caixa nativa (`alert`/`confirm`/`prompt`): o catálogo `components/battlemaps/battlemap-confirmations.ts` define título, consequência, ação e variante, e `useBattlemapConfirm` renderiza com `ConfirmDialog` (pending até a mutação responder, erro dentro do diálogo, foco devolvido ao gatilho). Ações de IA avisam da possível cobrança; descartes avisam da perda. A saída com ajustes usa o `PreparationCloseGuard`. `useCampaignBattlemaps.run(cmd, input, { onSuccess, onError })` e `request(setup, options)` (criar + planta).

## Ambientes (DND-154)

- `battlemaps/environment.ts`: **Exterior**, **Interior**, **Misto** e **Subterrâneo**. O pedido (`settings.environment`) e a planta (`plan.environment`) guardam cada um o seu. Sem valor, vale Interior: rascunhos antigos não foram migrados e seguem as regras de antes.
- As listas abaixo descrevem as plantas anteriores à DND-158; as novas estão em [Planta por contornos](#planta-por-contornos-dnd-158). Interior e Subterrâneo usavam salas, aberturas e paredes de contorno. Exterior e Misto (`isOpen`) são terreno contínuo até a borda, que **nunca** vira parede:
  - `paths`: linhas com largura, curvas e diagonais livres;
  - `features`: desenhados e sem bloqueio (objeto, vegetação, água, desnível);
  - `solids`: construção fechada, rochedo ou muro. São os únicos obstáculos que viram parede, porque as paredes comuns da mesa bloqueiam movimento e visão juntos. Um caminho sempre abre passagem por eles;
  - `rooms` e `openings`: só no Misto, com porta entre o cômodo e o terreno. Num Exterior, o que a IA devolver é descartado (`readOpenPlan`, em `battlemaps/open-plan.ts`) sem perder a geração paga. As listas da planta podem vir vazias, mas precisam vir (`paths`, `features` e `solids`; no Misto, também `rooms` e `openings`): sem elas a etapa falha, para um objeto de erro não virar terreno vazio.
- `server/battlemaps/prompts.ts` monta os pedidos da planta e da arte por ambiente. O ambiente confirmado prevalece sobre as instruções do agente. **O nome do mapa não vai à IA**: "A estrada até a cervejaria" traria o destino para o mapa.
- A referência da arte desenha terreno, caminhos, elementos e sólidos. A grade fica centralizada numa imagem de outra proporção e só essa faixa é recortada (`frame`); em terreno aberto, o pedido informa a faixa e as posições em porcentagem da imagem inteira, a partir do mesmo retângulo desenhado (`drawn`, milésimos de célula) e com as casas decimais que esse passo exige na grade: centros diferentes na referência nunca saem iguais no texto. O reforço de paredes ignora rochedos e não faz nada quando a planta não tem paredes.
- `POST /:id/describe` ajusta texto, estilo e ambiente de um rascunho, na etapa **Solicitar**, sem recomeçar. Planta, arte, mapa salvo e cena vinculada não mudam. Mudar o texto só avisa (`planned` guarda o pedido que gerou a planta). Mudar o ambiente exige repetir a planta antes de gerar arte (409 `BATTLEMAP_ENVIRONMENT_CHANGED`); um mapa já aprovado continua podendo ser salvo.

## Planta por contornos (DND-158)

As plantas novas têm `version: 2` (`battlemaps/plan-v2.ts`). As antigas não foram migradas: sem `version`, seguem por `compilePlan` e `open-plan.ts` como antes. A v2 grava `rooms` e `openings` vazios para uma versão anterior do app ainda abrir o rascunho.

- **Formas** (`Outline`): retângulo, elipse, polígono e túnel (linha com largura), em células com decimais. `curve` suaviza; `natural` marca rocha em vez de alvenaria. A grade é só escala.
- `floors`: chão transitável. Pisos do mesmo `group` são um espaço contínuo, sem parede entre eles; grupos diferentes têm parede. Em Subterrâneo e Interior, o que não é piso é rocha ou parede. Em Exterior e Misto, o terreno é aberto e `floors` só existe no Misto, para as construções em que se entra.
- `solids` (pilar, rocha, muro, construção) bloqueiam. `features` só são desenhados, menos o abismo.
- **Abismo** (`chasm`): não é piso na circulação nem no elenco, então separa os dois lados; um `path` por cima é ponte. Na mesa, a beirada é uma parede com `void: true`: barra o token do jogador e não tapa a visão nem a luz (`resolveSightSegments`). O editor de paredes a mostra tracejada.
- `accesses`: boca, passagem, porta, trancada e secreta abrem vão no contorno mais próximo (até 1 célula). Escada, alçapão e chegada (`INNER`) ficam no meio do piso, sem vão. Em lugar fechado, o vão precisa ter outro piso ou a borda do mapa do outro lado: virado para a rocha, é recusado (`outside`). Um piso curto (`sills`), usado na mesa e na arte, liga ambientes que quase se tocam e leva até a borda a saída que para rente a ela.
- `barriers`: `blocks: false` só desenha; `true` vira parede contínua, sem porta, e só ela pode isolar uma área de propósito. Uma porta na barreira só existe se o mestre a criar no editor de paredes.
- `battlemaps/contours.ts` divide as bordas nos cruzamentos, mantém só os trechos entre lados diferentes, simplifica e devolve o mesmo `Graph` da mesa: visão, colisão e editor não mudam. `circulation` percorre o piso a cada 1/4 de célula com um token de 1 célula.
- `battlemaps/terrain.ts` é o leitor único da planta (v1 e v2) para arte, textos, conferência, prévia e [elenco](campaign-cast-distribution.md). Não leia `rooms`, `solids` ou o retângulo envolvente direto.
- A conferência da arte (`compareContour`, em `battlemaps/alignment.ts`) vale nos dois sentidos: aponta o vão que a arte tem a mais e o vão da planta que sumiu, mudou de lugar ou de largura (0,4 célula). Parede no meio do vão conta: duas frestas nas pontas não valem pela passagem, nem quando a detecção não devolve parede entre elas: só trechos que se tocam (0,15 célula) contam como um vão, e uma fresta fora da porta não completa a largura dela, nem encostada na de dentro. Porta secreta nunca é denunciada.

### Problemas e correção automática

- `battlemaps/problems.ts`: cada problema é `{ phase, path, reason }`, com códigos fixos e até 5 por tentativa. `path` leva o índice (`accesses[2].kind`). Nunca guarde o valor recebido, chave desconhecida ou texto da resposta. Mensagem e regra saem de tabelas.
- A leitura só normaliza o inequívoco: chave extra, número em texto, ponto final repetido, lista opcional ausente e sobra de até meia célula fora do mapa. Não inventa piso nem acesso. Uma planta inválida nunca vira mapa vazio.
- Só `contract` e `invalid` admitem correção (`server/battlemaps/repair.ts`): **uma** chamada a mais, ao mesmo provedor e modelo, no prazo da primeira e só com 1 minuto de sobra. Leva a planta reprovada e os problemas. JSON ilegível, prazo, provedor, interrupção e arte nunca repetem sozinhos.
- `amend` não confia na resposta inteira. Compara as duas plantas com a normalização da leitura (`tidy`, em `plan-v2.ts`) e aplica só os elementos apontados sobre a planta reprovada. Se não bastar, aceita acréscimos e, por último, vizinhos a até 1 célula. Cada tentativa é validada por inteiro. Uma correção que só passa mexendo no que estava certo é recusada (`changed`). Um acesso que o erro não apontou nunca muda nem sai, mesmo que a parede dele suma com o ajuste do piso: se a planta não valer com ele, a correção é recusada, porque nada comprova que outro vão por perto liga os mesmos espaços. A exceção é o acesso que já estava errado na planta reprovada, escondido por outro erro (`alreadyWrong`): formato ou posição fora do mapa, ou os demais motivos com o terreno ainda igual ao dela. Esse pode ser corrigido por um do mesmo tipo, mas não sai. Só quando o erro aponta a lista inteira, sem dizer qual, um acesso pode mudar para o mesmo vão (`sameOpening`: mesmo tipo e perto demais para serem dois). Uma porta estreita aponta o acesso que a abriu. Lista ausente continua ausente na mescla, para a leitura reprovar.
- O mestre autoriza na confirmação (**Solicitar planta**, **Repetir planta** e **Preparar tudo** no nível Completo), ligada por padrão. `repair` guarda a autorização e `repaired`, o despacho, gravado antes da chamada. O consumo usa `campaign-battlemap-repair`, e a tela mostra "Corrigindo planta".

### Posse e recuperação

- Quem executa grava `instance`, `claim` e `until` (`server/battlemaps/lease.ts`): 30 s, renovados a cada 10 s. Despachar e encerrar exigem a mesma posse, então só um encerra e a resposta tardia é descartada.
- `server/battlemaps/recovery.ts` roda na subida do servidor, na leitura da tela e na rotina `campaign-battlemaps-recovery` (1 minuto). As duas globais só tocam a própria implantação. Trabalhos anteriores à posse seguem a regra do prazo; as reservas na fila sem `instance` são assumidas só pela produção.
  - Não despachado: volta à fila, até 3 vezes.
  - Arte despachada com os dois arquivos já guardados: conclui sem nova chamada.
  - Arte guardada e armazenamento sem resposta: não se sabe. A etapa segue como "Conferindo a arte guardada" (`verifying`) e só a conferência do arquivo se repete, por até 30 minutos. Só a ausência confirmada (`not_found`) encerra na hora.
  - Despachado sem resultado: `interrupted`, com aviso de possível cobrança. Nunca reenvie.
- `campaigns.battlemaps.changed` vai só ao canal do mestre e só com o ID da campanha. Assistente, lugares e Preparar tudo releem por ele; a consulta periódica fica de reserva.

### Registros (DND-158)

`server/battlemaps/metrics.ts`, `module: "campaign-battlemap"`, com ambiente e versão do app em todos:

| `operation` | Conteúdo |
|---|---|
| `battlemaps/plan`, `image`, `detection`, `review` | Resultado, código, fase, tipo de lugar, tempos, modelo, consumo, problemas (`path` e `reason`) e estado da correção |
| `battlemaps/repair` | O que foi pedido, quantos problemas restaram e a duração |
| `battlemaps/recovery` | `resumed`, `reconciled` ou `interrupted`, se o pedido tinha saído, consumo e a demora desde a queda, não desde o começo da etapa |

- Consumo: `calls` são os envios marcados no trabalho (`dispatched` e `repaired`); `metered`, os que deixaram linha em `AiConsumption`. `inputTokens`, `outputTokens` e `costUsd` só têm valor quando todas as chamadas o informaram; senão são nulos, nunca zero, e a parte conhecida do custo vai em `partialCostUsd`.
- Custo por planta válida: soma de `costUsd` de **todas** as tentativas `battlemaps/plan`, mais as `battlemaps/recovery` com `stage: "plan"` (a queda não deixa registro em `plan`), dividida pelas `battlemaps/plan` com `result: "done"`. Não some `battlemaps/repair`, que já está incluída, e conte à parte os valores nulos.
- Sem ID, nome, descrição, pedido, resposta ou mensagem do provedor.

**Comparação de sete dias.** É leitura da produção: só com autorização do dono, e sem copiar outras linhas do log. Agrupa por ambiente, versão, operação, etapa, resultado e código:

```bash
docker logs --since 168h dndicas 2>&1 | grep -F '"module":"campaign-battlemap"' | jq -s 'group_by([.environment, .version, .operation, .stage, .result, .code])
  | map({environment: .[0].environment, version: .[0].version, operation: .[0].operation, stage: .[0].stage, result: .[0].result, code: .[0].code,
         total: length, custo: (map(.costUsd // 0) | add), custoParcial: (map(.partialCostUsd // 0) | add), semCusto: (map(select(.sent and .costUsd == null)) | length), duracaoMediaMs: (map(.durationMs) | add / length)})'
```

- Retenção: os registros vivem só no log do container (`json-file`, sem rotação nem coletor). **Recriar o container num deploy apaga o histórico**: extraia o resumo antes de publicar, ou a janela começa no último deploy. O Prometheus não recebe estes registros.
- O consumo por chamada fica no banco (`AiConsumption`, sem expiração) e sobrevive ao deploy, mas não diz se a planta valeu.
- Lacunas: um processo morto não registra a etapa em curso, só a recuperação; uma chamada interrompida pode ter sido cobrada sem deixar consumo; assinaturas podem não informar custo; e registros anteriores a esta entrega não têm consumo.

## Contratos e isolamento

- `src/features/campaigns/battlemaps/`: Zod estrito. Nas plantas anteriores à DND-158, ambientes retangulares em células inteiras e aberturas orientadas sobre arestas. `compilePlan` compartilha vértices e converte com `gridToWorld`. Verifica conectividade interna e acesso ao exterior. `validate` usa os limites T12, rejeita sobreposição/cruzamento sem divisão e verifica circulação de uma célula com todas as portas abertas, incluindo secretas. A imagem final usa até 70 px/célula, 8192 px/lado e 32 MP.
- A referência ortográfica omite a grade, fecha visualmente as portas secretas e enquadra a planta nas proporções do modelo. A arte é recortada proporcionalmente. A análise recebe a imagem orientada reduzida a até 2048 px e, em uploads acima de 3072 px, quatro detalhes sobrepostos. O modelo informa segmentos em milésimos de cada eixo do quadro completo e portas em milésimos do segmento. A conversão usa as dimensões orientadas originais. Origem, rotação, escala e margens da grade são preservadas.
- `compare` avalia posição, extensão, orientação, vãos, incerteza, grade impressa e contraste. Limiares iniciais: 0,25 célula para paredes e 0,1 para portas. A detecção nunca escreve no grafo do mestre. Decisões e exclusões usam a assinatura espacial dos segmentos. As revisões guardam base de cena, resultado, pendências, última aprovação e último salvamento. Alterações posteriores à arte são sinalizadas. Uma edição local fica presa à revisão inicial até ser guardada ou descartada.
- `server/battlemaps/command.ts` executa cada comando; a rota e o [Preparar tudo](campaign-ready.md) (DND-138) usam o mesmo.
- `server/battlemaps/route.ts`: `/api/campaigns/[id]/battlemaps/[[...path]]`, `campaigns.play`, identidade própria, membro ativo `owner` e `campaign.ownerId`. A configuração usa `integrations.ai.view/edit`. Leitura de arquivos reautenticada, `private, no-store`, `nosniff`. Não enviar estado para o documento de mesa ou canais de jogadores.
- A coleção `campaign_battlemap_versions` acumula versões imutáveis, inclusive o rascunho e o recibo de cada operação, com índices únicos de revisão e operação por campanha. Mutação exige `X-Operation`, `X-Access-Version` e `If-Match` (0 na criação). `apply` também confere revisão e stamp da cena. `reconcile` mantém paredes equivalentes e dá IDs independentes às novas. Conflitos impedem a mesclagem. Fora da mesa, `writePrivateBarrier` registra o histórico `version: -1` e preserva ambiente, interação, peças, desenhos e a mesa; a notificação vai apenas ao mestre. Na mesa, `apply` exige `live: true` e grava por `writeLiveBarrier`; mapa "Só mestre" pede confirmação.
- `campaign_image_generations` guarda também planta, detecção e conferência. O custo fica registrado no consumo. Origens: `campaign-battlemap-plan`, `campaign-battlemap-repair`, `campaign-battlemap-image`, `campaign-battlemap-detection`, `campaign-battlemap-review`. A identidade vai por `endUser`; o assunto é campanha/trabalho. O despacho é condicional; após despacho a tentativa fica registrada como consumida (`counts`). A retomada segue [Posse e recuperação](#posse-e-recuperação). Para uma nova cobrança, o mestre deve confirmar outra tentativa. Falha de conferência mantém a imagem. A limpeza de candidata descartada exclui uploads e arquivos aceitos ou vinculados à biblioteca.

- A etapa **Detecção e conferência** também confere a imagem do [lugar de uma cena](campaign-scene-prep.md) (DND-136), com a origem `campaign-scene-prep`. `savedGeometry` segue `origin.kept`: uma versão em que só se cobriu uma área usa a geometria aprovada da versão de origem.

## Revisão de portas e conflitos de cena

- Ao aceitar uma parede, os vãos são projetados no eixo da parede anterior. Só uma associação única nos dois sentidos com sobreposição de pelo menos metade do maior intervalo conserva sigilo, tranca e abertura. A confirmação identifica as portas removidas e seus estados. Se a associação for ambígua, mantenha a parede e edite os vãos manualmente para preservar as propriedades.
- Se a cena vinculada mudou, confira a revisão, o mapa e o resumo de barreiras e confirme **Atualizar base da cena**. `POST /:id/refresh-base` verifica a revisão e o `stamp` atuais e atualiza a referência privada sem trocar o resultado salvo. A aplicação continua separada e verifica ambos outra vez.
- A primeira substituição guarda `baseMap` junto à base de barreiras, independentemente da retenção do histórico. Descartar o rascunho também restaura mapa, versão e grade na transação da cena, preservando a geometria ao vivo. A ativação limpa essa base. Na cena da mesa não há `baseMap` novo.

- Enquanto existir `baseMap`, o editor de cenas permite renomear, mas recusa trocar o mapa ou a versão (409). Para liberar a troca, o mestre pode ativar a cena ou usar **Descartar rascunho** em **Paredes e portas**, disponível também sem conflito ao vivo. Se ela já está na mesa, use **Alterações fora da mesa**, em Cenas. Só a projeção privada recebe `pendingMap`.
- No descarte, o editor aguarda a cena da revisão confirmada antes de carregar as barreiras restauradas. Imagem e grade acompanham a nova base. Se a consulta falhar ou outra revisão chegar, o mestre pode recarregar sem perder o nome em edição.
- Após o descarte, o fechamento (inclusive por confirmação já aberta) aguarda a atualização da biblioteca por até 10 segundos. Se a conexão cair ou o prazo expirar, o mestre pode fechar o editor com confirmação para alterações locais ou tentar recarregar. **Preparar** só volta a abrir aquela cena quando a biblioteca recebe a revisão confirmada ou outra mais recente. **Atualizar cena** permite repetir a leitura.
- A revisão mínima do descarte é compartilhada no cache da biblioteca por usuário, campanha e cena. Fechar e reabrir **Cenas** enquanto **Combate → Preparação** está aberta mantém o bloqueio nas duas janelas até a atualização.
Ver [ensaios e limitações](../../docs/campaigns/validacao-dnd-99.md).
