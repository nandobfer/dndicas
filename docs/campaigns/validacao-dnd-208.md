# DND-208 · Comparar Clássico e Rust em partidas reais

## Situação

- **Pronto, desligado:** envio da produção ao Opex, pelo [contrato da OPE-294](dnd-208/contrato-producao.md).
- **Sem uso real:** nada foi publicado, ligado ou enviado. A entrega não depende de um motor ganhar do outro.

## Antes da partida: administrador

1. Confirme que a OPE-294 está publicada e recebendo dados do projeto.
2. Confira as [variáveis do servidor](dnd-208/contrato-producao.md#configuração) e se a versão no ar saiu do GitHub Actions.
3. Em **Integrações › Telemetria**, confira **Coletar em produção** e a amostragem. Com menos de 100%, algumas mesas ficam de fora por sorteio.
4. Com autorização para ativar, ligue **Enviar diagnóstico detalhado da mesa em produção**.
5. Use **Testar**. Ele mostra a situação do envio sem mandar nada.

## Na partida: mestre e jogadores

Ninguém precisa repetir ações nem trocar de motor no meio do jogo.

1. O mestre combina com um jogador quais recursos serão comparados.
2. Esse jogador abre **Diagnóstico → Motor da mesa** e escolhe **Clássico** nos recursos combinados. São nove, cada um com a sua escolha: grade, régua, colisão, mapas, movimentação, iluminação, visão, névoa e composição.
3. Para comparar o quadro inteiro, ele escolhe **Clássico** também em **Composição da mesa**: é o motor dela que dá nome ao custo total do quadro.
4. Os outros ficam em **Automático** ou escolhem **Rust**.
5. Todos fecham o Diagnóstico e jogam normalmente. A medição continua.

A escolha vale só para aquele aparelho. Quem usa DNT ou GPC não é medido.

Em **Diagnóstico → Composição da mesa**, cada um vê a situação do próprio envio:

| Mensagem | Significa |
|---|---|
| Recebimento confirmado pelo Opex | Gravado |
| Envio parcial | Essas medições não chegaram |
| Desfecho indisponível | Podem ter chegado ou não, por exemplo depois de um reinício do servidor |
| Envio ao Opex temporariamente indisponível | Ainda há envio à espera, e a mesa tenta de novo sozinha |
| Envio ao Opex indisponível na última tentativa | Nada está à espera. O próximo envio sai com o uso da mesa |
| Envio ao Opex desativado | O administrador desligou. Volta sozinho quando ele religar |
| A mesa foi atualizada | Recarregue quando for conveniente. Até lá, nada é enviado |
| A amostragem da coleta mudou | O mesmo: recarregar sorteia a mesa de novo |

Trocar de motor e repetir a mesma ação é o [teste controlado da DND-207](validacao-dnd-207.md#roteiro-manual). Não faça isso em uma partida real.

## Depois: ler no Prognóstico

Um par só vale com:

- mesmo projeto, versão comprovada e período;
- mesma operação, métrica, unidade e faixas;
- mesma atividade, complexidade, qualidade e plataforma, quando a medida as tiver;
- **30 medições ou mais de cada motor**, naquela distribuição.

| Leitura | Mínimo |
|---|---:|
| Mediana (p50) | 20 |
| Comparação entre motores | 30 de cada lado |
| p95 | 100 |

**Com par:** é uma observação, e não um experimento. Os lados vêm de pessoas, aparelhos, papéis e cenas diferentes. Uma diferença pequena pode ser só da máquina. Confirme em outras partidas, trocando quem usa o Clássico.

**Sem par:** não há conclusão sobre qual é mais rápido. Use:

- **o que falta** (`missingPairs()`): quantas medições cada lado tem e de quantas precisa. Mostra o que combinar para a próxima partida;
- **onde o tempo foi gasto** (`timeSpent()`): as operações e etapas que mais pesaram, mesmo com um motor só.

Totais e razões não completam uma distribuição pequena. Navegador, PWA e aplicativo não se somam. **Misto** e **Recuperação pelo Clássico** não são lados: muita recuperação é um defeito do Rust a investigar.

## Conferido nesta entrega

Com relógio simulado e o Opex de mentira. Nenhuma tela foi aberta.

| O quê | Como |
|---|---|
| Destinos separados, identidade da versão e opção desligada por padrão | `production-diagnostics.test.ts`, `settings.test.ts`, `deployment.test.ts` |
| Lote e respostas conforme os exemplos oficiais | `production-contract.test.ts` |
| Lotes emitidos aceitos pela validação do Opex, e pares formados pela soma deles | `production-diagnostics.test.ts`, `engine-production-telemetry.test.ts` |
| Resposta perdida e reinício: o lote não soma duas vezes | `engine-production-telemetry.test.ts`, `engine-diagnostics-route.test.ts` |
| Memória de recibos cheia não esquece os válidos | `engine-diagnostics-route.test.ts` |
| Desligar e religar com a mesa aberta, sem levar o que foi medido na pausa | `engine-production-telemetry.test.ts`, `engine-diagnostic-transport.test.ts`, `engine-telemetry-hook.test.tsx` |
| Perda contada uma vez e separada do desfecho desconhecido | `engine-diagnostic-transport.test.ts`, `engine-diagnostics.test.tsx` |
| Página de outra implantação não mexe nos totais da atual | `engine-diagnostics-route.test.ts`, `engine-production-telemetry.test.ts` |
| Distribuições impossíveis recusadas | `engine-diagnostics-route.test.ts` |
| Navegador, PWA e aplicativo em séries separadas | `engine-production-telemetry.test.ts` |

## Ainda não conferido

- **TypeScript do projeto**, suíte completa e motor Rust: GitHub Actions.
- **Envio de verdade** ao Opex e aparência do painel em cada plataforma.
- **Partida real.** Quando houver, anote aqui a data, a versão e o que o Prognóstico mostrou.
