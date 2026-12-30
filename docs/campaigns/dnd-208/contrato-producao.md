# DND-208 · Agregados da mesa em produção

**Situação:** o lado do Dndicas está implementado e desligado. O receptor é a OPE-294, conferida em 30/12/2026 no código local do Opex. Nenhum dado foi enviado.

Este documento só diz o que muda em relação ao [contrato de teste](../dnd-207/contrato-agregados.md). O caminho da mesa ao servidor, as janelas e as operações são os mesmos.

## Destinos

| | Teste (OPE-293) | Produção (OPE-294) |
|---|---|---|
| Schema | `opex.test-telemetry` v1 | `opex.production-telemetry` v1 |
| Variáveis | `OPEX_TELEMETRY_*` | `OPEX_PRODUCTION_TELEMETRY_*` |
| Credencial | `mt_pub_…`, de cada publicação | `mt_prd_…`, da produção |
| Versão | Publicação de teste | Commit com deploy comprovado |
| Liga em Integrações › Telemetria | **Coletar nas prévias** | **Coletar em produção** e **Enviar diagnóstico detalhado da mesa em produção** |

Um processo tem um destino só, o do ambiente dele. As variáveis do outro são ignoradas. O navegador não fala com o Opex nem recebe endereço ou credencial.

## Configuração

No `.env` do servidor, com valores fictícios:

```dotenv
OPEX_PRODUCTION_TELEMETRY_URL=https://opex.example/api/v1/production-telemetry/batches
OPEX_PRODUCTION_TELEMETRY_VERSION=1
OPEX_PRODUCTION_TELEMETRY_TOKEN=
```

A credencial é gerada no Opex, fica só nesse arquivo e nunca vai para `NEXT_PUBLIC_*`, `build.args`, log ou git. Depois de mudar, recrie o serviço.

O deploy informa a versão. Não as escreva no `.env`:

```dotenv
DNDICAS_RELEASE_COMMIT=0123456789abcdef0123456789abcdef01234567
DNDICAS_RELEASE_DEPLOYMENT=123456789-1
```

O commit vem de `github.sha`, e a implantação, de `github.run_id` e `github.run_attempt`. Sem os dois no formato certo, não há envio. Quem comprova o deploy é o Opex.

### Antes de ligar

1. OPE-294 publicada, com a recepção do projeto ligada.
2. As três variáveis no servidor, e a versão publicada pelo GitHub Actions.
3. **Coletar em produção** ligada, com a amostragem escolhida.
4. **Enviar diagnóstico detalhado da mesa em produção** ligada. Ela nasce desligada, inclusive em configurações antigas.

Os servidores leem a opção a cada 30 s. A mesa aberta pergunta uma vez por minuto: religar faz efeito em até cerca de 90 s, sem recarregar.

## Três identidades

| | Muda quando | Para quê | Vai ao Opex |
|---|---|---|---|
| Implantação (`publication`) | Há um deploy, mesmo do mesmo commit | A página de uma versão não soma na outra | Só o commit |
| Geração (`generation`) | O processo reinicia | Não somar de novo o que o anterior pode ter somado | Não |
| Lote (`id`) | A cada lote da mesa | O reenvio não soma duas vezes | Não. O envio ao Opex tem o próprio `batch` |

## Resposta à mesa

`result` diz o que houve com o lote do pedido:

| `result` | Significa | No painel |
|---|---|---|
| `received` | Somado agora ou antes. O recibo diz quantas entraram e em qual envio | Espera a confirmação; o que ficou de fora é perda |
| `refused` | Lote novo com a coleta desligada. Nada entrou | Perda |
| `unknown` | Montado em outra geração: pode já ter entrado | **Desfecho indisponível** |
| `null` | Só consultou a situação | Nada |

