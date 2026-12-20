# DND-113 · Soltura de tokens na mesa publicada

## Revisão 4 — substituição de gesto em outra aba

Com duas conexões do mesmo jogador, a primeira mostrou x=21 ao observador e a segunda moveu o token para x=200, fora da visão dele. Antes da correção, `TableSession` mantinha uma prévia após receber o quadro vazio. Agora o observador recebe o encerramento da primeira sessão e fica sem prévia imediatamente, enquanto o mestre recebe x=200 na segunda sessão. Passaram 57 testes em 6 arquivos. O teste usa o controlador simulado da sala e o cliente real `TableSession`, sem nova gravação no navegador.

## Revisão 3 — cancelamento do segundo arraste

Os dois casos novos do `TokenWorkspace` falharam antes da correção: o cancelamento removia as duas posições e a limpeza de luz antecipada apagava a iluminação da primeira soltura. Com a decodificação da revisão 2 bloqueada, o observador agora mantém x=99 e a primeira luz ao cancelar o segundo gesto. Ao liberar os recortes, vê x=105 sem prévias restantes. Foram aprovados 75 testes em 9 arquivos focados. Validação com Canvas simulado em happy-dom, sem nova gravação.

## Revisão 2 — arrastes consecutivos no observador

Com `TokenWorkspace` montado em happy-dom e a decodificação da revisão 2 suspensa, a prévia do segundo arraste fazia o token voltar de x=99 para x=35. A regressão agora exige x=99 até aplicar os recortes e x=161 depois, ou x=105 se não houver novo gesto. A luz seguinte também foi testada chegando antes dos recortes. Remover temporariamente a chamada de `renderedTokens` no componente fez o teste falhar pela permanência da luz antiga. Foram aprovados 55 testes em 8 arquivos focados e a checagem de tipos. As operações do Canvas foram simuladas; não houve nova gravação nesta rodada.

## Revisão 1 — regressões automatizadas

73 testes passaram em 9 arquivos focados. Antes da correção, a soltura após obstrução projetava x=135 em vez de x=105 e a prévia do observador voltava de x=99 para x=35 durante a decodificação. Agora a posição autorizada permanece até a troca para x=105. O teste da sala cobre a ordem de comando e encerramento do gesto, além do cancelamento sem comando. Os dois casos do hook com cache real falharam ao remover temporariamente a espera por `confirmedBoard`: o segundo comando saiu antes da atualização do cache. A gravação abaixo é da implementação inicial; esta rodada verificou a sessão observadora com decodificação controlada no Vitest.

## Ensaio inicial

Validação local em 20/12/2026. Chromium em três contextos independentes (mestre e dois jogadores), MongoDB e storage descartáveis, Hocuspocus de prévia em loopback, atraso adicional de 75 ms por sentido. Cena de 1600 × 1000, grade de 70, iluminação móvel de Lia, escuridão, parede em x=800 e porta fechada. O mestre também entrou e saiu de “Ver como Rui”.

## Como repetir

Com o ambiente do laboratório da DND-96 (incluindo `LAB_HOCUS_FILE`, `NODE_PATH` para s3rver e bibliotecas do Chromium):

```sh
export DND96_OUT=/tmp/opencode/d113/record
node dev/campaign-maps/table.cjs --vision --rtt150 --drops
node dev/campaign-maps/check-drops.cjs "$DND96_OUT" /tmp/opencode/d113/node_modules/@ffmpeg-installer/linux-x64/ffmpeg
```

O último argumento é opcional quando `ffmpeg` está no PATH. Os arquivos `drops.webm` (12 MB) e `drops.json` (80 KB) ficaram no diretório temporário acima. SHA-256 do vídeo: `7929e5bdeb077fde9142b5bf44e64d77f8c7e502e731fd2264e4d96930887a9f`.

## Evidências

- Antes da correção, sete casos falharam: cobertura na atualização fragmentada, duas solturas com prévia atrasada, uma antes da primeira autorização, dois retornos à origem e o aviso de porta distante. Na primeira execução do navegador após a mudança, a remoção de uma imagem já ausente gerou erro; o acesso foi corrigido e ganhou regressão.
- **A — luz:** 20 solturas alternando x=665, 735, 665, 595. Nas 4.111 amostras de `requestAnimationFrame`, nenhum overlay preto; o máximo dos canais RGB foi sempre ≥130 no ponto visível e ≤17 no protegido. Na gravação 980 × 720, o FFmpeg examinou os 4.492 quadros do período identificado pelo marcador verde. Em (429,276), o valor variou de 129 a 139; em (522,276), de 16 a 22. Sem apagamento ou exposição nos pontos medidos. O vídeo pode repetir quadros do navegador.
- **B — encaixe:** 20/20 primeiras pinturas de Lia no destino esperado, antes da confirmação e sem desvio durante a espera. Do `pointerup` ao primeiro desenho do nome no Canvas: 7,3–197,3 ms. Do envio do comando ao ACK no WebSocket: 805–4.102 ms. A carga do host variou; são intervalos observados, sem garantia de FPS. Mestre e jogador receberam a mesma coordenada em cada movimento.
- **C — recusa:** salto direto para x=900 atravessando a parede recebeu `refused`. A releitura HTTP do jogador confirmou x=595. Em um ensaio com amostras intermediárias a sala autorizou o trecho até x=735, ainda antes da parede. Alterações de permissão e geometria durante a pendência, recuperação por UUID e movimentos dependentes foram exercitados em testes automatizados.
- **D — interações:** clicar na porta distante, voltar à origem após sair da casa e mover 12 px não enviaram comandos. Depois de aproximar Lia, o clique abriu a porta segundo a leitura oficial do mestre. O laboratório não monta o Toaster; as chamadas aos avisos foram verificadas nos testes de interface.

## Checagens e limites

27 arquivos focados, 169 testes aprovados com `--maxWorkers=1 --testTimeout=20000`. Houve estouros de tempo nas rodadas concorrentes com o navegador. `pnpm exec tsc --noEmit` passou. ESLint reproduziu seis erros de hooks em `useTableEditor.ts` e um aviso em `session.ts`, também presentes em `origin/main`.

A análise de pixels usa a nova gravação do laboratório. O anexo original da tarefa não foi decodificado quadro a quadro. A recusa foi conferida por releitura HTTP; não houve recarga completa do navegador, queda forçada da conexão ou revogação manual de permissão na gravação.
