# Módulo: Elenco nas cenas (DND-157)

Aba **Nas cenas** do [elenco da sessão](campaign-cast.md): cada participante do roteiro vai para o rascunho da cena certa. A distribuição
**sem IA** é automática e não custa nada. O posicionamento **com IA** só roda quando o mestre autoriza, vendo antes a estimativa.

**Só o rascunho muda.** Nada aqui escreve em `live`, no combate, nas fichas ou no plano do encontro. O elenco aparece quando o mestre ativa a
cena. As reservas do [encontro](campaign-encounters.md) (emboscada, reforço) continuam valendo ao ativar.

## Dados (`models/cast-distribution.ts`)

| Onde | O que é |
|---|---|
| `campaign_distributions` | Um por sessão: pedido (`asked`/`done`), posse na fila, análises por cena, pedidos à IA em curso (`lots`), autorização dada no preparo (`auto`) e a última escolha (`wantsAi`) |
| `campaign_cast_occurrences` | Uma por ocorrência já decidida: escolha do mestre, proposta da IA, o retrato do último token que gravamos e os tokens que ficaram num mapa anterior (`left`) |

- Uma **ocorrência** é participante + vaga + cena do roteiro. Quem entra, onde e o que falta é **calculado na leitura**, nunca gravado.
- O **retrato** protege o trabalho do mestre: token igual a ele pode mudar de lugar sozinho; diferente, o mestre ajustou e ninguém mais
  mexe; ausente, o mestre tirou (ou desfez) e ele só volta com um pedido novo de **Incluir** ou **Voltar ao automático**.

- Na troca de mapa, o token que o mestre ajustou ou publicou fica no mapa antigo e em `left`. O aviso, com acesso aos dois mapas, continua até o mestre
  escolher **Tirar de lá** ou **Manter nos dois** (ou tirar o token por conta própria).
- O que é sobra se **calcula na hora** (`leftBehind`): soma a `left` os tokens de `placed` em mapa que o roteiro já não usa. Assim o aviso aparece mesmo com o
  mapa antigo aberto na mesa, onde a fila não mexe, e some se o mapa voltar ao roteiro. **Tirar de lá** confere isso na própria transação, também nas outras
  sessões, e responde 409 `TOKEN_IN_USE` se o token voltou a ser usado.
- A conferência só vale se ninguém mudar o destino no meio dela. A retirada escreve no plano e no preparo das sessões (`hold.ts`) e na campanha
  (`writeTokens`), para disputar com quem os muda, e a edição do encontro chama `holdPlan`. **Caminho novo que mude em que mapa uma ficha é usada, sem gravar um
  desses três, precisa chamá-lo na mesma transação.** O que ainda não existe não disputa: a primeira edição do roteiro de uma sessão grava o plano (`beforeEdit`),
  e o primeiro plano grava a campanha (`storePlan`). Aplicar a [revisão de paredes](campaign-barriers.md) usa a mesma trava.
- A posição marcada no encontro prende o **token**, e não a linha (`pinnedTokens`, `movableTokens`): nenhuma cena do roteiro que o usa oferece mover, e o
  servidor recusa.

## Regras puras (`cast/distribution/`)

- `resolve.ts`: de `places` do elenco para a cena ligada no plano, sempre por id. Se o encontro já tem cena escolhida, vale a dele. Duas
  cenas do roteiro no mesmo mapa dão um token só por ficha (`shareTokens`), mas cada linha diz a sua própria situação: tirar de uma não tira da outra. NPC com trecho próprio e também no encontro é uma ocorrência, com as
  regras do encontro.