- **Recibos:** até 5.000, por 25 minutos, em memória. Cheia, a rota recusa lotes novos com 429 (`DIAGNOSTICS_FULL`) e nunca esquece um recibo válido.
- **Pausa que a página não viu:** religar a coleta abre outro **período**, e cada lote leva o que a página conhecia. O servidor recusa (`refused`) lote de outro período ou que começou antes do atual, e a página descarta o que mediu desde a última notícia. É perda só no painel: o Opex não recebe nem a contagem.
- **Falha de rede, 5xx ou 20 segundos sem resposta nas três tentativas:** o servidor pode ter somado, então o desfecho é indisponível. Com 429, é perda.
- **Outra implantação:** 409 (`DIAGNOSTICS_STALE`), conferido antes do formato. Nada muda nos totais da atual, e a página para de enviar.
- **Vencidas da implantação atual**, com mais de 10 minutos ou de uma taxa de amostragem que o servidor não conhece mais: contam em `discarded.expired`.
- **Taxa que deixou de valer:** o servidor informa as que aceita. A página com outra para de medir, espera o desfecho do que já saiu e pede para recarregar. Acontece quando a amostragem mudou e o processo reiniciou depois.
- **Distribuição impossível:** a soma precisa caber nas faixas declaradas, com o mínimo e o máximo ocorrendo ao menos uma vez. Senão, 400.

**Limite aceito:** um reinício pode perder as medições que ainda não tinham recibo entregue. Elas aparecem como desfecho indisponível, e nunca em dobro.

**Diferença para o guia do Opex:** `production-telemetry.md`, de lá, manda contar em `discarded.expired` as medições de página antiga. O Dndicas não conta, por decisão da DND-208: elas são de outra versão e inflariam as perdas da atual. O lote continua válido, mas o Opex não fica sabendo dessa perda.

## Motores

`engine` vai sempre com a lista completa. Só **Clássico** e **Rust** têm `side: true` e formam par. `mixed` (os dois trabalharam), `recovery` (o Rust falhou e o Clássico refez), `idle` (Rust escolhido em um quadro sem planejamento) e `none` (sem motor) aparecem à parte.

As demais dimensões são atividade, complexidade, qualidade e plataforma (navegador, PWA e aplicativo). Operações, métricas e faixas ficam em `src/features/campaigns/engine/diagnostic-catalog.ts`.

## Respostas do Opex

| Resposta | O que o Dndicas faz |
|---|---|
| `accepted` ou `duplicate`, do mesmo `batch` | Confirma |
| 409 `RELEASE_PENDING` | Espera a comprovação do deploy e reenvia o mesmo conteúdo |
| 410 `RELEASE_ENDED` | Descarta só aquele envio e conta a perda |
| 401 e 403 | Para de enviar até o processo reiniciar |
| 429, 5xx ou rede | Reenvia o mesmo lote, respeitando `Retry-After` |
| Outras recusas | Conta a perda |
| Sucesso sem o `batch` certo | Não confirma |

A fila guarda até 60 envios ou 5 MiB, por até 24 horas, só em memória.

## Desligar

- **Só o detalhado:** desligue **Enviar diagnóstico detalhado da mesa em produção**. O que não saiu é descartado, e quem enviou vê a perda.
- **Toda a telemetria:** desligue **Coletar em produção**.
- **Credencial exposta:** revogue no Opex. O envio para no primeiro 401. A anterior vale por 24 horas depois de uma troca comum.

## Se não chega nada

**Integrações › Telemetria › Testar** mostra o motivo e a última confirmação, sem enviar dados.

| Aviso | O que fazer |
|---|---|
| Faltam endereço, credencial ou versão do contrato | Preencher as três variáveis e recriar o serviço |
| Endereço ou credencial de outro tipo | Conferir se não são os do ambiente de teste |
| A versão no ar não informou o commit | Publicar pelo GitHub Actions |
| O Opex ainda não comprovou o deploy | Aguardar. Os dados seguem na fila |
| O Opex recusou a credencial | Gerar outra, gravar e recriar o serviço |
| O Opex não respondeu | Nada. O envio tenta de novo sozinho |

## Exemplos

`tests/fixtures/opex-production-telemetry/v1` tem os quatro arquivos oficiais da OPE-294: `valid.json`, `invalid.json`, `empty.json` e `responses.json`. A pasta `receiver` tem a validação e a leitura do Prognóstico copiadas do Opex (commit `b6065a9c`), com só os imports trocados. Os testes passam por ela os lotes que o emissor produz. `pairs.json` é daqui: lotes separados e os pares que a soma deles deve ou não formar. Copie os arquivos do Opex de novo quando o contrato mudar lá.

Nunca vai o que o [contrato de teste](../dnd-207/contrato-agregados.md#nunca-vai) já proíbe.
