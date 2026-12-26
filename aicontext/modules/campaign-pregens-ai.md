# Módulo: Personagens preparados com IA (DND-170)

"Criar com IA", no banco de [personagens preparados](campaigns.md#personagens-preparados-dnd-168). O mestre diz quantos, o nível e a ideia; a IA
monta o grupo a partir da aventura preparada. Usa a fila, o gasto e o agente ("Estruturador de campanhas") da [estruturação](campaign-structure.md).

**A IA escolhe, o servidor calcula.** Raça, classe, magias e equipamento vêm só do catálogo, e a validação é a mesma da entrevista do Maddox
(`maddox/server/character-build.ts`). Nenhum número da ficha sai do modelo.

**Nada aparece aos jogadores sem aprovação.** O personagem nasce no banco com `review: true`, e `PATCH .../available` recusa esse estado.

## Quem lê o quê

O guia fica em `brief`, na ficha do banco, em três blocos. As respostas saem por lista fechada (`server/pregen-brief.ts`).

| Bloco | Conteúdo | Quem recebe |
|---|---|---|
| `public` | Conceito, função, gancho, relações | Quem vê o personagem no banco |
| `holder` | Motivação, conhecimentos, segredos, como interpretar e lutar | O mestre e quem escolheu. Copiado para a ficha do jogador na escolha |
| `master` | Ligação com a trama, anotações | Só o mestre. **Nunca é copiado** |

- Quem ainda não escolheu não recebe nem a indicação de que existe guia privado. Colega de grupo que abre a ficha de outro também não.
- **Quem escreve texto público não recebe a preparação do mestre.** Vale para nome, conceito, gancho, relações, história e a troca de uma referência:
  recebem no máximo `public` e `offered` do contexto. A composição e o guia leem tudo, e da composição só passam os códigos e a função.
- As fichas da mesa (`party`) só entram na composição: uma ficha ativa pode ser de alguém que ainda não apareceu para o grupo. `offered` é o que os
  jogadores veem no banco, e fica vazio com a escolha de preparados desligada. O nome repetido volta à IA sem dizer de quem é.
- O pedido do mestre (ideia e orientação) entra nos textos públicos. A tela avisa para não escrever segredos nele.
- O que o mestre muda no guia depois da escolha não chega ao jogador.
- Campo novo no guia: decida o bloco pelo leitor e acrescente na lista fechada. Não devolva `brief` inteiro.

## Dados

| Onde | O que é |
|---|---|
| `campaign_pregen_batches` (`models/pregen-drafts.ts`) | Um pedido: quantidade, nível, ideias, estado do grupo e custo |
| `campaign_pregen_drafts` | Um por personagem: estado, falha e rodada de cada parte, o que a IA escreveu, posse na fila e `revision` |
| `campaign_pregens` | A ficha, com `review` e `brief` |

As duas primeiras são deste grupo e não entram na [cópia de aventura](campaign-adventures.md).

## Etapas (`server/pregen-drafts/`)

1. **Grupo**, duas chamadas por pedido. A primeira (`group`) lê a aventura e decide função, raça, classe, origem e a ligação oculta. A segunda
   (`concept`) só vê o que é público e escreve nome, conceito, gancho e relações.
2. **Ficha:** a IA recebe as opções reais. Escolha recusada volta com o motivo e as opções, até duas vezes; depois disso a ficha fica com pendência.
   Raça, classe ou origem que saiu do catálogo é trocada antes, só naquele personagem, e a troca aparece como aviso (`swapped`).
3. **História**, só com o que é público.
4. **Guia**, com o contexto privado da aventura.
5. **Retrato**, só com a aparência pública. Falhar aqui não mexe no resto. O custo tem origem própria (`campaign-pregen-image`).

- Cada personagem anda, falha e é retomado sozinho. Um pedido repetido com a mesma `operation` devolve o mesmo lote.
- **Refazer** troca só a parte pedida. Exige o personagem fora da lista dos jogadores e sem dono; um aprovado volta para a revisão.
- O que o mestre escreve enquanto a IA trabalha fica: a parte termina com a falha `changed`, sem sobrescrever.
- História e guia leem a ficha gravada agora (`digest.ts`), com o que o mestre mudou nela.
- Cada chamada é paga uma vez por rodada. Retomar depois de uma queda reaproveita a resposta guardada.
- `recovery.ts` retoma na subida do servidor, na leitura da tela e na rotina `campaign-pregens-recovery`, de 1 minuto.

## Aprovação (`approve.ts`, `check.ts`)

- Aprovar confere a ficha de novo no servidor e já a disponibiliza. No lote, cada personagem tem o próprio resultado.
- **Impedem:** referência que não está mais no catálogo, escolha obrigatória faltando, falta de ação de combate pronta, texto que não ficou pronto e retrato ausente sem "Usar sem retrato".
- **Só avisam:** equilíbrio do grupo, proficiência que o catálogo não permite confirmar, referência trocada pela IA e magia com dado sem rolagem.
- **Ação de combate** (`pregens/combat-ready.ts`): arma em uso precisa de ataque com bônus e dano, e a ficha precisa de ao menos um ataque com dano. Usa a
  mesma leitura de dano da mesa (`combat/rolls.ts`). Magia que cura, ou que só soma dano a outro ataque, não conta (`strikesOf`, em `check.ts`).
- Aprovar de novo o que já está aprovado devolve sucesso, mas não conta outra aprovação. O pedido leva `operation`, e cada um conta um resultado só, mesmo
  com parte recusada (`firstOutcome`). O personagem guarda o pedido que o aprovou (`approval`): o reenvio que conta primeiro registra essa aprovação, e
  `approval.counted` impede outra contagem depois que o marcador expira (sete dias). Essa conferência tem 2 s: sem confirmação, a medição é
  descartada, e a resposta e o aviso aos jogadores seguem. A tela repete o identificador só quando o pedido anterior ficou sem resposta.
- `pregens/balance.ts` calcula o equilíbrio das fichas, sem IA.
- Retrato "Só mestre" pede confirmação, como no resto do banco.

## Regras de ficha que valem para o app todo

- Arma com a propriedade Munição usa Destreza no ataque e no dano (`buildWeaponAttackAutofill`).
- Classe com a lista de perícias vazia no catálogo escolhe entre todas (`classSkillOptions`): é o caso do Bardo.
- A magia de círculo com dado vira rolagem pronta só nas fichas criadas aqui (`rollSpells`). O bônus aparece apenas nas que pedem jogada de ataque.
- O catálogo não diz para que serve o dado da magia: `spellRollPurpose` lê no texto se ele fere, soma a outro ataque, fere quem conjura ou cura. Só os dois
  primeiros viram linha de ataque nas fichas criadas aqui, porque a mesa rola toda linha como dano.

## API `/api/campaigns/[id]/pregen-drafts`

Só o mestre. A campanha arquivada só lê. `campaigns.play` mais vínculo e papel, sem chave nova no Perfix.

| Caminho | Operação |
|---|---|
| raiz | GET revisão, pedidos, custo e equilíbrio |
| `estimate`, `generate`, `approve` | POST custo antes, criar o grupo, aprovar |
| `batches/[id]/{stop,retry,dismiss}` | POST sobre o pedido |
| `[draftId]/{redo,resume,stop,discard}` | POST sobre um personagem, com `If-Match` ao refazer, continuar e descartar |

O guia é editado por `PATCH .../brief` na ficha do banco, na mesma revisão dela. O texto que ainda não salvou vive acima das abas e conta como rascunho:
trocar de aba não o perde, e fechar a ficha avisa.

## Tela e testes

- `components/preparation/pregens/`: `PregenGenerateDialog`, `PregenDrafts`, `PregenDraftCard`, `PregenBalance` e `PregenBrief`. `CampaignSheetEditor` separa "Todos veem", "Só quem jogar" e "Só você".
- `tests/backend/campaigns/pregen-drafts/`, `tests/frontend/campaigns/pregens.test.tsx` e `tests/frontend/character-sheets/sheet-rules.test.ts`.
- Sinais em [Telemetria da preparação](preparation-telemetry.md).
