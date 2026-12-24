# Módulo: Preparação do lugar das cenas (DND-136)

Cada cena do [roteiro da sessão](campaign-sessions.md) pode ganhar um mapa jogável, uma imagem de ambientação ou os dois. O mestre escolhe a
imagem no que a campanha já tem, recorta, cobre segredos, decide se ela pode ir aos jogadores e liga o resultado ao roteiro. Só o mestre vê.

**A cena nasce privada**, e a mesa não muda. Só corrigir ou trocar a imagem de uma cena que [já está na mesa](campaign-scenes.md) aparece na hora, com aviso. A IA só sugere: não escolhe origem, não confirma grade,
não decide o que os jogadores podem ver e não gera arte sozinha.

## Dados

| Onde | O que é |
|---|---|
| `campaign_scene_preps` (`models/scene-prep.ts`) | Uma por cena do roteiro (`_id` = id da cena no plano). `origin`, `image`, `review` e `scene` têm estado e falha próprios; `tasks` é o que falta à fila |
| `campaign_scene_inspections` | Respostas já pagas da conferência por IA, por imagem e modelo. Outra cena com a mesma página as reaproveita |
| `campaign_scene_descriptions` (`models/scene-description.ts`) | Descrição do lugar, uma por cena (DND-154). `request` é o pedido do mestre; `suggestion` é a última resposta da IA |
| `campaign_map_assets.exposure` e `campaign_media_assets.exposure` | `master` ("Só mestre") ou `players` ("Pode ir aos jogadores"). **Sem valor é "Não conferido"**: os arquivos antigos não foram migrados e continuam publicáveis |
| `campaign_map_assets.origin` | De onde a imagem saiu e o recorte. `kept` aponta a versão cuja geometria continua valendo quando só se cobriu uma área |

As medidas de recorte e cobertura são **frações da imagem inteira já girada**. As áreas que a IA aponta são da imagem **original**: passe por
`turnedArea` antes de desenhar ou comparar.

## Regras puras (`scene-prep/`)

- `candidates.ts`: ordem mapa da campanha → material → biblioteca, pelo nome e pelas páginas citadas, sem IA.
- `edit.ts`: contas do recorte, iguais na tela e no servidor. `keepsGeometry` (só cobriu) mantém grade e paredes; recorte ou giro pede nova
  calibração. `hiddenBy` diz se um segredo já foi coberto ou ficou fora do recorte.
- `view.ts`: situação do lugar em uma linha e a etapa em que a janela abre.

## Servidor (`server/scene-prep/`)

- `extract.ts` desenha a partir do **arquivo original**. Do PDF, só a área pedida, com até 4.096 px no maior lado. Vale o limite dos mapas (8.192 px por lado
  e 32 megapixels). Mapa em vídeo só entra inteiro.
- Cada recurso é criado com operação fixa (`place:<cena>:<turno>:…`): retomar depois de uma queda acha o que já existe, sem duplicar.
- "Tentar de novo" refaz só a origem ou a imagem que falhou. **A conferência paga nunca é repetida sozinha**: se caiu depois de enviada, fica
  "interrompida" e o mestre decide.
- Parar uma troca devolve tudo o que estava pronto (`image.before`): tipo, origem, recorte, mapa, ambientação e conferência.
- O mapa só ganha a versão nova, e a ambientação só entra na biblioteca, quando a troca termina: os arquivos são enviados antes como
  pendentes e promovidos na mesma transação que conclui o lugar (`conclude` no worker). Uma troca que falha ou é parada não muda a imagem
  atual do mapa nem aparece na biblioteca. A imagem da biblioteca usada inteira como origem nunca é apagada.
- Cada tentativa envia a ambientação e o arquivo do mapa com registro e chaves próprios, e só ela os descarta (`discardImage`, `discardAsset`), depois que o envio terminou. Assim,
  uma passada que perdeu a posse não apaga a imagem que outra concluiu, e o registro existe enquanto um arquivo ainda pode chegar. Parar não
  apaga arquivos: a passada em andamento percebe e limpa o que enviou. Se o servidor cair, a rotina de 1 minuto
  apaga o que ficou pendente há mais de um dia (`cleanPlaces`: ambientação e arquivo de mapa), sem depender de outro envio na campanha, e
  informa no resultado o que removeu (só o registro que não existe mais), a exclusão tentada que não terminou e, à parte, o que só aguarda a vez no
  lote ou o prazo da nova tentativa. A exclusão que deu erro é conferida no banco:
  se o registro saiu, conta como removida; se a consulta também falhar, aparece como "sem confirmação". Se só a contagem do que resta falhar, o resultado das exclusões continua valendo e a rotina avisa isso. Quando o banco falha antes
  de tentar apagar, nada conta como exclusão: o que ficou aparece aguardando, com o aviso de que parte da limpeza não começou. Um arquivo que o armazenamento recusa vai para o fim
  da fila e não segura os outros. Os envios em andamento e as imagens promovidas ficam.
