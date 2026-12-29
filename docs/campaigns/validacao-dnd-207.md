# DND-207 · Custo por etapa da mesa e coleta para o Prognóstico

## Situação

- **Pronto:** medição por etapa em todo quadro da mesa publicada e leitura no Diagnóstico.
- **Pronto, sem uso real:** envio ao Opex pelo [contrato da OPE-293](dnd-207/contrato-agregados.md).
- **Aceite da E17 em aberto:** exige a OPE-293 publicada, uma publicação de teste do épico e o Prognóstico lendo dados de uso real dela.

## Conferido nesta entrega

Tudo com relógio simulado e Canvas de mentira. Nenhuma tela foi aberta.

| O quê | Como |
|---|---|
| Etapas aninhadas contam uma vez, e a soma é o tempo do desenho | `frame-profiler.test.ts`, `engine-frame-renderer.test.ts` |
| Etapa ausente não vira zero; duração zero é uma medida | `frame-profiler.test.ts` |
| Conferência com o clássico fora do custo da etapa e do motor | `frame-profiler.test.ts` |
| Repouso não vira pausa; página travada com quadro pedido vira | `frame-profiler.test.ts` |
| Aba oculta e erro no desenho contam como perda, e o erro original segue | `frame-profiler.test.ts`, `engine-frame-renderer.test.ts` |
| Mesmos pixels, mesma ordem das camadas e nenhum desenho a mais | `engine-frame-renderer.test.ts` |
| Falha da medição não para o desenho nem os outros sinais | `engine-frame-renderer.test.ts` |
| Bytes e chamadas ao WASM na etapa certa, com a mesma resposta | `frame-profiler.test.ts` (binário simulado) |
| Contextos separados, teto de 16 e perdas contadas | `frame-samples.test.ts` |
| Comparação só no mesmo contexto e pelo motor que respondeu | `frame-samples.test.ts`, `engine-diagnostics.test.tsx` |
| Memória por fonte, com pico, ausência e falha | `engine-frame-memory.test.ts` |
| Planos do aplicativo e leitura dividida com o Diagnóstico | `native-engine.test.ts`, `runtime.test.ts` |
| Coleta com o Diagnóstico fechado, estados vazios e **Zerar amostra** | `engine-diagnostics.test.tsx` |
| Motor do quadro é o que trabalhou; volta ao clássico fica à parte | `engine-frame-renderer.test.ts` |
| Buffers das respostas não são percorridos | `frame-profiler.test.ts` |
| Planos da Preparação e leituras anteriores a **Zerar** ficam fora | `table-samples.test.ts` |
| Vídeo de fundo medido em separado | `engine-frame-renderer.test.ts` |
| Envio da mesa: um por minuto, perdas parciais e totais, confirmação, virada da hora e desligado | `engine-diagnostic-transport.test.ts` |
| Resposta demorada na virada da hora: o que é incerto vira perda | `engine-diagnostic-transport.test.ts` |
| Coleta desligada com envio no ar: espera o desfecho, sem nova tentativa | `epic-diagnostics.test.ts`, `engine-diagnostic-transport.test.ts`, `engine-telemetry-hook.test.tsx` |
| Página presa à publicação que a serviu | `publication.test.tsx`, `engine-diagnostic-transport.test.ts` |
| Rota: acesso, catálogo, totais, intervalo, tamanho sem `Content-Length`, frequência e reenvio | `engine-diagnostics-route.test.ts` |
| Envio ao Opex: destino, janelas, atrasados da hora anterior, reenvio, recusas e encerramento | `epic-diagnostics.test.ts` |
| Séries e cotas atuais inalteradas | `budget.test.ts` |

O catálogo inteiro também foi conferido uma vez com o validador real da OPE-293 (`parseBatch` e `checkWindow`, em `da7581dd`), sem recusas. Esse teste não ficou no repositório.

## Ainda não conferido

- **TypeScript do projeto**, suíte completa e motor Rust: GitHub Actions.
- **Envio de verdade:** nenhuma chamada foi feita ao Opex.
- **Aparência** do painel em tela grande, na mesa compacta, na PWA e no aplicativo.
- **Custo da medição em aparelho real.** O painel mostra a parte de fechar e guardar cada quadro; os pontos de medição dentro do desenho não entram nesse número.

## Limitações

- O tempo interno da placa de vídeo não é observável.
- Navegadores arredondam o relógio: etapas muito curtas podem aparecer como 0.
- Mediana e p95 usam uma janela das observações mais recentes; contagens, somas e o pior valor cobrem tudo.
- No quadro, preparo e escrita no WASM são um número só, assim como leitura e conferência.
- Decodificação de imagens fora do quadro não é medida.

## Roteiro manual

1. Abra uma mesa publicada, **sem** abrir o Diagnóstico. Mova a câmera, aproxime e arraste tokens por alguns segundos.
2. Abra **Diagnóstico → Composição da mesa**: os quadros feitos antes já aparecem, separados por atividade.
3. Troque a atividade no seletor e confira que as participações das etapas somam cerca de 100%.
4. Em **Iluminação**, escolha **Clássico** e repita o mesmo arraste na mesma cena; depois, **Rust**. A comparação aparece com as duas medianas.
5. Troque de cena: surge outra amostra, e a comparação não mistura as duas.
6. Fique parado 10 s e volte a mover: nenhuma pausa nova. Troque de aba no meio de um arraste: a conta de quadros fora da amostra pode subir.
7. **Zerar amostra** limpa tudo e mantém as escolhas de motor.
8. Repita como jogador com visão, na PWA e no aplicativo de Windows, onde aparecem os planos e a memória do processo.

### Envio, na publicação de teste do épico

1. Ligue **Integrações › Telemetria** para prévia e abra a mesa. O painel mostra **Envio ao Opex ativo**.
2. Jogue por um minuto. Em até dois minutos depois, **Recebimento confirmado pelo Opex**.
3. Anote aqui o horário do recebimento e a publicação.
4. No Opex, peça ao Prognóstico a análise dessa publicação e confira atividades, motores e versão.
