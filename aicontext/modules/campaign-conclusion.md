# Módulo: Final da história (DND-173)

O mestre decide se a história continua, terminou ou vira campanha, e publica os textos do final para quem quiser. São quatro coisas diferentes:

| Ação | O que muda | O que não muda |
|---|---|---|
| **Encerrar a partida** ([Escudo](campaign-shield.md#encerrar-e-registrar-dnd-132)) | A partida, que segue para a revisão | A história, a gravação e o formato |
| **Concluir a história** | `campaign_conclusions.status` | Campanha, plano, Diário, gravação. Não arquiva, não publica e não chama a IA |
| **Publicar um texto** | Cria uma entrada no Diário para os destinatários escolhidos | Os outros textos continuam só do mestre |
| **Arquivar** ([campanhas](campaigns.md)) | A campanha vira consulta | Continua sendo a única que bloqueia edições |

- Sem registro, a história está em andamento: não há migração.
- Concluir não impede jogar outra partida. **Mudar de ideia** reabre, e os textos ficam guardados.
- **Virar campanha** só existe na one-shot. Troca `format` com `setPlanning`, a mesma regra da edição, e grava a escolha na mesma transação. O
  previsto (sessões, duração, nível) fica como estava, e a tela oferece revê-lo.
- A decisão aparece depois de encerrar ou registrar uma sessão ("E a história?"), na página da campanha e na página do final. Nada vem escolhido.

## Textos do final

`/campanhas/[id]/final`, só do mestre: resumo final, consequências, destino dos NPCs, momentos marcantes e epílogos. Tudo pode ser escrito à mão, sem IA.

- Um resumo por campanha, um destino por NPC e um epílogo por personagem (`uniqueKey`). Consequências e momentos, quantos quiser.
- Todo texto nasce "Só você vê". Descartado volta, se o lugar dele ainda estiver livre.
- O destino escrito para um NPC **não muda** a situação dele no Diário.
- Regras puras em `conclusion/`; `If-Match` com a revisão do texto (409 `REVISION_CONFLICT`) e `X-Operation` em toda gravação.

## Publicar

- Publicar cria a entrada com `createEntryIn`, na transação que liga as duas: `chapter` para o resumo, `event` para o resto, sempre
  `happened: true`. **Depois disso, a entrada é a única cópia**: corrigir, mudar quem vê e excluir é no Diário. Excluída a entrada, o texto volta a ser
  rascunho do mestre (`withdrawn`, calculado na leitura). O tipo também pode mudar lá: os links para a entrada usam `entry.kind`, o de agora, e nunca o
  tipo com que ela nasceu.
- Um lote vale inteiro ou não vale: texto mudado em outra janela ou destinatário que saiu recusa todos.
- A janela mostra a mudança com ela aberta e **não tira ninguém sozinha**: o texto mudado pede para conferir a versão atual, e quem saiu da campanha
  segura o lote até o mestre desmarcá-lo. As outras escolhas ficam.
- Sem resposta do servidor (falha de rede), o lote pode já ter valido: a janela deixa repetir o **mesmo** pedido, com o mesmo `X-Operation`, sem pedir
  conferência. Se o servidor recusar ou o mestre mudar uma escolha, voltam as regras acima.
- Destinatário sugerido: o epílogo, para o jogador do personagem; os outros, para o grupo. Personagem sem jogador fica **sem** sugestão, e o mestre escolhe.
- A confirmação lista por pessoa o que ela vai ler e avisa quando o texto se baseia em algo que ela ainda não lê (`hiddenSources`) ou em anotação de
  sessão (`fromMasterNotes`). O aviso depende da origem citada: um texto escrito à mão não tem origem.

## Recordação (Diário)

Aba com a capa e os textos publicados, começando pelo epílogo de quem lê.

- `GET /api/campaigns/[id]/journal/recollection` lê com `journalVisibilityFilter` a cada pedido. Mudar a visibilidade, sair da campanha e **Ver como**
  valem na hora, sem regra própria.
- Quem não tem nada a ler não vê a aba (`recollection` no resumo do Diário) nem recebe aviso no canal. Nunca diga que há textos que a pessoa não pode ler.
- O selo "História concluída" (`concluded` no DTO) vai só para o mestre.

## Sugestões da IA (`server/conclusion/`)

Só quando o mestre pede. Usa o Estruturador de campanhas, na origem `campaign-conclusion`.

1. **Ler** (`read`): o que foi vivido, por `loadReading` do [histórico](campaign-history.md): Diário marcado como acontecido, resumo e fatos das sessões e análises
   **aprovadas**. Funciona sem gravação. O plano não jogado não entra.
2. **Escrever** (`write`): textos a partir dos fatos, cada um com os códigos em que se baseia.

- Fato sem citação conferida é descartado, e texto sem fato também. A exceção é o epílogo, que é criação, e a tela diz isso.
- Passando de `CONCLUSION_LIMITS.facts`, os fatos mais antigos ficam de fora, e a tela diz quantos.
- Pedir de novo troca só as sugestões em que o mestre não tocou (`mergeProposals`). O descartado não volta igual.
- Se a rodada trocar a sugestão que está aberta para corrigir, ou ocupar o lugar do texto que o mestre escreve, a janela guarda o que foi digitado e
  oferece mantê-lo no lugar da nova, usar a nova ou, se o lugar estiver livre, guardar como um texto novo. Se o que está no lugar já foi publicado, a janela não
  salva: mantém o texto para copiar e leva à entrada do Diário.
- As entradas criadas pelo final **não voltam como fonte** (`sources.ts`): a IA leria a própria sugestão como fato.
- Fila e posse em `campaign_conclusions`. Cada resposta fica em `campaign_structure_stages`: tentar de novo ou retomar não paga duas vezes.
- Continuar a história, virar campanha, parar ou arquivar no meio interrompe sem gravar sugestão. Arquivar encerra a rodada na própria
  transação (`interruptConclusion`), e o worker segura a campanha (`hold`) ao gravar as sugestões. Assim os dois disputam o
  mesmo documento, mesmo que o arquivamento tenha aberto antes de a rodada existir.
- Retomada na subida do servidor, na leitura da tela e na rotina `campaign-conclusion-recovery`.

## Dados, acesso e telemetria

| Coleção | O que guarda |
|---|---|
| `campaign_conclusions` | Um por campanha: situação, última escolha, revisão e a rodada da IA |
| `campaign_conclusion_items` | Os textos do final, com origem e, depois de publicados, a entrada do Diário |

- Com a história concluída, o mestre pode [jogar novamente com outro grupo](campaign-adventures.md#jogar-novamente-com-outro-grupo-dnd-179).
- Nenhuma das duas vai para a [biblioteca de aventuras](campaign-adventures.md) nem para as campanhas que nascem dela.
- API em `/api/campaigns/[id]/story`: `GET` (decisão), `GET conclusion`, `POST choice`, `propose`, `stop`, `publish`, `items`, `PUT items/:id` e
  `POST items/:id/discard|restore`.
- Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha. O curinga e a simulação de outro usuário não dão acesso. Arquivada, só leitura.
- Auditoria e tempo real levam só ids e contagens, nunca título nem texto.
- `story.close`, `story.publish`, `dndicas_campaign_story_choices_total` e `dndicas_campaign_story_review_seconds` em [telemetria](telemetry.md);
  `story.propose` e a área `conclusion` em [telemetria da preparação](preparation-telemetry.md).

Testes: `tests/backend/campaigns/conclusion/` e `tests/frontend/campaigns/conclusion/`.
