# Módulo: Montagem do atlas pela IA (DND-155)

Preenche o [atlas](campaign-atlas.md) com o que o mestre já aprovou: lugares, hierarquia, mapas dos materiais, pontos e itinerário. Roda em segundo plano, tudo
nasce "Só mestre", e o que o mestre decidiu nunca é desfeito.

Fora daqui: gerar mapas sozinha, rota percorrida, reler PDF, refazer a [estruturação](campaign-structure.md).

## Quando roda

Uma montagem por campanha. Aprovar a estruturação (`approveItems`), aplicar um capítulo (`applyChapter`) e gravar a preparação de uma sessão chamam `requestAssembly`
**depois do commit**: um erro ali só vai ao log e nunca impede nem desfaz a aprovação. Um pedido durante a montagem marca `again`, e ela confere de novo no fim.
Campanhas já estruturadas usam o botão "Montar atlas com IA", que mostra a estimativa antes.

A fila segue o molde da estruturação (posse renovada, espera crescente). A retomada tem os três pontos de sempre: subida do servidor, leitura da tela e a rotina de
1 minuto, que também acha uma aprovação recente cujo pedido se perdeu.

## Dados (`models/atlas-assembly.ts`)

| Coleção | O que é |
|---|---|
| `campaign_atlas_assemblies` | Uma por campanha: fila, andamento, o que ficou de fora, cenas situadas pela IA e o itinerário criado |
| `campaign_atlas_placements` | Uma por local do diário: o que a IA leu (`claims`, `digest`), o que o mestre decidiu (`by`, `removed`, `unmarked`, `dismissed`) e as dúvidas |
| `campaign_atlas_pages` | Uma por página com mapa: de que lugar é, a leitura e o mapa que saiu dela |

## Etapas (`server/atlas/assembly/`)

Cada uma grava ao terminar: uma falha adiante preserva o que já entrou.

1. **Lugares** (`stages.ts`, agente Estruturador): classifica cada relação em contém, caminho, portal, proximidade ou incerta. Só o texto novo ou mudado vai à IA.
2. **Gravação** (`apply.ts`): uma transação para todos os lugares.
3. **De que lugar é cada mapa**: pelo título e pela descrição que a leitura do material já guardou.
4. **Leitura dos mapas** (`vision.ts`, agente Battlemaps › Detecção e conferência): uma chamada por página, até `ASSEMBLY_LIMITS.maps` por montagem.
5. **Itinerário** (`itinerary.ts`): pela ordem do roteiro, sem IA.

**A IA sugere, o servidor decide** (`atlas/assembly.ts`, puro):

- um código de lugar que não existe é descartado, e um trecho citado que não está no texto vira dúvida;
- dois lugares possíveis ou um círculo deixam o lugar no nível principal, para revisar;
- só vira ponto o nome lido com certeza, que é de um lugar só e cai dentro da imagem. O resto vai para a revisão, **nunca para uma posição inventada**;
- um lugar fora do diário só nasce de um mapa que mostra ao menos dois lugares conhecidos, e vai para a revisão.

## O mestre vence

`decisions.ts` grava a decisão **na mesma transação** da edição feita à mão em `nodes.ts` e `marks.ts`. Uma edição nova do atlas precisa chamar a função correspondente
dali; sem isso, a montagem seguinte a desfaz.

- Mudar quem contém, o nível ou o mapa marca aquele campo como do mestre. Um lugar tirado não volta, e os filhos dele sobem.
- Num lugar posto à mão, a IA só preenche o mapa vazio; outra hierarquia vira sugestão.
- O itinerário editado ou apagado deixa de ser da IA (`journey.revision`).
- O nome é o do diário, e a IA nunca o muda.
- O que a IA cria tem `operation` com o prefixo `atlas-ai:`, que também impede a duplicação.

## Privacidade

- `assemblyWrite` compara o que cada jogador recebe antes e depois. Se algo mudaria, a gravação é cancelada.
- A IA não muda a posição, o nível nem o mapa de um lugar já liberado: sugere na revisão.
- Um local que os jogadores veem num ponto ou numa rota, mas fora do atlas, não entra sozinho: entrar "Só mestre" o esconderia.
- Os mapas nascem "Não conferido", sem imagem dos jogadores.
- `AssemblyDto` só sai para o dono; a tela do jogador nem pede a rota.
- O log leva ids, tempos, falhas e contagens (`placed`, `review`, `corrected`, `maps`), nunca nomes ou textos.

## Custo

Origem de consumo `campaign-atlas`. Uma resposta de texto já paga é reaproveitada na retomada (`payStage`). Na leitura de mapas, o envio é gravado **antes** da chamada:
sem resposta, ela não se repete sozinha, e "Ler de novo" avisa que pode haver outra cobrança. Não mude os prompts da estruturação para servir ao atlas: isso invalida
respostas já pagas.

## API

Em `/api/campaigns/[id]/atlas/assembly`, só para o dono: `GET` (andamento e revisão), `GET /estimate`, `POST` (montar ou continuar), `DELETE` (parar) e
`POST /review` (`accept`, `dismiss`, `retry`).

## Tela

- `AtlasAssembly.tsx`: andamento, estimativa e botões. No atlas vazio, montar é a ação principal e "Criar à mão", a secundária. Sem a IA, vale o caminho manual.
- `AtlasReview.tsx`: o painel "N para revisar". Posicionar abre um rascunho no mapa certo, e salvar o ponto encerra a dúvida.
- `GeneratePlaceMap.tsx`: um lugar sem mapa abre o Battlemaps já com nome e descrição. Nada é gerado sem o mestre pedir.

## Testes

`tests/backend/campaigns/atlas/` (regras e servidor, com IA, S3 e Pusher simulados), os gatilhos nos testes de estruturação, capítulos e sessões, e
`tests/frontend/campaigns/atlas/`.
