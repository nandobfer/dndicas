# Conferência da sessão e "Preparar tudo para jogar" (DND-138)

Uma tela que junta o estado de tudo o que a sessão precisa (roteiro, elenco, lugares, documentos e encontros) e um coordenador que
pede às filas existentes só o que falta. Abre em **Conferência**, no roteiro (`area=sessoes&roteiro=<id>&conferencia=sim`).

## Estados

**Não são gravados**: `ready/rules.ts` (puro) os calcula do que cada tela já sabe (`server/ready/sources.ts`). Um recurso novo na
preparação entra ali, sem copiar o estado dele para outro lugar.

| Estado | Quando |
| --- | --- |
| Pronto | dá para jogar |
| Ausente | ainda não existe |
| Bloqueado | falta uma escolha do mestre ou outro recurso |
| Aguardando conferência | foi escrito pela IA ou vai aos jogadores, e o mestre ainda não aceitou |
| Ajustar | o trecho do roteiro mudou depois que o recurso ficou pronto |
| Preparando, Falhou | o que a fila do recurso diz |

- `stamp` é a impressão do **trecho que originou** o recurso, não do recurso. `campaign_ready_marks` guarda a impressão aceita: a do
  clique do mestre ou a da primeira vez em que ele apareceu pronto (`auto`, que não vale como aceite).
- A impressão de um lugar é o texto de que sai a descrição do mapa (`placeSource`, a mesma função nos dois): título, resumo, terreno dos
  encontros, leitura e desenvolvimento.
- **A marca do lugar é gravada ao escolher e ao ligar o mapa** (`server/scene-prep/ground.ts`), e não na primeira leitura: se o roteiro mudou
  antes de a conferência ser aberta, o mapa já aparece em Ajustar. Vale o texto de quando o mapa foi escolhido (`ground` no preparo do lugar);
  o de um mapa do Battlemaps feito com a descrição da IA é o que ela leu. Há uma marca por mapa ligado (`of`), então trocar e voltar, até por
  uma versão restaurada, traz a marca certa. O mapa e a ilustração têm marcas separadas: ligar uma ilustração
  nunca tira o mapa de Ajustar. Quem ligar mapa ou imagem à cena por outro caminho precisa chamar `markLinked`.
- A primeira leitura só guarda a marca do que ainda não tem uma, como os mapas ligados antes da DND-138.
- O encontro de combate só fica pronto se a cena dele **e o mapa dela** ainda existem (`usableScenes`, a mesma regra que deixa iniciar).
- "Ajustar" só avisa. **Nada é refeito sozinho**: o mestre abre e muda, ou marca **Continua valendo**.
- Conferir devolve o `stamp` visto: se algo mudou no meio, a conferência é recusada.
- O que só aparece em cenas fora do [caminho de duração](campaign-routes.md) escolhido (`out`) fica à parte: não é pendência, e a rodada só o prepara se o
  mestre pedir por ele ou pela cena (DND-175).
- O que só aparece em cenas já jogadas sai da conta. Sessão jogada ou em andamento é só consulta.

## O coordenador (`server/ready/worker.ts`)

- **Não gera nada**: chama roteiro, elenco, lugares, Battlemaps e registros do diário pelos mesmos comandos das telas. Não crie um caminho
  de geração aqui.
- Ordem: roteiro; depois elenco, lugares e documentos. Encontros não são preparados sozinhos: ficam para o mestre conferir.
- Níveis: **Narrativo** (roteiro, fichas e registros, sem imagem), **Reuso** (mais os mapas e imagens que já existem) e **Completo** (mais a
  geração do que faltar).
- **Para onde há decisão humana** (`waiting`): a planta de cada mapa espera a aprovação antes da arte, e a arte espera a conferência.
- No nível Completo, `repair` autoriza até uma [correção automática](campaign-battlemaps.md#problemas-e-correção-automática) por planta.
- O que está pronto, em revisão ou aprovado nunca é pedido de novo (`wanted`).
- Rascunhos de mapa de rodadas anteriores ficam em `drafts`, por cena, separados dos passos: continuam conhecidos, mas **só andam** quando a
  rodada nova inclui a cena e é Completa. Ligar à cena um mapa já salvo não gera nada e vale também no Reuso.
- A estimativa traz `pending`, quantos recursos a rodada pediria **com ou sem custo**: é ele que libera "Preparar".
- Custo: soma do que tem preço. O resto aparece como "sem estimativa", **nunca como zero**. Com teto, o que não tem preço conhecido fica de
  fora e diz por quê; o teto impede etapas novas, não interrompe a que começou.
- Uma rodada por sessão (`campaign_ready_runs`), com posse e lease. `X-Operation` identifica a rodada, e cada pedido às filas usa uma
  operação derivada dela: uma queda não abre outro rascunho nem gera de novo.
- Imagem que pode ter sido cobrada só se repete com o clique do mestre naquele item.
- **Parar** não pede mais nada; o que já foi enviado termina na fila do próprio recurso.
- Retomada na subida do servidor, na leitura da tela (a cada 15 s, no máximo) e na rotina `campaign-ready-recovery` (1 min).
- Na one-shot, [Preparar one-shot](campaign-oneshot.md) começa esta rodada em cada sessão, com o que resta do teto (DND-174).

## Abrir a mesa

Sempre um clique, com confirmação e a lista do que falta. Leva à mesa com o Escudo nesta sessão (`rememberShield`; dentro da mesa,
`requestOpenShield`). **Não publica cena, não revela documento e não começa partida**, e "Preparar tudo" também não faz nada disso.

## API e acesso

`/api/campaigns/[id]/ready/[sessionId]/[[...action]]`: `GET`, `POST estimate`, `check`, `start` (202) e `cancel`. Sem chave nova no
[Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha. `campaigns.ready.changed` vai só ao mestre, com a campanha.
Auditoria e logs levam ação, nível e contagens.

## Testes

`tests/backend/campaigns/ready/` e `tests/frontend/campaigns/ready/`.
