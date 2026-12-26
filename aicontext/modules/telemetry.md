# Telemetria (DND-108)

Mede uso, falha e tempo das operações do app para o Prognóstico do Opex. Usa a telemetria de `@nandobfer/integracoes`. O dndicas só
coleta: quem consulta o Prometheus e mostra os números é o Opex.

**Leia ao criar uma operação medida, um ponto de escrita novo na mesa ou outra área com sinais próprios.** A preparação do mestre tem o
próprio catálogo: [Telemetria da Preparação](preparation-telemetry.md).

## Onde fica

| Arquivo | Papel |
|---|---|
| `src/features/telemetry/catalog.ts` | Catálogo único do SDK. Outra área acrescenta a própria lista aqui |
| `src/features/telemetry/budget.ts` | Limites de séries e de amostras, e a cota de cada área |
| `src/features/telemetry/server/telemetry.ts` | Instância única do processo |
| `src/features/telemetry/server/settings.ts` | Aplica Integrações › Telemetria, no boot e a cada 30 s |
| `src/features/telemetry/components/AppTelemetry.tsx` | Coleta no navegador |
| `src/app/api/telemetry/route.ts` | Recebe os lotes do navegador |
| `src/features/campaigns/telemetry-catalog.ts` | Operações, resultados e motivos de Campanhas |
| `src/features/campaigns/server/telemetry.ts` | Medidor do servidor (`measureCampaign`, `countCampaign`) |
| `src/features/campaigns/table/telemetry.ts` | Esperas da mesa no navegador (`TableSignals`) |

