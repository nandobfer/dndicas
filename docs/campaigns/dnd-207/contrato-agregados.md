# DND-207 · Agregados do motor para o Opex

**Este é o contrato do ambiente de teste.** O que muda em partidas reais está no [contrato de produção](../dnd-208/contrato-producao.md).

**Situação:** o lado do Dndicas está implementado. O receptor é a OPE-293, que em 29/12/2026 está só em uma branch local do Opex (`da7581dd`), sem Pull Request. Nenhum dado foi enviado ainda.

## Caminho

Mesa → `POST /api/campaigns/[id]/table/diagnostics` → servidor do Dndicas → `opex.test-telemetry` v1 → Prognóstico.

O navegador nunca fala com o Opex. O contrato com o Opex está em `aicontext/modules/epic-test-telemetry.md`, no repositório de lá; `tests/fixtures/opex-test-telemetry/v1` são os exemplos dele.

## Quando há envio

Precisa de tudo isto:

1. `OPEX_TELEMETRY_URL`, `OPEX_TELEMETRY_TOKEN` e `OPEX_TELEMETRY_VERSION=1`, que o Opex grava no `.env` de cada publicação de teste. `OPEX_PREVIEW=1` sozinho não basta, e a produção não usa estas variáveis.
2. **Integrações › Telemetria** ligada para **prévia**. Ela nasce desligada.
3. Pessoa com sessão, participando da campanha, dentro da amostragem e sem DNT nem GPC.

## Da mesa ao servidor

- Uma vez por minuto de uso e ao sair da mesa, em lotes de até 16 KiB. Sem uso, nada é enviado.
- Até 8 lotes em memória, por 5 minutos, com três tentativas. Nada é gravado no aparelho.
- O reenvio usa o mesmo identificador e o mesmo intervalo, e não soma duas vezes. Se o servidor reiniciou nesse meio-tempo, ele não aceita o reenvio, e o desfecho fica indisponível.
- Cada lote diz de quando a quando observou (`window`), no relógio do servidor, que a página acerta a cada resposta. A amostra é separada na hora cheia. A demora da resposta entra como incerteza do acerto: o que pode ser de duas horas não é enviado e conta como perda.
- O servidor devolve quantas medições entraram e quantas ficaram de fora, com o envio que leva as aceitas. Só essas podem aparecer como confirmadas; as recusadas, na hora ou depois pelo Opex, somam nas perdas do painel.
- O servidor confere origem, sessão, participação, tamanho, frequência (30 por minuto), catálogo, dimensões e totais. O corpo é lido até o limite, mesmo sem `Content-Length`.
- A página guarda a publicação que veio no HTML dela (`usePublication`) e só envia para essa. A versão do aplicativo não basta: dois deploys podem ter a mesma.
- A pessoa e a campanha servem só para autorizar. Não seguem com os dados.

## Do servidor ao Opex

- Soma todas as mesas em uma janela de 1 minuto com uso, ou de 4 minutos vazia, sem atravessar a hora cheia.
- O que foi observado na hora anterior e chega depois da virada vai em um envio próprio, com a janela daquela hora. Dentro da mesma hora, entra na janela aberta, porque o Opex soma por hora. Com mais de 10 minutos, conta em `discarded.expired`.
- De uma página aberta em outra implantação, nada entra nem conta como perda da atual.
- Até 200 séries por envio e 500 por hora. O que passa conta em `discarded.limit`.
- Falha de rede, 429, 5xx e publicação pendente reenviam o mesmo lote em 5, 15, 60 e 300 s. Até 60 lotes ou 5 MB em memória.
- Desligar a coleta descarta o que ainda não saiu. O envio no ar termina, sem nova tentativa, mesmo que a coleta volte antes da resposta. A mesa aberta segue perguntando uma vez por minuto e volta a medir quando a coleta voltar. Cada envio dela espera a resposta do servidor por 20 segundos, e a confirmação do Opex, por 20 minutos; depois, o painel mostra **Desfecho indisponível**.
- 401, 403 e 410 encerram o envio. As demais recusas contam como perda.
- Ao encerrar o processo, tenta entregar o que falta, no tempo que o Next leva para sair.

## O que vai

Operações, métricas, dimensões e faixas estão em `src/features/campaigns/engine/diagnostic-catalog.ts`. São distribuições, totais e razões; nunca percentis prontos. Faixas com outros limites não se somam: mudar `limits` começa outra série.

| Operação | Conteúdo |
|---|---|
| `campaigns.table.frame` | Desenho, desenho sem a conferência por motor, espera, intervalo, pausas, quadros completos e área aproveitada |
| `campaigns.table.frame.<etapa>` | Duração por motor e travessia do WASM |
| `campaigns.table.engine.<capacidade>` | Contas fora do quadro, falhas, retornos ao clássico e conferências |
| `campaigns.table.ground` | Fundo em vídeo |
| `campaigns.table.native-plan` | Planos do aplicativo |
| `campaigns.table.memory` | Memória por fonte, que não se soma |
| `campaigns.table.collection` | Custo da medição e perdas |

A travessia do WASM não separa a atividade, e a comparação entre motores no Opex usa atividade, complexidade, qualidade e plataforma, porque a cena não sai do aparelho.

## Nunca vai

Usuário, campanha, cena, token ou aparelho; nomes e textos; coordenadas e geometria; imagens, arquivos e URLs; luz, paredes, visão ou preparação; credenciais; mensagens de erro.
