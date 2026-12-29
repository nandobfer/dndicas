# Módulo: Atlas da campanha (DND-140)

Mapas do mundo ao interior de uma construção, ligados aos locais do [diário](campaign-journal.md). O mestre edita na área **Atlas** da
[central de preparação](campaign-preparation.md); cada jogador explora na aba **Atlas** do diário só o que foi revelado a ele. A IA pode preenchê-lo: veja a
[montagem do atlas](campaign-atlas-assembly.md).

Fora daqui: calendário e passagem de tempo, cálculo de distância ou de rota, névoa pintada e a [rede de relacionamentos](campaign-network.md).

## Dados

O lugar **é** a entrada `location` do diário: nome, texto, relações e "Quem vê" da entrada ficam lá. O atlas guarda só a geografia.
O papel de alguém no lugar é uma relação com identidade própria (`placeRole`, em `journal/relations.ts`): os outros vínculos do par, como uma dívida, não são tocados.

| Coleção (`models/atlas.ts`) | O que é |
|---|---|
| `campaign_atlases` | Uma por campanha. `revision` sobe na transação de toda mudança de hierarquia: duas movimentações simultâneas nunca fecham um círculo. `withheld` guarda quem via os lugares que saíram do atlas |
| `campaign_atlas_nodes` | Um lugar por entrada: quem o contém, ordem, nível (opcional), mapa, imagem do mestre, imagem dos jogadores, cenas e "Quem vê" |
| `campaign_atlas_marks` | Ponto, área, caminho ou rótulo sobre o mapa de um lugar, em pixels da imagem fixada |
| `campaign_atlas_journeys` | `traveled` (rota percorrida) ou `planned` (itinerário), com paradas ordenadas e o traçado entre elas em cada mapa |

- **O destino é do lugar, não do ponto.** Trocar o mapa interno ou renomear vale para todos os pontos daquele registro.
- A versão da imagem fica **fixada**: enviar outra imagem ao mapa na biblioteca não muda o atlas. Trocar por uma imagem de outras medidas
  mostra as marcas sobre a nova antes de salvar e as reposiciona em proporção (`scalePoints`).
- Tirar um lugar do atlas sobe os filhos, apaga as marcas e os traçados daquele mapa e mantém a entrada do diário. A confirmação diz quantos, e o pedido leva
  essa contagem (`placeLossSchema`; em "Tirar imagem", `traces`): marcar ou traçar não muda a revisão do lugar, então a transação confere os números e responde
  409 `PLACE_LOSS_CHANGED` se mudaram, sem apagar nada. Entrada, mapa ou cena excluídos por fora não derrubam o atlas: o mestre vê o aviso.
- Limites em `ATLAS_LIMITS` (`atlas/constants.ts`).

## Privacidade

Tudo nasce "Só mestre". O que sai para cada leitor é montado em **um lugar só**, `server/atlas/view.ts`, por lista explícita de campos. "Ver como jogador"
(`?as=<membro>`, só do dono, `server/journal/view-as.ts`, comum ao Diário e às Sessões) usa a mesma função: se a prévia não mostra, o jogador não recebe.

- **Duas chaves.** Um lugar ou ponto só aparece se ele **e** a entrada do diário forem visíveis para aquele leitor. Revelar o ponto nunca revela
  a entrada. Ponto de lugar oculto também não sai.
- **Tirar um lugar do atlas não revela o que sobrou dele.** Se ele não era de todos e há pontos em outros mapas ou paradas, o "Quem vê" dele fica em
  `withheld` e continua valendo para esses itens. Colocá-lo de volta tira a retenção: o lugar volta "Só mestre", e o mestre o libera ali.
- **Quem sai da campanha perde o que via.** `removeMember` o tira de lugares, marcas, viagens e retenções. Voltar por convite não devolve (DND-147).
- **Cada leitura sai de um instante só do banco** (`atOnce`, transação com `snapshot`). Lugares, retenções, viagens, marcas e entradas lidos em momentos
  diferentes deixariam passar um ponto no meio de uma remoção. Uma consulta nova em `view.ts` recebe a mesma sessão.
- Com o pai oculto, o filho sobe para o ancestral visível mais próximo, sem sinal de que falta algo.
- Parada oculta some e as outras são renumeradas. Só há linha, reta ou desenhada, entre pontas visíveis e vizinhas na viagem original: onde falta
  uma parada, ela se interrompe, porque ninguém fez aquele trecho direto. Vale também para uma parada sem ponto no mapa aberto. Rota sem parada visível não é anunciada.
- **Imagem dos jogadores separada.** `playerVersionId` só sai com a marca "Pode ir aos jogadores" ([conferência](campaign-scene-prep.md)).
  O arquivo vai inteiro, então segredos impressos precisam ser cobertos antes, em "Conferir e cobrir segredos". Essa correção parte da versão atual do mapa na
  biblioteca.
