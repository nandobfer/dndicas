# Módulo: Materiais da campanha (DND-127)

Área "Materiais" da [central de preparação](campaign-preparation.md): o mestre envia livros, mapas, notas, planilhas, áudios e links,
acompanha a leitura de cada um, organiza, pesquisa e abre a fonte na página, seção, linha ou instante exato. Só o mestre vê.
É separada da [biblioteca de imagens](campaign-media.md): coleções, rotas e chaves de storage próprias, para que nenhum caminho de
compartilhamento alcance o livro dele. Criar registros do mundo e do plano a partir daqui é papel da [estruturação](campaign-structure.md) (DND-128).

**O conteúdo lido é o que a fonte diz**, nunca um fato confirmado do mundo.

## Dados (`models/materials.ts`)

| Coleção | O que é |
|---|---|
| `campaign_materials` | Identidade permanente: título, pasta, categoria e prioridade (`suggested` ou do mestre), versão atual, `revision` |
| `campaign_material_versions` | Um arquivo recebido: tipo real, SHA-256, estado, fase, contagens, posse do worker |
| `campaign_material_parts` | Página, seção, bloco de linhas, imagem ou trecho de áudio. **Unidade de leitura, retomada e cobrança** |
| `campaign_material_marks` | Capítulos, seções, tabelas, fichas, mapas, imagens e referências cruzadas |
| `campaign_material_conflicts` | Pares divergentes com as citações e a decisão do mestre |

**Referência à fonte** (contrato usado pela [estruturação](campaign-structure.md)): `{ materialId, version, part, start?, end?, at? }`, em
`materials/references.ts`. Abre sempre a versão citada; havendo outra atual, a tela avisa e oferece "Procurar na versão atual". Nunca é
trocada em silêncio. Se o material foi juntado a outro (`movedTo`), a referência segue para a versão que ele virou.

## Recebimento

- Arquivo: reserva (`POST uploads`), envio direto ao storage por URL assinada e confirmação (`complete`), que confere tamanho,
  assinatura e tipo reais. Confirmar de novo não duplica. Cancelar só apaga o arquivo se a reserva ainda não foi confirmada. Texto
  colado e link têm rotas próprias.
- SHA-256 igual na campanha: duplicata, sem nova leitura (índice único, vale também para envios simultâneos).
- ZIP (`receive.ts`, `readers/zip.ts`): lido em fluxo; recusa `..`, caminho absoluto, atalho, senha, ZIP dentro de ZIP e expansão
  suspeita, contando os bytes de verdade. Cada entrada válida vira um material; a recusada aparece com o motivo.
  Depois de uma expansão suspeita nada mais é aberto, mas cada item restante é listado como não examinado. `skipped` guarda os
  primeiros 500; `skippedCounts` conta todos, por motivo.
- Link: `safeFetch` (`src/lib/net/safe-fetch.ts`, também usado pela cópia de retratos) valida e fixa o IP público, revalida cada
  redirecionamento e limita bytes e tempo. Fica uma cópia; o endereço com parâmetros é apagado depois dela.
- Limites em `MATERIAL_LIMITS` (`materials/constants.ts`). A fila de envio (`hooks/useMaterialUploads.ts`) vive fora dos componentes:
  trocar de área não a interrompe.

## Leitura

| Formato | Como | Usa IA |
|---|---|---|
| PDF com texto | `pdfjs-dist`, por página | Não |
| Página digitalizada e imagem | página desenhada → agente "Leitor de materiais" | Sim |
| DOCX, HTML e link, TXT, Markdown, XLSX, CSV | blocos com títulos e tabelas | Não |
| Áudio | cortes e transcrição das [sessões gravadas](campaign-recordings.md) | Sim |

- Nativo ou digitalizado é decidido **por página**. O texto nativo nunca é trocado pelo da IA: numa página mista, o que ela leu entra
  depois dele, a partir de `aiFrom`, e a tela mostra os dois separados. Títulos e tabelas que ela reconhece valem também quando estão
  no texto nativo, mesmo que ela não acrescente nenhum texto.
- Capítulos e seções vêm do sumário do PDF; sem ele, do tamanho da letra. Os títulos que a IA reconhece (`Heading.ai`) completam um
  sumário parcial, na ordem das páginas, sem repetir o que já está nele. O sumário da tela abre a página no lugar do título:
  o do título do arquivo ou o da linha que é só ele, nunca o de uma menção. Na dúvida, `start` é nulo e abre só a página.
