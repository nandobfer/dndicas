# Módulo: Improviso durante a partida (DND-144)

O mestre pede ao [Agente Opex](opex-agent.md) o que não estava preparado (loja, NPC, rumor, perseguição) e recebe um rascunho privado,
ligado ao que a campanha já tem. Nada entra na história sem ele incorporar, e nada é revelado aos jogadores.

## Três momentos

| Momento | O que grava | Confirmação |
|---|---|---|
| **Preparar** (`prepare_campaign_improvisation`) | rascunho em `campaign_improvisations` | não |
| **Corrigir ou descartar** (cartão ou `update_campaign_improvisation`) | só o rascunho, com revisão | não |
| **Incorporar** (cartão ou `incorporate_campaign_improvisation`) | diário, roteiro ou plano do encontro | **sempre**; no cartão, o próprio formulário é a confirmação |

- O modelo do chat escreve o conteúdo na entrada da ferramenta (`server/improvisation/agent-schema.ts`). **Não há segunda chamada de IA**:
  corrigir, descartar e incorporar não têm custo.
- Não existe ferramenta que publique, revele, inicie combate, marque algo como acontecido ou gere ficha ou imagem. Isso continua nas telas.
- O texto do mestre no cartão é o que vale: a ferramenta incorpora a revisão que o mestre viu e recusa outra.

## O que cada tipo produz

| Tipo | Produz |
|---|---|
| NPC, estabelecimento | registro do diário, com relações, e trecho na cena |
| Comerciante e estoque | dono e loja ligados. O estoque vira tabela no texto do local; o item do catálogo é ligado quando existe. **Sem compra, venda ou baixa automática** |
| Rumor | registro de pista ligado ao lugar; a verdade fica num bloco `[!segredo]` |
| Perseguição, encontro | trecho de encontro com participantes, testes e dificuldade estimada pela mesma conta da [tela de encontros](campaign-encounters.md) |
| Adaptar a cena, recuperar uma pista | troca um trecho que já existe, com o antes e o depois |
| Ajustar a dificuldade | quem fica fora ou volta ao encontro (`units`) |
| Consequências | gancho ou nota privada |

## Incorporar (`server/improvisation/incorporate.ts`)

- Uma transação só, com os mesmos serviços das telas (`createEntryIn`, `placedBlock`, `addSceneIn`, `editEncounterIn`): ou tudo entra, ou nada
  muda. Repetir, mesmo ao mesmo tempo, devolve o primeiro resultado.
- Registros nascem **Só mestre**. O id de cada um é reservado no rascunho, então os trechos já apontam para ele.
- **Nome repetido**: uma correspondência única vem marcada como "usar este"; com mais de uma, o mestre escolhe. Um registro que já existia
  nunca é alterado: o que o improviso dizia dele (texto, estoque e segredo) vira nota na cena, em mais de uma se não couber. **Só no mundo** não
  há onde guardar isso: a combinação é recusada (`IMPROVISATION_LOSES_TEXT`), e o formulário avisa antes.
- **Escolhas presas à confirmação**: a tela e a ferramenta enviam a decisão de cada registro (usar qual, ou criar) e o destino. Se um registro
  escolhido sumir ou mudar de tipo até o clique, a incorporação é recusada em vez de escolher outro.
- **Destino**: a cena em que nasceu, outra cena, cena nova ou só no mundo. Cena já jogada não é reescrita.
- **Partida aberta**: se o roteiro em jogo era o atual, a partida passa a usar o novo e o Escudo mostra o improviso na hora. Havendo outra
  mudança pendente, nada troca sozinho e continua o aviso **Usar o roteiro atual**. `result.play` diz o que houve: `updated`, `pending`,
  `limit` (limite de versões da partida) ou `none`.

## Dentro do tempo (DND-176)