As séries saem no [endpoint privado que já existia](deployment.md#prometheus-em-produção), depois das de HTTP. Não crie outro exportador
nem outra instância: a chave do SDK é uma só por processo.

## Regras

- **Um lado por sinal.** O servidor mede resultado, regra e processamento. O navegador mede só a espera percebida.
- **Conte depois do commit e fora do callback da transação**, que o Mongo pode repetir.
- **Repetição do mesmo pedido não é uso.** Passe `skip` a `measureCampaign`. Se o pedido pode ser recusado e cancelado, passe também `ignore` com `firstOutcome`.
  Quem decide é o banco (`campaign_counted_outcomes`), nunca a memória do processo.
- **A coleta nunca interrompe o jogo.** As funções do medidor não lançam e não mudam o retorno nem o erro.
- **Nenhum dado de alguém vira dimensão**: ids, nomes, URLs, textos, coordenadas, mensagens de erro. Só valores fechados do catálogo.
- **Nome publicado não muda.** Renomear quebra o histórico do Opex.
- **Ponto de escrita novo** (comando da mesa, forma de rolar, de publicar) passa pelo ponto único da tabela abaixo ou ganha a própria medição.

## Limites

- **1.370 séries por processo** (`TELEMETRY_SERIES_LIMIT`, passado ao SDK em `maxSeries`). A série nova acima disso é descartada e aparece em
  `telemetry_series_limited_total`. Até a DND-147 eram 500, o padrão do SDK.
- **5.000 amostras por coleta**, no Prometheus. Acima disso a coleta inteira falha, inclusive as métricas de HTTP. **É o limite que decide:** uma
  série de tempo vale uma amostra por faixa, mais três. O teste falha acima de 4.500.
- Uma operação de navegador custa 32 séries, ou 8 se declarar `outcomes: ["ok"]` no catálogo. Declare só os resultados que a medição pode dar. Cada par operação e resultado do servidor custa uma, e cada operação com tempo, mais uma.
- Cotas: Campanhas, 499 séries, com as do próprio SDK; Preparação, 871, **as duas quase cheias**. A DND-165 passou 16 da Preparação para Campanhas, a DND-167, 12, e a DND-172, 5.
  A DND-168 pediu 29 novas (escolha de personagem preparado, com conflito e falha separados): as amostras tinham folga, então o limite subiu.
  A DND-173 tirou de `campaigns.table.command` e `campaigns.table.render` os resultados que nunca saem, e o espaço foi para as séries do final da
  história, com 16 devolvidas à Preparação. Junto com a DND-172 faltaram 3, e o limite subiu de 1.329 para 1.332, com as amostras ainda em folga.
  A DND-177 (duração e saídas do encontro) pediu 15 em Campanhas e 23 na Preparação, e o limite subiu para 1.370.
- `charged` é o custo informado pelo provedor. No OpenCode Go, inclui o que foi descontado da cota da assinatura.
- `estimated` está pronto para quando o registro trouxer preço de tabela. **Hoje o dndicas não grava esse valor ao gerar, e a série fica em zero.**
- Transcrição por áudio e imagens não informam custo: contam em `unknown_cost`. **Desconhecido nunca é zero**, então o custo cobrado é um piso.
- `journal` é o Agente Opex com uma campanha aberta, com origem própria (`opex-agent-campaign`) no painel de consumo desde esta entrega.
  O consumo anterior continua em `opex-agent`.

## Operações do navegador

Séries do SDK: `app_operation_duration_seconds{feature="campaigns",operation,side="browser",outcome,error_type}`, em segundos. **Some todos os
`error_type`**: o SDK publica uma série por tipo. A pessoa precisa estar com a sessão aberta.

| Operação | Início → fim | Não conta |
|---|---|---|
| `campaigns.table.open` | Página da mesa aberta → cena aceita a primeira ação. Campanha que não carrega = `error`; sair antes = `cancelled` | Campanha sem cena ativa, arquivada ou aventura |
| `campaigns.table.scene` | Aviso da cena nova → cena aceita a primeira ação | Quem saiu antes = `cancelled` |
| `campaigns.table.reconnect` | Mesa parada → aceita ação de novo | Troca de cena; compartilhar ou ocultar o cursor |
| `campaigns.table.command` | Envio → confirmação | No máximo uma a cada 10 s por aba. O total vem do servidor |
| `campaigns.table.render` | Quadro completo mais lento do minuto | Fundo em vídeo desenhado sozinho; minuto sem desenho |
| `campaigns.call.join` | "Entrar" → conectado | Revalidação de acesso, que reabre a conexão |
| `campaigns.call.reconnect` | Queda → recuperação | Sair de propósito; remoção pelo mestre |
| `campaigns.pregen.claim` | Primeira confirmação → ficha aberta. Uma medição por operação: **Tentar de novo** continua a mesma espera, e a falha técnica só conta se a pessoa desistir. `conflict` = outra pessoa escolheu antes; `validation` = as demais recusas 409; `network` = sem resposta | Fechar a página antes da resposta |
| `campaigns.sheet.fit` | Ficha aberta na mesa → primeira escala válida. A contagem é o total de aberturas | Celular (`isPhone`: tela pequena em que o dedo é o ponteiro principal); sair antes |
| `campaigns.sheet.zoom` | Primeira escala → primeiro zoom manual | Celular; usos seguintes na mesma abertura |

- A abertura nasce em `CampaignScope`, acima da página: a página remonta quando a campanha chega. **Tentar novamente** é outra abertura.
- O tempo com a página oculta não conta. Passados 60 s à vista, a espera da mesa vira `error` com `timeout`.
- `error_type` `validation`, `conflict` e `unauthorized` são respostas esperadas. Defeito é o resto.
- `campaigns.sheet.zoom` ÷ `campaigns.sheet.fit` é a parcela das aberturas em que a escala automática não bastou. No celular a pinça é o uso normal, por isso ele
  fica de fora. Os sinais não separam jogador de mestre nem tipo de aparelho.
- `campaigns.table.render` mede o pior quadro, não a média: use para comparar versões, não como taxa de quadros.
- A amostragem de Integrações › Telemetria vale só aqui. O SDK publica a fração em `telemetry_sample_ratio`.
- Não se perde a coleta do servidor quando o navegador bloqueia a do navegador.

## Fora do SDK

- [Umami](integrations.md#umami): as quatro ações de Campanhas e o uso das telas da Preparação. Não as repita aqui.
- HTTP (`dndicas_http_*`): camada `request`. `table_rolls` e `table_combat` contam só leitura e recuperação. **Não some com as operações.**
- Preparação do mestre: Campanhas termina ao chamar `factsChanged`. Da fila de divergências em diante, vale a
  [Telemetria da Preparação](preparation-telemetry.md).

## Consultas

```promql
# Uso em 7 dias, por operação
sum by (operation) (increase(dndicas_campaign_operations_total{result="ok"}[7d]))

# Falha técnica sobre todas as tentativas
sum by (operation) (increase(dndicas_campaign_operations_total{result=~"error|partial"}[7d]))
  / sum by (operation) (increase(dndicas_campaign_operations_total[7d]))

# p95 no servidor
histogram_quantile(0.95, sum by (operation, le) (rate(dndicas_campaign_operation_duration_seconds_bucket[7d])))

# p95 da espera para abrir a mesa
histogram_quantile(0.95, sum by (le) (rate(app_operation_duration_seconds_bucket{operation="campaigns.table.open",outcome="ok"}[7d])))

# Comandos que a sala não respondeu, por desfecho
sum by (outcome) (increase(dndicas_campaign_sync_recoveries_total[7d]))

# Salas que caíram por defeito
sum(increase(dndicas_campaign_rooms_closed_total{reason="failure"}[7d]))
```

As contagens reiniciam com o processo; `increase` e `rate` já tratam isso. Sem amostra no período não quer dizer zero falha.

### Cadastro no Opex

Fica fora deste repositório. Os valores exatos estão em [`opex.json`](../../docs/campaigns/dnd-108/opex.json), e
`tests/backend/telemetry/opex-contract.test.ts` os confere com o que o dndicas publica. **Mudou uma operação? Atualize o arquivo, a tabela
escrita à mão no teste e o Opex.**

1. **Projeto** `dndicas`: ambiente `dndicas-prod` e repositório `nandobfer/dndicas`. É por eles que o Opex liga os números ao deploy.
2. **Grupo** (`group`): camada `operation`, rótulo `operation`, total `dndicas_campaign_operations_total`, resultado `result` e histograma
   `dndicas_campaign_operation_duration_seconds`.
3. **Resultados** (`outcomes`): cadastre os sete. Um valor de fora vira erro não identificado no Opex.
4. **Nomes** (`names` e `sdkNames`): todos na área **Campanhas**. As operações do navegador aparecem sozinhas; só falta o nome.
5. **Vínculos** (`deliveries`): confirme cada operação nas entregas listadas. No Opex, o identificador é o `id` do grupo, um ponto e o valor.

O caminho completo é operação → entrega (`deliveries`) → épico e issue (`tasks`) → deploy que levou os commits. O dndicas não mantém histórico
de deploys, e páginas de uma versão anterior aparecem como `other`. As séries complementares não entram no cadastro: consulte no Prometheus.

## Ligar, desligar e privacidade

- **Integrações › Telemetria** liga por ambiente e define a amostragem do navegador. Padrão: ligada só em produção.
- A mudança chega ao servidor em até 30 s. Páginas abertas param no próximo envio, pela resposta da rota.
- A prévia e o desenvolvimento não têm o endpoint do Prometheus: ligar ali serve só para testar a coleta.
- Do Not Track e Global Privacy Control (`features/telemetry/opt-out.ts`) desligam a coleta naquele navegador: as operações medidas, a prova da
  sala, a fila de conferência e o aviso de desistência. A consulta e o reenvio do jogo continuam, sem a prova, e por isso sem desfecho.
- A rota exige sessão, mesma origem, tamanho, frequência e catálogo. A pessoa serve só ao limite por minuto, em memória, e não é gravada.
- `campaign_counted_outcomes` guarda por 7 dias o identificador do pedido e o da campanha, só para não contar duas vezes. Nada disso vai à coleta.
- Desligada, a contagem não lê nem grava essas marcas, a sala não entrega a prova e o navegador não guarda comandos para conferir.
  O que já estava na fila é descartado na próxima lista de participantes sem prova, e a rota responde à conferência sem ler o comando.
- Sem conseguir ler a configuração, vale a última conhecida. No boot, desligada.
- Permissões: `integrations.telemetria.{view,edit,test,logs,explore}`, sem concessão retroativa. Veja [Perfix](perfix.md).

## Limitações

- Uma queda do processo logo após o commit pode perder um sinal. O jogo não depende da coleta.
- Uma geração de IA interrompida por prazo pode ter sido cobrada sem aparecer no consumo.
- Sem dimensão por campanha: não dá para atribuir uma lentidão a uma sala.