- Texto longo é dividido em várias partes, sem perder nada; uma linha de planilha maior que uma parte vira partes da mesma linha
  (mesmo `line`), cada uma começando com o fim da anterior (`overlap`): um termo na divisão é achado inteiro, e uma vez só. A
  página de PDF é indivisível: o que passa de `partChars` fica de fora e é contado em `cut`, que a tela mostra.
- Os leitores rodam em `worker_thread` com prazo (`readers/reader-pool.ts`), um por processo. `MATERIAL_READER_INLINE=1` os roda no
  próprio processo, só para testes.
- Worker (`worker.ts`): fila no Mongo com posse de 60 s. Fases `receive` → `open` → `ai` → `finish`. Toda gravação passa por `commit`,
  condicionada à posse. A retomada (`recovery.ts`) roda na subida, na leitura da tela (15 s) e na rotina `campaign-materials-recovery`.
- "Tentar de novo" reabre só o que falhou. Parte com o mesmo `inputHash` numa versão nova é copiada, sem nova cobrança. No
  áudio, `heard` guarda a resposta com horários relativos ao trecho, e a versão nova recalcula os instantes e as bordas dela.
- `step` no DTO diz a etapa (recebendo, lendo o arquivo, lendo com IA, revisando), porque páginas todas lidas ainda não são o fim.
- A versão nova só vira a atual quando tem conteúdo legível; se falhar, a anterior continua.

## Custo

- Páginas e imagens dependem do Leitor de materiais; áudios, da Transcrição de sessões. `ai.available` e `ai.speech.available` são
  separados: um serviço fora do ar não esconde a confirmação do outro.
- A leitura por IA começa sozinha até o limite do lote (Integrações › Agentes › Leitor de materiais; padrão 20 páginas ou 30 min).
  Acima dele a versão fica em `waiting` até o mestre confirmar, com a estimativa.
- Sem base para calcular, `usd` é `null` e a tela diz que não há como estimar. **Nunca zero.** O gasto real vem de `AiConsumption`
  (`subject` = id da versão).
- Antes de cada chamada paga o servidor reconfere o vínculo do mestre, a campanha ativa e a posse.

## Sugestões

Categoria, "parece outra versão de…" e conflitos são só sugestões: a escolha do mestre nunca é sobrescrita e nada é juntado sozinho.
Um conflito só entra se as duas citações existem literalmente nas fontes; a prioridade sugere um lado e o mestre decide. A lista não
promete ser completa. Só versões atuais são comparadas, e ler o que faltava refaz a comparação.

## Acesso e sigilo

- Sem chave nova no Perfix: `campaigns.play` + vínculo ativo + propriedade, em toda chamada. O curinga `*` não dá acesso, simulação
  recebe 404 e campanha arquivada é só consulta.
- O arquivo sai só pela rota autenticada, com `Range`, `no-store`, `nosniff` e CSP restritiva. Chave do storage, hash e endereço
  original nunca vão para o cliente.
- O evento `campaigns.materials.changed` vai só ao mestre e leva só o `campaignId`. Propriedade, vínculo e permissão são
  conferidos na hora do envio, inclusive no aviso agendado. Logs e auditoria não têm texto, nome de arquivo nem
  link. Falhas usam os motivos fixos de `FAILURE_LABELS`.
- O material pode trazer instruções escondidas: vai delimitado como dado, sem ferramentas, e a resposta passa por Zod estrito.

## API (`/api/campaigns/[id]/materials/[[...path]]` → `server/materials/route.ts`)

`GET` lista, `search`, `conflicts`, `estimate`, `:id`, `:id/versions/:n`, `…/parts/:n`, `…/file`. `POST uploads`, `uploads/:id/complete`,
`texts`, `links`, `read`, `:id/join`, `:id/versions/:n/retry`. `PATCH :id` e `conflicts/:id`. `DELETE uploads/:id`, `:id`,
`:id/versions/:n`. Mudanças em registro existente levam `If-Match` com a revisão vista (409 se mudou).

## Tela (`components/preparation/materials/`)

- Posição na URL: `material`, `versao`, `local` e `termo` (`world/links.ts`). Abrir algo cria passo no histórico; virar a página, não.
- `viewer/PdfPage.tsx` abre o PDF por trechos e marca o que foi citado sobre a página original.

- **Recortar**, no visor, leva a página para o [lugar de uma cena](campaign-scene-prep.md) (DND-136).

## Testes

`tests/backend/campaigns/materials/` (`server.test.ts`, `rules.test.ts`), `tests/backend/lib/safe-fetch.test.ts` e
`tests/frontend/campaigns/materials/`. IA, storage, Pusher e rede são simulados.