- `inspect.ts` usa a etapa "Detecção e conferência" do agente [Battlemaps](campaign-battlemaps.md): uma chamada por imagem, com o teto que o
  mestre autorizou para o lote. Consumo na origem `campaign-scene-prep`.
- `link.ts` cria a cena privada e a liga ao roteiro em uma mudança do plano. Exige imagem conferida e grade calibrada. Se o roteiro já usa
  outra cena, pede confirmação e a antiga continua na lista. O pedido leva em `seen` a cena e a revisão do roteiro que a tela mostrou: se
  outra janela mudou o vínculo, nada é criado nem trocado (409).
- A cena já criada só é reaproveitada quando as duas imagens têm as **mesmas coordenadas** (`sameCoordinates`: mesma origem, recorte e giro,
  ou só cobertura). Medidas iguais não bastam: um giro de 180° as mantém e deixaria as paredes no lugar errado.
- `swapSceneMap` troca só a imagem de uma cena, junto com paredes, portas e luz, na preparação privada. Pode ser desfeita em **Paredes e portas**.
- A rotina `campaign-scene-prep-recovery` (1 min), a subida do servidor e a leitura da tela retomam as paradas.
- `server/scene-preview.ts` calcula a visão de um ponto ou token na cena em preparação, com paredes e luz do rascunho. Não grava nada.

## Descrição do lugar (DND-154)

**Criar com Battlemaps** abre com a descrição espacial da cena, e não com o resumo narrativo, que fica só para consulta. O mestre escreve à
mão ou pede à IA; nada é gerado ao abrir a janela.

- `server/scene-prep/describe.ts` faz uma chamada com o modelo da etapa **Planta** do agente [Battlemaps](campaign-battlemaps.md), sem as
  instruções dela, que pedem salas. Consumo na origem `campaign-scene-description`.
- A IA recebe dois blocos sem links nem IDs. **Cena** é a fonte do lugar: título, resumo, trechos em voz alta, desenvolvimento e o "Lugar" dos
  encontros. **Contexto** só ajuda a interpretar: sessão, capítulo, cenas vizinhas, locais citados e história da campanha. Notas, pistas, criaturas
  e táticas não entram, porque o mapa vai inteiro aos jogadores.
- A resposta traz o ambiente, a descrição e o que ficou **fora do mapa** (destinos, interiores vistos de fora), para o mestre conferir.
- **O texto do mestre nunca é trocado em silêncio.** A resposta só preenche o pedido se o texto e o ambiente não mudaram desde a solicitação; senão, fica
  como sugestão, com **Usar sugestão**. `filled` guarda a revisão que a IA preencheu: quem escreveu sobre ela ainda salva, e o texto dele vale.
- **O tamanho vem na mesma chamada (DND-156).** A IA recebe só a escala, nunca as colunas e linhas do formulário, e devolve `columns` e `rows`. Cada eixo
  é um inteiro de 2 a 120; um tamanho ausente ou inválido não é ajustado nem lido do texto: a descrição paga fica, `suggestion.size` é `null` e a
  tela pede para conferir as medidas.
- **O tamanho ajustado pelo mestre também não é trocado.** `sizedBy` guarda quem definiu as colunas e linhas do pedido: `ai` quando
  a resposta as preencheu, `master` quando um salvamento as mudou, inclusive ao aceitar uma sugestão. De `master` não volta, mesmo que uma sugestão
  coincida com elas. Sem o campo, só o 40 × 30 do formulário em branco é livre. O tamanho só é preenchido junto com a descrição.
- **A sugestão de tamanho guarda a escala que a IA recebeu** (`distance` e `unit`), e as medidas mostradas são as dela. Se a escala do pedido mudou,
  nada é preenchido, e o botão passa a ser **Usar tamanho e escala sugeridos**: os eixos nunca são aplicados sozinhos em outra escala.
- Reabrir usa o que está salvo, sem outra chamada. Se a cena mudou depois da sugestão, a tela avisa.
- **A chamada paga não é repetida sozinha.** `operations` guarda toda geração aceita na cena: repetir um `X-Operation`, mesmo antigo, não paga de novo. A posse dura 1 minuto e é renovada enquanto o
  processo vive; vencida, a leitura ou a rotina `campaign-scene-prep-recovery` a transforma em falha, e o mestre decide.
- **Confirmar e parar valem para o que estava na tela.** Se o texto ou o ambiente mudou com o aviso aberto, a tela pede nova confirmação. `stop` leva em
  `X-Operation` a geração exibida (`generation` no DTO); se outra já começou, responde 409 `DESCRIPTION_CHANGED` e ela segue.
- Acesso e cena são conferidos antes de pagar e de novo ao gravar a resposta. Se a campanha foi arquivada ou a cena foi jogada nesse meio-tempo, o
  pedido fica como estava e a geração termina em falha. A gravação é uma transação que segura a campanha, o roteiro e a entrada ligada à cena
  (`holdOpen`): arquivar ou marcar como jogada ao mesmo tempo colide, e quem perde é refeito. Nenhum dos três muda, nem a `revision` da campanha.
