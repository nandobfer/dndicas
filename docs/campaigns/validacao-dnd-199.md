# DND-199 · Visão individual, compartilhada e no escuro em Rust/WASM

## Conferido nesta entrega

| O quê | Como | Resultado |
|---|---|---|
| Equivalência do Rust nativo com o TypeScript | `sight_vectors`, 25 casos | Máscara idêntica em todos os pontos e luz idêntica na amostra |
| Interface do binário, em Rust nativo | `meridiano-wasm`: `sight`, `light` e `abi` | Verde |
| Contrato clássico, adaptador, troca de perspectiva, falha e divergência | `sight.test.ts`, com binário de mentira | Verde |
| Mesmo quadro do token, troca de motor, perda de compartilhamento, vídeo e mesa coberta quando nada responde | `engine-sight.test.ts` (Campanhas) | Verde |
| Desenhos: navegador e sala com a mesma resposta | `visibility.test.ts`, nas cenas de `light-scenes.ts` | Verde |
| Desenho que some e volta no arraste; volta à origem no meio do gesto | `player-drag.test.ts` | Verde |
| Valores RGBA históricos | `light-reference.test.ts` e `player-light.test.ts`, valores intactos | Verde |
| Contagem local e janela Diagnóstico | `engine-sight.test.ts` (telemetria) e `engine-diagnostics.test.tsx` | Verde |

Nove defeitos provocados de propósito, um por vez, deixaram os testes vermelhos: blocos do Rust mantidos depois da divergência, volta à origem no meio do gesto, conferência ignorada, luz fora da conferência, falha que não cobre a mesa, vídeo que recalcula, visão no escuro que não prevalece, conferência longa dada como certa e paredes que não chegam ao motor.

`telemetry/table.test.tsx` simulava um mapa com um só ouvinte de `onDraw`. O mapa real aceita vários, e a visão agora também escuta: a simulação foi corrigida.

## Ainda não conferido

- **Binário WASM real**, com o limite de 64 KiB, memória e a mesma equivalência: job **Motor da mesa (Rust)** no GitHub Actions (`wasm.test.ts`). Aqui, esse arquivo foi pulado por falta do binário.
- **TypeScript do projeto** e suíte completa: GitHub Actions.
- **Aparência em navegador e PWA.** Nenhuma tela foi aberta.
- **Desempenho em aparelho real.** Nada aqui afirma que o Rust é mais rápido. Use o roteiro.

## Roteiro manual (web e PWA)

Use uma cena escura com parede, porta, uma tocha, dois personagens de jogadores diferentes e desenhos perto da borda da visão.

1. Como jogador, abra a mesa. Em **Diagnóstico**, **Visão do jogador** passa a usar o Rust.
2. Arraste o seu token. Visão, luz, tokens e desenhos mudam junto com ele. Um desenho longo perto de paredes pode sumir por instantes durante o movimento, mas nunca aparece pela metade. Os desenhos em área livre, mesmo que sejam muitos, ficam visíveis durante todo o arraste, já no primeiro logo depois de abrir a cena. Com centenas deles entre muitos pilares, parte pode sumir até o token parar.
3. No mesmo arraste, revele um token, volte à origem sem soltar e confira que ele some.
4. Teste um token só com visão comum e outro com visão no escuro. Fora da luz, só o segundo vê, em tons de cinza.
5. Ligue e desligue a visão compartilhada com o outro jogador movendo o token dele. Ao desligar, a área dele some na hora.
6. Abra e feche uma porta, parado e durante um arraste.
7. Gire um token com visão em cone.
8. Troque **Visão do jogador** entre **Clássico**, **Automático** e **Rust**: a imagem não muda.
9. Como mestre, entre e saia de **Ver como** com jogadores diferentes. Nada da perspectiva anterior fica.
10. Troque de cena e de andar, e repita com mapa em vídeo e com um mapa grande.
11. Derrube e restabeleça a conexão durante um arraste.
12. Bloqueie `/engine/` e recarregue: a visão funciona no clássico, e o Diagnóstico oferece **Tentar novamente**.
13. Zere a amostra, repita o mesmo arraste em cada motor e anote custo por quadro, quadros acima de 8 ms, aparelho e navegador. **Divergências** deve ficar em 0.
14. Confira a seção **Visão** em tela ampla e compacta.
