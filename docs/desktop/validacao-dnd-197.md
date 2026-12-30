# DND-197 — validação do áudio, dos aparelhos e do atalho global

## O que já foi verificado (29/12/2026, servidor Linux)

- Políticas em Rust: combinações aceitas, registro único, troca, conflito, repetição, avisos atrasados, saída da página e falha ao soltar; contrato, permissões e diagnóstico.
- Vitest, com aplicativo, LiveKit e aparelhos simulados: formas de falar ao mesmo tempo, mudo, silêncio do mestre, queda, permissão tardia, aparelhos que somem e voltam, preferências por conta, segundo plano, tela compartilhada, aplicativo antigo, contrato incompatível e navegador.

**`platform/audio.rs` e as mudanças em `platform/windows.rs` ainda não foram compiladas.** Elas dependem do Windows, e a primeira compilação ocorre no workflow **Dndicas Desktop (Windows)**. Nenhum resultado acima é evidência de aparelho real.

A suíte Vitest completa, o TypeScript do projeto, o orçamento de telemetria e o instalador ficam para o GitHub Actions.

## Roteiro no Windows

O site aberto pelo aplicativo precisa ter esta entrega. Use duas contas, uma delas no navegador.

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| V01 | Entrar na chamada | Microfone e câmera desligados | Pendente |
| V02 | Negar o microfone | Chamada e mesa continuam utilizáveis | Pendente |
| V03 | Escolher microfone e saída, fechar e abrir o aplicativo | As escolhas voltam, sem transmitir | Pendente |
| V04 | Segurar o atalho com outro programa em uso | Transmite enquanto estiver apertado | Pendente |
| V05 | Soltar o atalho fora da janela | A transmissão para | Pendente |
| V06 | Escolher uma combinação já usada por outro programa | Aviso, e o botão continua funcionando | Pendente |
| V07 | Tirar e recolocar os fones | Saída do sistema, aviso e volta aos fones | Pendente |
| V08 | Revogar a permissão durante a fala | A captura para | Pendente |
| V09 | O mestre silencia durante o atalho apertado | Não volta a falar até soltar e apertar de novo | Pendente |
| V10 | Perder e recuperar a rede falando | Uma chamada só, com o microfone desligado | Pendente |
| V11 | Minimizar e restaurar, com a escuta ligada e desligada | A escuta segue a opção; o atalho funciona nos dois casos | Pendente |
| V12 | Alternar entre a mesa e janelas destacadas | A mesma chamada, sem silenciar, e um atalho registrado | Pendente |
| V13 | Compartilhar a tela e parar pelo aplicativo e pela barra do sistema | Escolha explícita; a imagem some para todos | Pendente |
| V14 | Sair da chamada, perder o acesso e fechar o aplicativo | O atalho volta a valer para os outros programas | Pendente |
| V15 | Abrir o Diagnóstico | Indicadores de áudio, sem aparelho nem combinação | Pendente |

## Limites conhecidos

- Com um programa aberto como administrador à frente, o Windows pode não entregar o atalho. Conferir em V04.
- A soltura da tecla principal é percebida em até 50 ms, o intervalo do plugin de atalhos, e a de Ctrl, Alt ou Shift em cerca de 20 ms. Conferir em V05 soltando cada tecla primeiro.
- Combinação que o Windows reserva para si é recusada como conflito ou falha, com o mesmo aviso.
