# Módulo: Rede de relacionamentos (DND-139)

Personagens, NPCs, facções, locais, missões, itens e acontecimentos ligados entre si, com natureza, contexto e história. O mestre edita na área
**Rede** da [central de preparação](campaign-preparation.md); cada jogador explora na aba **Rede** do [diário](campaign-journal.md) só o que já lê lá.

Fora daqui: projeções do que pode acontecer, conhecimento individual detalhado, fusão de duplicados e posições salvas no mapa.

## Dados

Não há coleção da rede. O nó **é** a entrada do diário, e a ligação **é** a relação em `draft.relations` da entrada de origem (`journal/relations.ts`).

| Campo | O que é |
|---|---|
| `entryId`, `label` | Destino e descrição curta, como antes |
| `id` | Identidade dentro da entrada. Relação antiga não tem: vale o `entryId` (`relationKey`) |
| `type` | Natureza (`RELATION_TYPES`). Ausente = "Sem natureza definida"; nada é adivinhado pelo texto |
| `mutual` | Vale nos dois sentidos. Sem ele, vai da entrada para o destino |
| `context` | Texto de até 500 caracteres |
| `doubtful` | "Não confirmada" |
| `hidden` | "Só mestre". É diferente da natureza "Segredo", que os jogadores podem ver |
| `since`, `until` | Sessão (e instante) em que começou e terminou. São a fonte do vínculo |

- **O valor padrão fica ausente.** Salvar sem mudar nada não cria versão. Todo código que copia relações usa `relationOf`/`uniqueRelations`: montar
  `{ entryId, label }` à mão apaga o resto, e agrupar por `entryId` apaga o segundo vínculo do par.
- Duas entradas podem ter vários vínculos. "Registrar mudança" encerra um e começa outro na mesma sessão, numa gravação só. Encerrar é história;
  excluir é correção.
- "Com quem está" e "Local" da ficha entram como ligações derivadas, só de leitura. Citação no texto não vira ligação.
- O limite é de `JOURNAL_LIMITS.relations` por entrada, contando as encerradas.
- Apelido nunca cria outro nó. Nomes iguais entre registros só geram o aviso "Possível duplicata", para o mestre.

## Privacidade

`server/network/view.ts` monta tudo por lista explícita de campos, num instante só do banco. "Ver como jogador" (`?as=<membro>`, só do dono) usa a mesma função.

- Do jogador só entra a `publication` das entradas que ele vê, e a ligação só existe quando ele vê as **duas** pontas.
- Vizinhos, caminhos, filtros e contagens são calculados no navegador, sobre o que ele recebeu. Nunca mande contagem ou caminho calculado no servidor:
  diria que há algo escondido.
- `publicContent` tira os vínculos `hidden` da cópia dos jogadores e limpa descrição e contexto: apelidos secretos da entrada **e** de quem eles citam.
  Vale também para o texto alternativo de uma imagem com destino do diário, que vira link (`rewriteJournalLinks`).
  O contexto publicado guarda os links, como o corpo; `view.ts` confere de novo os apelidos de hoje e só então os retira. Não o entregue direto.
- Ocultar um vínculo já publicado fecha as épocas da entrada.
- Numa sessão passada, o jogador só recebe os vínculos da entrada cuja época ele pode ver, a mesma regra do "Na sessão de…" do diário. "Ocultar
  épocas anteriores" vale também aqui.
- Na prévia, o retrato leva `?as=<membro>`: sem isso, a rota entregaria a imagem atual da ficha, que é do mestre.
- Sessão que o leitor não conhece vira "data não informada".
- Vínculo novo segue os dois registros: quem vê os dois, vê o vínculo. O formulário diz quem são antes de salvar. Em entrada pendente, só o vínculo
  alterado é publicado.
- Auditoria e logs levam ids e ações, nunca nomes nem textos.

Um campo novo entra em `view.ts` para o mestre e, só se for do jogador, na lista dele, com caso em `tests/backend/campaigns/network/server.test.ts`.

## API (`/api/campaigns/[id]/network/[[...path]]`)

| Rota | O que faz |
|---|---|
| `GET /` (`?as=`, `?at=<sessão>`) | Nós, ligações e sessões. `at` devolve o que valia ao fim daquela sessão |
| `POST links` | Cria. O `id` vem do cliente: repetir o pedido não duplica |
| `PATCH links/:entry/:key` | Muda só os campos enviados |
| `POST links/:entry/:key/change` | Registra a mudança |
| `DELETE links/:entry/:key` | Exclui |

Escrita só do dono, em campanha ativa, com `If-Match` da entrada de origem, pelo serviço do diário (versão, cópia, épocas, auditoria e `journal.changed`).
A leitura usa `campaigns.play`: não há chave própria no [Perfix](perfix.md).

Na visão de uma sessão, a situação de cada um vem da época dela (`NetworkNight.analyses`: a época guarda o id da análise; com `analysisId` fixado na partida, só ele conta) ou, sem uma, da última
anterior; sem época, não aparece. Duas sessões podem ter o mesmo horário: nunca escolha só pela data. O vínculo também: natureza, descrição, contexto e
marcas são os da época; início, fim e "Só mestre" são os de hoje, porque é na relação atual que ficam as mudanças registradas à mão. O que não está na
época vale pelas datas dele, e o excluído some também do passado. Vínculo sem início registrado aparece, com aviso.

## Análise de sessão

A etapa `wiki` da [análise](campaign-session-analysis.md) propõe `type` junto da relação. Natureza desconhecida é descartada, e o mestre corrige na revisão. Aprovar grava `since` com a sessão. Uma natureza
nova soma um vínculo ao par. A contribuição guarda como cada vínculo entrou (`ties`): desfazer tira só o que continua igual, e corrigir não traz de volta o
que o mestre mudou. O fim de um vínculo nunca é proposto.

## Tela (`components/network/`)

- `NetworkView` é a mesma nos dois lugares. Sem centro, oferece os mais ligados; com centro, abre os vizinhos em lotes ("+N").
- `network/graph.ts` (filtros, vizinhos, caminho) e `network/layout.ts` (anéis) são puros. Quem já tem lugar não se move quando a rede cresce. Em tela larga os anéis se
  abrem para os lados, e, com poucos nós, nenhuma linha passa por cima de outro retrato.
- A câmera anda ao trocar o centro, abrir mais ligações, pedir um caminho ou abrir um par fora da vista; mudança vinda de outra pessoa não a move.
- Uma linha por par. A cor nunca é a única diferença: há ícone, texto, tracejado (não confirmada) e linha apagada (encerrada).
- O caminho só usa vínculo não confirmado quando a pessoa pede, e avisa.
- **Destaque, cursor e seleção vão por contexto.** Os objetos de nó e aresta são reaproveitados (`hooks/useReused.ts`); recriá-los faz o mapa piscar.
- A lista tem as mesmas ações do mapa e é o padrão em telas estreitas.
- Posição na URL (`network/links.ts`): `foco`, `vinculo`, `sessao`, filtros e modo. Na janela da mesa, o estado é local e a sessão abre em outra aba.
- Ao abrir uma sessão, a posição vai em `volta` e `rede`, e a página mostra "Voltar à rede". A linha do tempo usa `volta=rede`.

## Testes

`tests/backend/campaigns/network/` (servidor e módulos puros) e `tests/frontend/campaigns/network/` (tela, preparação e diário).