- `spots.ts`: em que casa alguém cabe. Usa paredes, planta salva do battlemap e áreas marcadas no encontro; não adivinha o que a imagem mostra. Numa
  [planta por contornos](campaign-battlemaps.md#planta-por-contornos-dnd-158), o centro precisa estar no piso, e o token não toca parede nem abismo. Portas
  contam como passagem, mas ninguém fica sobre o vão. Sem planta, a tela avisa. Sem casa livre, a ocorrência fica para revisar.
  A forma inteira do token precisa caber na imagem (`insideMap`, a mesma regra do encontro).
- `reconcile.ts`: junta ocorrências, retratos e tokens da cena e devolve só as mudanças. Ordem: posição marcada no encontro, proposta da
  IA, casa livre mais próxima do ponto de referência. Rodar de novo sem novidade não muda nada.
- `view.ts`: grupos, contagens, avisos e o que cada linha oferece. O servidor confere tudo outra vez.
- NPC que está na cena só pelo roteiro entra oculto, com aviso, até o mestre conferir.

## Servidor (`server/cast/distribution/`)

- `request.ts`: `requestDistribution` é o gatilho automático. Fica **depois do commit** de quem chama e nunca o impede. Chamam: fim do
  preparo do elenco, roteiro (edição, preparo, versão), plano, cena ligada, mapa trocado e edição do encontro. **Caminho novo que mude o
  mapa da cena, o roteiro ou o elenco precisa chamá-lo.**
- `worker.ts`: fila no Mongo com posse renovada, uma transação por cena. Pedidos próximos entram na mesma passada. Retomada em
  `recovery.ts`: subida do servidor, leitura da tela e rotina `campaign-distribution-recovery` (1 min).
- `apply.ts` grava tokens, ocorrências e histórico de desfazer na mesma transação, com o estado relido dentro dela.
- Cena aberta na mesa fica fora do automático; "Distribuir aqui" grava no rascunho, e o mestre usa **Aplicar na mesa** em [Cenas](campaign-scenes.md). Com partida em andamento, ou em cena já jogada, nada muda.
- Abrir a tela não grava token nem chama a IA.

### IA (`ai.ts`, `prompts.ts`)

- Um pedido por mapa, com o agente `campaign-structurer` e a origem `campaign-cast-placement`. Vão o roteiro da cena, a planta em texto e códigos
  curtos no lugar de ids.
- A resposta é uma **proposta**: código desconhecido é descartado, casa ruim vai para a livre mais próxima na mesma sala (até 2 casas) e as regras do
  encontro prevalecem. Sem certeza, vira revisão e não muda nada.
- Cada proposta guarda a impressão do roteiro, do mapa e das paredes e portas que a IA leu (`basis`, em `load.ts`). Se um deles muda, ela **não decide mais
  nada** (`isCurrent`) e vale a distribuição sem IA; as escolhas do mestre ficam. Só entra na impressão o que muda a análise: nunca a revisão da cena, que sobe
  a cada token gravado.
- O desenho só mostra o piso: as paredes entre casas livres e o estado das portas vão em `<paredes>`.
- O `id` da proposta é a impressão do pedido (`quote`): outro pedido move os tokens intactos; a resposta reaproveitada não muda nada.
- A estimativa devolve o `quote` de cada cena e `analyse` o recebe de volta. Se o pedido mudou, responde 409 `ESTIMATE_CHANGED`; se mudou já na fila, o worker para
  antes de enviar. A autorização do preparo não tem `quote`.
- Resposta parcial vale para quem veio. Quem faltou aparece na tela, e calcular de novo pede só estes. A que não serve para ninguém não fica guardada como paga.
- A mesma entrada reaproveita a resposta paga. Uma falha **não repete sozinha**: depois do envio, pode ter sido cobrada, e só o mestre pede de novo.
- Se a cena mudou durante a análise, o resultado é recusado. Se o modelo mudou depois da estimativa, responde 409.
- A autorização do preparo vale **uma análise por cena** da sessão, quando a cena tiver mapa e todas as fichas.

### Registro de cada lote (`metrics.ts`)

Um `logger.info` por lote, com `operation` `elenco/distribuir` (uma passada da fila, com quem ainda não tem mapa) ou `elenco/posicionar` (um pedido à IA, com todas as
cenas dele). `queue.ts` grava as cenas do pedido **de uma vez**, com o mesmo `lot`; cada resultado entra em `lots` junto com o estado da análise, e o resumo sai quando a
última cena termina, em qualquer passada. Se o servidor cair entre encerrar o pedido e registrá-lo, a retomada emite o que faltou, mesmo com a sessão já parada. Ela acorda a fila antes: falha ao procurar resumos nunca a impede. Campos: elegíveis, resolvidos, pendentes por motivo, ajustes manuais, tempo, falha,
reuso, custo e pedidos sem custo conhecido, ambiente e versão. **Nunca** leva ids, nomes, textos, mapas, posições ou pedidos à IA.
Limite: não há coletor de métricas de negócio; a leitura é pelos logs, e `version` só separa publicações se `APP_VERSION` subir.

## API (`/api/campaigns/[id]/cast/:sessao/distribution`)

`GET` lê. `POST run` (sessão ou uma cena), `edit` (`move`, `hide`, `in`, `out`, `auto`, `left`), `estimate`, `analyse`, `auto` e `stop`.

## Acesso e sigilo

- Sem chave nova no [Perfix](perfix.md): a mesma cobertura do elenco. Campanha arquivada é só consulta.
- Proposta, motivo e situação só vão ao mestre. O aviso é `campaigns.cast.changed`, no canal dele, só com `{ campaignId }`.

## Tela (`components/preparation/cast/distribution/`)

- Endereço: `area=sessoes&roteiro=<id>&elenco=cenas`.
- O mapa é o `components/preparation/PlacementStage.tsx`, o mesmo do encontro. Mudança nele vale para as duas telas.
- **Mover**, na lista, escolhe o token e leva o foco aos botões de direção: dá para posicionar só com o teclado.
- A janela **Preparar** do elenco tem "Posicionar com IA nas cenas": desmarcada na primeira vez, depois lembra a última escolha da campanha.

## Testes

`tests/backend/campaigns/cast-distribution/` (regras e servidor, com IA simulada) e `tests/frontend/campaigns/cast/distribution.test.tsx`. Testes que passam
pelos gatilhos usam `holdDistributionWorker(true)` para a fila não correr sozinha.