- O texto ainda não salvo fica no `localStorage` (`scene-prep/description-drafts.ts`), por usuário, campanha, cena e **aba**, até o servidor confirmar
  aquele texto ou o mestre o descartar. Reabrir o traz de volta sobre a revisão em que foi escrito. A identidade da aba fica no `sessionStorage` e é
  segurada por Web Locks: uma aba duplicada ganha outra, e o texto de uma aba que já fechou passa para a próxima que abrir a cena. A transferência
  segura a trava da origem; se a aba dona reabriu, o texto fica com ela. Sem Web Locks (página sem HTTPS), o texto fica no `sessionStorage`: sobrevive à
  recarga, cada aba só recupera o próprio e fechar a aba o descarta.
- A tela (`usePlaceDescription`) salva sozinha e antes de pedir a planta ou de fechar. Se outra janela mudou o texto, mostra os dois e o mestre
  escolhe. Cena já jogada ou campanha arquivada: só consulta.

## O que vai aos jogadores

O arquivo do mapa vai inteiro para o jogador (DND-107): rótulos e portas secretas impressos aparecem mesmo no escuro. Por isso:

- Ativar uma cena, trocar o mapa da que está na mesa, apresentar uma imagem ou usar o Escudo com algo "Só mestre" responde 409 `MASTER_ONLY` até o mestre confirmar
  (`server/exposure.ts`, `MasterOnlyCheck.tsx`). O servidor confere; a tela só pergunta.
- **A confirmação vale só para o que a janela mostrou.** A tela envia `X-Publication` (`publicationStamp`: cada andar, com a versão
  do mapa e a marca) junto com `X-Confirm-Exposure`. Se qualquer andar mudou, a resposta é 409 `PUBLICATION_CHANGED` e a janela pergunta de
  novo. Sem `X-Publication`, a confirmação é ignorada.
- **A conferência vale só para o arquivo mostrado.** `review` marca o arquivo de `image.versionId`, junto com a revisão, em uma transação. A
  calibração posterior do mesmo arquivo conta; se o mapa ganhou outra imagem, `replacedBy` avisa e ligar responde 409 `IMAGE_CHANGED`.
- As imagens de origem saem com `no-store`: outra sessão no mesmo navegador não as recebe.
- No diário não há confirmação: a imagem "Só mestre" é recusada (400) em `nextPublication`, por onde passa toda cópia pública, e ao revelar um
  trecho. As imagens que os jogadores já viam não impedem salvar.
- Marcar "Só mestre" no que já está na mesa **não tira** a imagem de lá; a resposta traz `shown` e a tela avisa.

Um caminho novo que mostre imagem ou mapa aos jogadores precisa chamar `requireExposed` ou `requireSharedImages`.

## API

`/api/campaigns/[id]/scene-prep/[[...path]]`: `GET sessions/:sessão`, `source`, `maps/:id/scenes`, `:cena/description`; `POST estimate`, `start`, `exposure`,
`:cena/choose`, `inspect`, `retry`, `cancel`, `review`, `link`,
`:cena/description/save`, `generate` e `stop` (com `X-Operation`), e `maps/:id/correct` (com `X-Operation`). `If-Match` leva a revisão vista; 409
se mudou. `GET /api/campaigns/[id]/scenes/[sceneId]/preview` responde a prévia.

## Acesso e sigilo

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada. Jogador recebe 403,
simulação de usuário 404, e campanha arquivada é só consulta. `campaigns.scene-prep.changed` vai só ao canal do mestre. Auditoria e logs
levam ação, contagens e códigos, nunca nomes nem textos do material.

## Tela (`components/preparation/scene-prep/`)

- No roteiro, cada cena mostra a situação do lugar e abre a janela; **Lugares** prepara até 20 cenas. Se a consulta falha, o roteiro continua
  e oferece nova tentativa.
- `PlaceWindow` tem cinco etapas: Origem, Imagem, Jogadores, Mapa e Conferir. Grade, paredes, portas e luz continuam nos editores de sempre.
- O visor de materiais tem **Recortar**, e o menu de um mapa tem **Corrigir imagem**, que pode levar a correção às cenas que a usam; as que estão na mesa aparecem marcadas.

Ligar ou trocar o mapa de uma cena do roteiro pede a [distribuição do elenco](campaign-cast-distribution.md) (DND-157), só no rascunho.

## Testes

`tests/backend/campaigns/scene-prep/` e `tests/frontend/campaigns/scene-prep/`. IA, storage e Pusher são simulados. Conferência no navegador em
`docs/campaigns/validacao-dnd-136.md`. A descrição do lugar está em `scene-prep/description.test.ts` (servidor) e em
`tests/frontend/campaigns/place-description.test.tsx` (tela).
