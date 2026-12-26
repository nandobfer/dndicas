# Lobby: apresentação da aventura e prontidão do grupo (DND-171)

Quem recebe o convite entende o que vai jogar antes de entrar. Quem entra vê o próximo passo e avisa que está pronto. O mestre vê, sem
perguntar no chat, quem falta. Nada aqui bloqueia o jogo nem coloca alguém na chamada.

Onde fica: regras puras em `presentation/` e `readiness/`; servidor em `server/presentation/` e `server/readiness.ts`; telas em
`components/lobby/`. Convites, vínculos e personagens estão em [Campanhas](campaigns.md).

## Apresentação

Coleção `campaign_presentations` (`models/presentation.ts`), uma por campanha, com o `_id` da campanha.

| Campo | Quem lê | O que é |
|---|---|---|
| `draft` | Mestre | Sinopse (até 1.200), estilo (texto livre, até 80) e o que mostrar do previsto: duração, nível, número de jogadores |
| `suggestion`, `job`, `failure` | Mestre | A última sugestão da IA e o andamento dela |
| `published` | Convidados e grupo | Cópia feita ao publicar, inclusive formato e previsto |

- **Quem não é o mestre lê só por `readPublished`**, que projeta `published` na consulta e monta a resposta campo a campo. O rascunho nem sai
  do banco. Sem publicação, o convite e o lobby seguem como antes.
- **Salvar nunca publica.** Publicar copia o previsto daquele momento. Se ele mudar depois, o mestre vê o aviso e decide publicar de novo.
- **Concorrência:** `revision` muda só com o rascunho; `If-Match` diferente responde 409 `REVISION_CONFLICT`, e a tela mantém o texto digitado.
  O que for escrito durante um pedido também fica, sem salvar.
- **O que não sai** (`server/presentation/privacy.ts`):
  - 400 `PRIVATE_CONTENT`, sem confirmação possível: bloco `[!segredo]` ou `[!revelar]`, link interno do Diário, endereço de arquivo privado.
  - 409 `MASTER_ONLY`: o texto cita o nome ou apelido de um registro do Diário, ou de um NPC, que o grupo inteiro ainda não vê. Visível é o que está na
    cópia dos jogadores (`publication`), nunca o vínculo do rascunho: ele pode ser o segredo. O cabeçalho
    `X-Confirm-Exposure` leva a marca dos nomes lidos: se surgir outro nome, a pergunta volta.
  - Segredo contado com outras palavras não é detectável. A revisão é do mestre, e a tela mostra como o jogador verá.
- **Aventuras guardadas** não levam a apresentação (`reset` em `adventures/registry.ts`).

### Sugestão da IA

Usa o agente **Estruturador de campanhas**, origem de consumo `campaign-presentation`. A chamada recebe nome, descrição, formato, previsto e, da
história do plano, só sinopse, premissa, contexto e tom. **Conflito central, desfechos, capítulos, cenas, NPCs e notas nunca são enviados.** Ao
acrescentar uma parte à história, mantenha `PARTS` como lista fechada.

- Uma geração por campanha, em segundo plano, que pode ser parada. Repetir a mesma `X-Operation` não paga outra chamada, e tentar de novo depois
  de uma falha aproveita a resposta que já tiver chegado. **Gerar outra** (`fresh`) abre uma rodada nova.
- Preenche o rascunho só se ele estiver vazio ou ainda for a sugestão anterior. Texto do mestre nunca é trocado: a sugestão fica ao lado, com
  **Usar sugestão**.
- Se o servidor cair, a posse vence em 60 s e vira falha. Não há retomada automática, porque a chamada pode ter sido cobrada.
- O mestre recebe um motivo escrito pelo app (`PRESENTATION_FAILURES`), nunca o texto do provedor. O jogador não sabe que houve geração.

## Prontidão

`campaign_members.readiness` guarda `{ characterIds, at }`. **Leia sempre por `readyWith`** (`readiness/view.ts`), nunca pelo campo solto. A pessoa
está pronta quando tem ficha ativa, as fichas confirmadas continuam na mesa e `at` é posterior ao fim da última partida.

- Só jogador confirma, e precisa de ao menos uma ficha ativa (409 `CHARACTER_REQUIRED`). Quem tem várias não escolhe uma.
- Desvincular, trocar ou devolver o personagem, liberar a vaga, sair, ser removido e encerrar a partida apagam a prontidão na mesma transação.
  Reabrir a ficha não a devolve. Tudo passa por `hold` na campanha, então "pronto" nunca fica sem ficha.
- **Caminho novo que tira uma ficha da mesa chama `endReadiness`**; o que encerra uma partida, `endGroupReadiness`.
- O histórico reconstruído (`origin: "import"`) não conta como partida encerrada.
- Todos veem quem está pronto. Fichas de outras pessoas e pendências vão só para o mestre. O jogador recebe as próprias e quantos preparados
  estão livres.
- Olhar o app pela conta de outra pessoa não permite confirmar por ela.

## Telas

| Quem | O que vê |
|---|---|
| Convidado | Apresentação, mestre, número de participantes e como poderá ter um personagem. Dos preparados livres, só a quantidade |
| Jogador | **Seu próximo passo**: os caminhos liberados pelo mestre ou, com ficha, **Estou pronto**. Se deixar de estar pronto sem pedir, o motivo |
| Mestre | Presença, personagem e prontidão em sinais separados, "3 de 4 prontos", quem falta, atalhos e **Encontros para este grupo** |

- **Atalhos** abrem a aba Personagens com `CharacterRequest` (`components/lobby/character-request.ts`), pelos mesmos fluxos de sempre. Pedido novo
  é objeto novo.
- **Encontros para este grupo** lê a conta que já existe ([segundo grupo](campaign-adventures.md)) e a resume em `readiness/encounters.ts`. A meta é `goal`, a
  mesma dos ajustes, e a leitura se refaz a cada 30 s. Não altera nada: os ajustes ficam em **Ver ajustes**, um a um.
- O espaço `details` do `CampaignInviteLayout` é opcional, e o Maddox não o usa.

## API

| Rota em `/api/campaigns/[id]` | Uso |
|---|---|
| `GET presentation` | Publicada; para o mestre, também o rascunho e a sugestão |
| `PUT presentation` | Salvar o rascunho (`If-Match`). `saved` é a revisão gravada por este pedido; `master.revision` já pode ser de outra janela |
| `POST`, `DELETE presentation/publish` | Publicar (`If-Match`) e retirar |
| `POST`, `DELETE presentation/suggest` | Pedir e parar a sugestão (`X-Operation`) |
| `GET readiness` | Prontidão do grupo |
| `PUT members/me/ready` | `{ ready }` |

- **Acesso:** `campaigns.play` mais vínculo e papel, sem chave nova no Perfix. Rascunho, publicação e sugestão exigem ser o mestre.
- **Tempo real:** `campaigns.presentation.changed` e `campaigns.readiness.changed` levam só `{ campaignId }`. Rascunho e sugestão avisam apenas o
  mestre. Sem Pusher, a consulta periódica de 30 s recompõe o estado.
- **Auditoria:** ação e tamanho do texto. A sinopse e os nomes citados não entram.
- **Sinais** em [Telemetria](telemetry.md) e [Telemetria da preparação](preparation-telemetry.md).
- **Testes:** `tests/backend/campaigns/{presentation,readiness}.test.ts` e `tests/frontend/campaigns/lobby.test.tsx`. Teste novo que renderize
  `CampaignPage` usa `emptyLobby` (`tests/frontend/campaigns/lobby-api.ts`) para as consultas do lobby.