- O mapa abre pela miniatura (`nodes/:id/image?thumbnail=1`), da mesma versão e com o mesmo acesso, e já aceita câmera e marcas ([por etapas](campaign-maps.md)).
- `v` é obrigatório e tem de ser a referência da imagem atual (`image.key` do mapa), na entrada e depois de abrir o arquivo: se o mestre trocar a imagem entre a miniatura e o original, a leitura antiga recebe 404 e o atlas atualizado abre a nova inteira. **Tentar novamente** (e a volta da rede) consulta o mapa do lugar antes de reler, então abre a imagem nova mesmo sem o aviso em tempo real. A espera termina em 10 s: sem resposta, relê a imagem conhecida e o botão volta a valer. O prazo não cancela a consulta, que pode já ser a de um aviso mais recente: a resposta tardia ainda atualiza o mapa, e a tentativa seguinte substitui a que ficou presa.
- A imagem sai por `nodes/:id/image`, com `no-store` e acesso conferido de novo com o arquivo já aberto. Mapa, versão, chave de armazenamento, cenas e
  revisões nunca vão ao jogador.
- `campaigns.atlas.changed` leva só `{ campaignId }`, e o jogador só o recebe quando a mudança altera o que ele vê: uma alteração oculta não dá sinal. Quem
  recebe sai da comparação de `playerViews` (a mesma projeção da leitura) antes e depois da escrita, em `trackAtlas`, na transação dela e com o atlas já
  disputado (`lockAtlas`): o que outra operação fez no mesmo momento não entra na conta. Marcar a imagem de um mapa disputa o mesmo documento, mesmo antes do
  primeiro lugar. `announceAtlas` avisa depois do commit, só quem ainda tem acesso. Nunca deduza os destinatários pelo "Quem vê" do item.
- Auditoria e logs levam ids e ações, nunca nomes nem textos.

Um campo novo do atlas entra em `view.ts` para o mestre e, só se for do jogador, na lista dele, com caso em `privacy.test.ts`.

## Rotas

- Lugar citado em partida ou acontecimento **não prova visita**: `suggestions` propõe, e o mestre confirma ou dispensa. O dispensado não volta.
  O local de uma cena concluída vem da versão do roteiro em uso quando ela foi marcada (`play.versions`), nunca do plano de agora.
- Percorrida é linha contínua; planejada, tracejada. A cor nunca é a única diferença. Um itinerário pode virar rota percorrida.

## Cenas

`POST nodes/:id/scenes` cria uma cena privada a partir de um mapa com grade calibrada, ou liga uma existente. A cena nova e o vínculo são gravados na mesma
transação (`within` de `runSceneCommand`), e repetir o pedido devolve o mesmo `sceneId`. As cenas dos roteiros que citam o lugar aparecem como
"Do roteiro", e as que ainda não têm cena na mesa ficam listadas à parte (`planned`). "Preparar" abre o editor de sempre (`SceneEditorHost`). **Nada do atlas ativa uma cena**: a mesa não muda.

## API

`/api/campaigns/[id]/atlas/[[...path]]`:

- `GET /` (lugares e viagens), `nodes/:id` (mapa, marcas e rotas), `nodes/:id/image`, `places/:entrada` (cartão), `suggestions` (mestre);
- `POST nodes`, `nodes/:id/marks`, `nodes/:id/scenes`, `places/:entrada/people`, `journeys`; `PATCH` e `DELETE` em `nodes/:id`, `marks/:id` e `journeys/:id`.

Escrever exige `X-Operation` (repetir não duplica: a tela mantém o identificador de uma criação até recebê-la confirmada, também entre cliques) e, na edição, `If-Match` com a revisão vista (409 se mudou).

Sem chave nova no [Perfix](perfix.md): ler pede `campaigns.play` e vínculo ativo; escrever, ser dono da campanha ativa. Campanha arquivada é só consulta.

## Tela (`components/atlas/`)

- `AtlasView` serve ao mestre e ao jogador; sem `editor`, é só leitura. Lista, mapa e cartão lado a lado no computador; no celular, Mapa/Lista e folha inferior.
- O mapa é o `MapViewport` dos [mapas](campaign-maps.md). Áreas, caminhos e rotas são desenhados no canvas (`atlas-layer.ts`); os pontos são botões HTML
  (`AtlasPins`), para teclado, leitor de tela e toque.
- **O zoom nunca troca de mapa sozinho.** Aproximar de um lugar com mapa oferece "Entrar em…"; afastar oferece "Voltar a…". O centro e o zoom de cada
  mapa ficam guardados no navegador, e a trilha os devolve.
- "Quem vê" usa botões separados, e não `OptionTabs`: a escolha é gravada na hora, e a seta do teclado revelaria o item sem querer.
- `Element.scrollIntoView` devolve uma `Promise` nos navegadores atuais: nunca a retorne de um `useEffect`.

## Testes

`tests/backend/campaigns/atlas/` (`privacy.test.ts` inspeciona a resposta inteira do jogador) e `tests/frontend/campaigns/atlas/`. Conferência no navegador em
`docs/campaigns/validacao-dnd-140.md`.
