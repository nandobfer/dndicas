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

`GET /?session=&scene=&status=draft|all`, `GET :id`, `GET :id/preview` (destinos e nomes parecidos), `PATCH :id`, `DELETE :id` (descarta) e
`POST :id/incorporate`. Escritas levam a revisão vista em `If-Match`; o atrasado recebe 409. Não há `POST /`: criar é com o agente.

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
