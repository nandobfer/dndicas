# Módulo: Cenas na mesa (DND-159)

Como uma cena vai para a mesa, o que acontece quando o mestre edita a que está em jogo e o que fazer com preparações antigas. Vale para a
biblioteca **Cenas** e para o [Escudo](campaign-shield.md).

**Não existe mais "publicar" uma cena.** Ativar troca a mesa num passo. Salvar a cena da mesa aparece para o grupo na hora; salvar as outras
só prepara. "Publicar" continua valendo para o diário.

## Situação de cada cena

`GET /scenes` devolve `state`, calculado no servidor (`server/scene-readiness.ts`). Os textos ficam em `scenes/view.ts`.

| `state` | Selo | Quer dizer |
|---|---|---|
| `active` | Ativa | é o andar inicial da mesa |
| `floor` | Na mesa · andar | outro andar que está na mesa junto |
| `ready` | Pronta | pode ir para a mesa agora |
| `pending` | Pendente | `missing` diz o que impede: mapa, grade, conflito de tokens ou de paredes, inclusive em outro andar do lugar |

- `broken` lista as cenas cujo mapa não existe mais. Elas não derrubam a biblioteca, e o card oferece escolher outro mapa.
- `pending` conta o que está guardado e os jogadores ainda não veem. `live` traz nome e mapa que o grupo vê, quando são outros: **o card
  mostra primeiro o que está em jogo.**

## Ativar (`runSceneCommand`, ação `activate`)

- Um toque, sem confirmação. Só pergunta quando um mapa "Só mestre" iria para a mesa ([regra](campaign-scene-prep.md)).
- Leva os andares do lugar juntos, promove a preparação deles e grava tudo numa transação. Falhou, nada muda.
- Cena já ativa responde sucesso sem mexer na mesa. Outro andar já na mesa só troca o andar inicial e o do mestre: `version` não muda e
  nenhum rascunho é aplicado.
- Andar novo de um lugar em jogo só entra quando o mestre o ativa, e só o rascunho dele é promovido.
- `hooks/useActivateScene.ts` serve Cenas e Escudo: segura o toque duplo, repete com o mesmo `X-Operation` e, sem resposta, relê a mesa antes
  de falar em erro. O pedido **nunca** entra na fila de reenvio.

### Pelo Escudo

`POST plays/:id/current` aceita `activate: { tableVersion, confirmed?, publication? }`. `playOnTable` roda a partida dentro da transação da
mesa (`within`): mudam as duas ou nenhuma. O vínculo é resolvido no servidor e conferido de novo na transação.

- Códigos: `SCENE_UNLINKED` (sem mapa ligado) e `SCENE_LINK_LOST` (o mapa foi excluído).
- `link` no roteiro separa `linked`, `none` e `lost`. Sem mapa ligado, a cena entra em jogo e a mesa fica como está.

## Editar a cena que está na mesa

O servidor decide, nunca a tela. Tokens, paredes, portas, luz, nome e mapa gravam em `live`, e a transação atualiza cena, paredes em jogo e
`campaign.table` juntas (`server/scene-table.ts`).

- Tokens, paredes e luz do editor passam por `commitTable`, a mesma porta da mesa: desfazer, conflito por item, exploração e auditoria são os
  mesmos. O pedido leva `X-Scene`.
- `putOnTable` só avança `table.version` quando o mapa ou a grade mudam, porque aí as coordenadas deixam de valer. Renomear não reconecta
  ninguém.
- **Gravar rascunho numa cena da mesa responde 409 `SCENE_ON_TABLE`.** Acontece quando a cena entrou na mesa com o editor aberto: ele relê e
  mantém o que estava digitado. As janelas de battlemap e de "Levar à cena" enviam `live: true` para dizer que o mestre sabe.
- `SCENE_MAP_PENDING`: a cena guarda outro mapa de antes da DND-159. Resolva as alterações guardadas primeiro.
- Caminho novo que grave numa cena usa `editedGeometry` para ler e `writeLiveBarrier` ou `writePrivateBarrier` para gravar, conforme
  `floorAt`. Nunca grave `draft` numa cena da mesa.

Quem ainda grava em rascunho com a cena em jogo, de propósito: a [distribuição do elenco](campaign-cast-distribution.md) e as fichas que um
[encontro](campaign-encounters.md) reserva.

## Alterações fora da mesa

Cena da mesa com algo guardado (preparação antiga ou elenco distribuído) mostra o painel `PendingChanges`. **Nada é aplicado por ler,
reconectar, editar ou trocar de andar.** O mestre escolhe:

| Ação | Rota | Efeito |
|---|---|---|
| Aplicar na mesa | `POST /scenes/:id/apply` | promove o que está guardado; conflito impede |
| Guardar como nova cena | `POST /scenes/:id/duplicate` | cópia com a preparação inteira, mesmo em conflito |
| Descartar | `POST /scenes/:id/discard-pending` | a cena fica igual à mesa, sem desfazer |

Tokens reservados por encontros aparecem só como contagem e não entram por aqui. Se a cena sair da mesa com algo guardado, isso vale na
próxima ativação, e o card avisa.

## Tempo real

- Mapa ou grade trocados: `notifyScenes` com a versão nova, e todos releem.
- Tokens, paredes, luz e nome: `announceScene` manda `{ kind: "scene" }` por `floors/hub.ts`. A sala relê a geometria e redistribui
  (`resync`), sem cair. Um arraste em curso continua se o caminho ainda vale. Se a releitura falhar, a sala fecha e todos reconectam.
- As projeções por jogador são as de sempre: token oculto, porta secreta, reserva e contagem de pendências nunca saem do servidor.

## Medição

Um registro por tentativa (`server/attempt-meter.ts`): `cenas/ativar` e `cenas/atualizar-ativa`. Veja [produção](deployment.md#ativação-e-edição-da-cena-da-mesa-dnd-159).

## Acesso

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha. Biblioteca de aventuras responde
`ADVENTURE_ONLY`.

## Testes

`tests/backend/campaigns/scene-table.test.ts`, `plays/on-table.test.ts`, `scenes.test.ts` e `realtime-room.test.ts`;
`tests/frontend/campaigns/scenes.test.tsx` e `shield/shield.test.tsx`. `legacy-draft.ts` monta uma cena da mesa com preparação antiga.
Roteiro no navegador: `docs/campaigns/validacao-dnd-159.md`.