Encurtar a cena, resolver sem luta, recuperar uma pista, ir para o clímax, preencher um tempo, adaptar o restante ou encerrar a sessão. O mestre
escolhe a duração, ou usa a que resta no [ritmo da partida](campaign-shield.md#ritmo-da-partida-dnd-172), e recebe de uma a três opções.

- `prepare_campaign_time_options` (`server/improvisation/time-tool.ts`) guarda **cada opção como um rascunho**, com `time.requestId` em comum.
  Usar uma descarta as outras na mesma transação.
- **O pedido viaja com a mensagem** (`time`, em `improvisation/time.ts`) e fica guardado nela: "Tentar de novo" no chat reenvia o mesmo. Repetir o
  `requestId`, mesmo ao mesmo tempo, devolve os rascunhos que já existem (índice único por campanha, pedido e opção).
- **As opções ficam onde o mestre pediu.** `time.place` leva a sessão e a cena do Escudo (`sceneId` nulo: "Todas as cenas"). O servidor confere no
  plano e ignora a cena que o modelo disser. Só o pedido digitado no chat usa a do modelo, ou a que está em jogo.
- **Com confirmação ligada**, a ação pendente guarda o pedido inteiro e a hora do envio, cifrados como a entrada. Confirmar atende ao mesmo pedido,
  no mesmo lugar, e troca as opções de `replaces`. Se falhar, o agente recebe o pedido de volta para tentar de novo.
- **Quem faz a conta é o servidor.** O total é a soma dos passos. A duração dita pelo mestre vence o relógio. Sem ela:

| Pedido | Tempo disponível |
|---|---|
| Ir para o clímax, adaptar, encerrar | tudo o que resta |
| Encurtar, resolver sem luta, recuperar pista | o que resta, menos o tempo guardado para outras cenas e o epílogo |
| Preencher um tempo | a folga entre o término combinado e o previsto |

  Nos três primeiros, a cena e o epílogo com tempo guardado que o plano não cita entram na soma, uma vez cada. O plano os cita com `cena` ou
  `epilogo` num passo, e deixa uma cena de fora com `opcional`. O passo posto pelo servidor leva `reserved` e segue a reserva; se o mestre muda os
  minutos dele, passa a valer o que ele escreveu. O agente escreve até dez passos; os `reserved` não gastam esse limite, e a nota incorporada
  continua noutra quando o plano não cabe numa. Se nenhuma opção couber, a ferramenta só aceita com `impasse`: o
  cartão diz por que não cabe e mostra a menor saída.
- **Parte do que aconteceu.** `get_campaign_play_context` devolve ao mestre `fatos` com chave (anotação, pista descoberta, cena, luta e saída de
  encontro), vida, espaços de magia, recursos com carga de cada ficha e o que cada personagem sabe. A opção cita chaves, e o servidor recusa a que não é desta partida.
  A chave leva a versão do texto (`factKey`): corrigir uma anotação troca a chave, mesmo com o mesmo registro.
  Os recursos do grupo dividem 80 linhas entre as fichas, com o nome até 80 caracteres, para a saída não ser cortada. A ficha com mais que
  isso, ou com nome cortado, vem com `maisRecursos`, e `personagem` com `pagina` traz todos os dela, com `id` e nome inteiro, em páginas pelo tamanho.
  `relato` é o que o mestre contou no pedido, guardado inteiro em `time.told`.
- **Rascunho vencido não entra** (409 `IMPROVISATION_STALE`): outra cena em jogo, cena citada concluída ou pulada, fato desfeito ou corrigido, estimativa mudada,
  tempo guardado para uma cena ou para o epílogo aumentado (nos três pedidos que vão até o fim) ou mais de 5 minutos a menos do que ele pede. A conferência é feita na transação que grava. Anotação nova, vida do grupo e combate só avisam.
  O prazo conta tempo **jogado**: a pausa não o gasta.
- **Conferi, ainda vale** (`POST :id/revalidate`) refaz a conta com a partida de agora, sem IA: o passo `reserved` passa a ter a
  reserva atual, e o que foi guardado depois entra na soma. **Refazer** envia um pedido novo com `replaces`: os
  rascunhos antigos só saem quando os novos ficam prontos. Com a partida encerrada (409 `IMPROVISATION_ENDED`), sobra a consulta.
- **Incorporar** grava uma nota privada na cena e as novas estimativas (`pace`). A cena cortada vira **opcional**: não é pulada, e nenhuma reserva,
  luta ou pista muda sozinha. As estimativas só valem na sessão em que o plano nasceu.
- **Se o agente não responde**, a cena segue igual e o pedido continua nela (`improvisation/requests.ts`, no navegador), com o motivo, **Pedir de
  novo**, **Editar pedido** e **Desistir**. Enquanto ele trabalha, o cartão confere a conversa no servidor a cada 5 s, sem depender do aviso em
  tempo real, e **Abrir conversa** e **Desistir** ficam à mão. Prontas as opções, a lista da cena é
  lida de novo. O pedido só sai quando ela as traz; se falhar ou vier sem alguma (só tem os 50 rascunhos mais recentes), a cena as lê
  pelo pedido e junta por id, num grupo só, e outro pedido na mesma cena não as tira. Vale também para a opção que sai da lista depois (`siblings` maior que as presentes). Se não der para conferir, ele diz isso e oferece pedir de novo. Editar, conferir, incorporar e descartar não usam IA.
- Limitações: os minutos de cada passo são estimativa do modelo, e o mestre os corrige no cartão. Que a opção não decida pelos personagens depende da
  instrução e da revisão do mestre.

## Foco da tela

- Cada parte da tela publica o que está aberto com `useProvideOpexFocus`: sessão, cena do Escudo, janela do diário e tokens selecionados. A
  mensagem leva só tipo e id. O servidor (`server/improvisation/focus.ts`) confere cada id contra a campanha e o que a pessoa vê, e avisa o
  modelo quando descarta algum.
- O foco vai no fim da mensagem, junto da data, e não muda as instruções fixas. No campo do chat ele aparece em etiquetas que dá para tirar.
- **Improvisar**, na cena do Escudo, usa `requestOpexCompose`: abre o chat que já existe e envia o pedido. Com uma resposta em andamento, ou se
  o envio falhar, o texto fica no campo. Nunca abre um segundo chat.

## Acesso e sigilo

- Sem chave nova no [Perfix](perfix.md): `campaigns.play` nas rotas, mais `campaigns.journal.agent` nas ferramentas, sempre com vínculo ativo e
  **propriedade da campanha**. O jogador não recebe as ferramentas nem pelo nome. Simulação de usuário recebe 404 e campanha arquivada é só
  consulta.
- Tudo é conferido de novo ao executar e ao confirmar. Trocar de campanha com uma confirmação aberta: ver
  [isolamento entre campanhas](opex-agent.md#isolamento-entre-campanhas-dnd-144).
- `campaigns.improvisations.changed` vai só ao canal do mestre, com `{ campaignId }`. Auditoria (`ImprovisoCampanha`) e logs levam ação, tipo e
  contagens, nunca títulos ou textos.

## API (`/api/campaigns/[id]/improvisations/[[...path]]` → `server/improvisation/route.ts`)

`GET /?session=&scene=&request=&status=draft|all`, `GET :id`, `GET :id/preview` (destinos e nomes parecidos), `PATCH :id`, `DELETE :id` (descarta),
`POST :id/incorporate` e `POST :id/revalidate`. Escritas levam a revisão vista em `If-Match`; o atrasado recebe 409. Não há `POST /`: criar é com o agente.

## Tela (`components/improvisation/`)

- `ImprovisationCard` é o mesmo no chat e na lista **Improvisos** da cena. Lê o rascunho atual pelo id, então uma conversa antiga mostra a
  situação de hoje. Fora da campanha, o chat mostra só o aviso de onde abrir.
- **Editar e incorporar ficam dentro do cartão**: a janela comum e os popovers (z-50) abririam atrás do chat (z-70). O `Select` já abre acima.
- O texto em edição fica guardado (`improvisation/edit.ts`) enquanto a página estiver aberta. A cópia sai quando o envio dá certo, mesmo com o
  chat fechado; o que foi escrito durante o envio continua, já sobre a revisão nova.
- `BlockFields`, do roteiro, recebe `campaignId` e as cenas por propriedade e pode ser usado fora do editor do roteiro.

## Testes

`tests/backend/campaigns/improvisation/`, `tests/frontend/campaigns/improvisation/`, `tests/frontend/opex-agent/compose.test.tsx` e
`tests/backend/opex-agent/titler.test.ts`. Conferência no navegador em `docs/campaigns/validacao-dnd-144.md`.
