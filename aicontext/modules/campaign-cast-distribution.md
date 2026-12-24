# Módulo: Elenco nas cenas (DND-157)

Aba **Nas cenas** do [elenco da sessão](campaign-cast.md): cada participante do roteiro vai para o rascunho da cena certa. A distribuição
**sem IA** é automática e não custa nada. O posicionamento **com IA** só roda quando o mestre autoriza, vendo antes a estimativa.

**Só o rascunho muda.** Nada aqui escreve em `live`, no combate, nas fichas ou no plano do encontro. Publicar continua sendo um passo do
mestre, e as reservas do [encontro](campaign-encounters.md) (emboscada, reforço) continuam valendo ao publicar.

## Dados (`models/cast-distribution.ts`)

| Onde | O que é |
|---|---|
| `campaign_distributions` | Um por sessão: pedido (`asked`/`done`), posse na fila, análises por cena, autorização dada no preparo (`auto`) e a última escolha (`wantsAi`) |
| `campaign_cast_occurrences` | Uma por ocorrência já decidida: escolha do mestre, proposta da IA e o retrato do último token que gravamos |

- Uma **ocorrência** é participante + vaga + cena do roteiro. Quem entra, onde e o que falta é **calculado na leitura**, nunca gravado.
- O **retrato** protege o trabalho do mestre: token igual a ele pode mudar de lugar sozinho; diferente, o mestre ajustou e ninguém mais
  mexe; ausente, o mestre tirou (ou desfez) e ele só volta com um pedido novo de **Incluir** ou **Voltar ao automático**.

## Regras puras (`cast/distribution/`)

- `resolve.ts`: de `places` do elenco para a cena ligada no plano, sempre por id. Se o encontro já tem cena escolhida, vale a dele. Duas
  cenas do roteiro no mesmo mapa dão um token só por ficha (`shareTokens`). NPC com trecho próprio e também no encontro é uma ocorrência, com as
  regras do encontro.
- `spots.ts`: em que casa alguém cabe. Usa paredes, planta salva do battlemap e áreas marcadas no encontro; não adivinha o que a imagem mostra. Portas
  contam como passagem, mas ninguém fica sobre o vão. Sem planta, a tela avisa. Sem casa livre, a ocorrência fica para revisar.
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
- Cena aberta na mesa fica fora do automático; "Distribuir aqui" grava no rascunho. Com partida em andamento, ou em cena já jogada, nada muda.
- Abrir a tela não grava token nem chama a IA.

### IA (`ai.ts`, `prompts.ts`)

- Um pedido por mapa, com o agente `campaign-structurer` e a origem `campaign-cast-placement`. Vão o roteiro da cena, a planta em texto e códigos
  curtos no lugar de ids.
- A resposta é uma **proposta**: código desconhecido é descartado, casa ruim vai para a livre mais próxima na mesma sala (até 2 casas) e as regras do
  encontro prevalecem. Sem certeza, vira revisão e não muda nada.
- A mesma entrada reaproveita a resposta paga. Uma falha **não repete sozinha**: depois do envio, pode ter sido cobrada, e só o mestre pede de novo.
- Se a cena mudou durante a análise, o resultado é recusado. Se o modelo mudou depois da estimativa, responde 409.
- A autorização do preparo vale **uma análise por cena** da sessão, quando a cena tiver mapa e todas as fichas.

### Registro de cada lote (`metrics.ts`)

Um `logger.info` com `operation` `elenco/distribuir` ou `elenco/posicionar`: elegíveis, resolvidos, pendentes por motivo, ajustes manuais, tempo, falha,
reuso, custo e pedidos sem custo conhecido, ambiente e versão. **Nunca** leva ids, nomes, textos, mapas, posições ou pedidos à IA.
Limite: não há coletor de métricas de negócio; a leitura é pelos logs, e `version` só separa publicações se `APP_VERSION` subir.

## API (`/api/campaigns/[id]/cast/:sessao/distribution`)

`GET` lê. `POST run` (sessão ou uma cena), `edit` (`move`, `hide`, `in`, `out`, `auto`), `estimate`, `analyse`, `auto` e `stop`.

## Acesso e sigilo

- Sem chave nova no [Perfix](perfix.md): a mesma cobertura do elenco. Campanha arquivada é só consulta.
- Proposta, motivo e situação só vão ao mestre. O aviso é `campaigns.cast.changed`, no canal dele, só com `{ campaignId }`.

## Tela (`components/preparation/cast/distribution/`)

- Endereço: `area=sessoes&roteiro=<id>&elenco=cenas`.
- O mapa é o `components/preparation/PlacementStage.tsx`, o mesmo do encontro. Mudança nele vale para as duas telas.
- A janela **Preparar** do elenco tem "Posicionar com IA nas cenas": desmarcada na primeira vez, depois lembra a última escolha da campanha.

## Testes

`tests/backend/campaigns/cast-distribution/` (regras e servidor, com IA simulada) e `tests/frontend/campaigns/cast/distribution.test.tsx`. Testes que passam
pelos gatilhos usam `holdDistributionWorker(true)` para a fila não correr sozinha.
