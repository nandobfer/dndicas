# DND-94 — validação de voz e vídeo

**20/12/2026 · Aceite externo pendente.** A mesa estava sem prévia HTTPS. O ensaio local usou Chromium headless 161.0.8219.4 (Playwright, Linux), 1152 × 720 e 390 × 780, com câmera e microfone sintéticos. Os componentes da chamada foram montados isoladamente em uma página de teste. Uma sala simulada forneceu três identidades fictícias, duas remotas. `getUserMedia`, as faixas do navegador, os elementos de mídia, os eventos de teclado e o ponteiro eram reais. A alternância usou React, com um canvas de teste na área de jogo. Não houve conexão ao SFU, tráfego entre três navegadores, acesso ao banco da aplicação ou alteração da proteção de logs.

## Evidências do laboratório

- [Lobby](dnd-94/94-lobby.png) e [mesa](dnd-94/94-mesa.png): três vídeos e dois áudios remotos. Em cinco ciclos de ida e volta, com recolhimento e restauração, houve uma chamada a `connect`. Cada verificação durante o recolhimento encontrou os dois elementos de áudio e preservou a referência do primeiro.
- [Recolhimento](dnd-94/94-mini.png): o ponteiro arrastou o primeiro cartão para outra posição e os dois cliques na área livre chegaram ao canvas.
- [Configurações](dnd-94/94-settings.png) e [largura reduzida](dnd-94/94-mobile.png): o modo somente áudio retirou os vídeos. Segurar M com foco no jogo ativou a faixa. O silêncio remoto simulado interrompeu a transmissão e uma nova pressão permitiu falar. Após a saída: zero elementos de áudio e `readyState` do microfone local igual a `ended`.
- Vitest: a regressão de continuidade falhou antes da mudança com um `abort` ao abrir a mesa. Agora verifica a mesma sala e o mesmo elemento de áudio entre o lobby e a mesa vazia, além da saída explícita. Os testes de moderação usam um cliente administrativo simulado. Não houve medição de tempo de reconexão na rede.

### Revisão 1

`node tests/scripts/dnd-94-browser.cjs` usa o Chromium do Playwright em 390 × 780. Na `CampaignTable` com publicação simulada e os painéis reais de desenho e medição, o teste confirmou a interseção pelo `elementsFromPoint` e clicou por coordenadas nos dois controles. Ambos receberam o clique. Com saída do sistema simulada, `RemoteAudioTrack` e `Room.startAudio()` reais e fonte sintética, o ganho medido após suspender e retomar o contexto foi de 25% e depois zero, mantendo o elemento silenciado. Falta conferir em Safari no iPhone.

`call-continuity.test.tsx` remonta a página sob o layout real de `[id]`. Simula perda e retorno de cada transporte em separado e verifica a identidade do áudio e a interação com o mapa de teste. As quedas de rede reais seguem pendentes.

### Revisão 2 — silêncio local durante troca de faixa

No Chromium, `dnd-94-browser.cjs` substituiu a faixa silenciada por outra com tom contínuo. Um `AudioWorklet` instalado antes da troca mediu todas as amostras desde o primeiro bloco. Antes da correção o pico chegou a 0,743. Após a correção o pico ficou em zero por pelo menos 200 blocos, incluindo a retomada com `Room.startAudio()`. Ao clicar em **Voltar a ouvir**, o pico ultrapassou 0,1 na mesma faixa. A verificação em iPhone físico permanece pendente.

### Revisão 3 — retomada a 1%

No mesmo ensaio, a seta direita no controle deslizante elevou o volume de 0% a 1%. O `AudioWorklet` registrou o pico desde antes da alteração até pelo menos 100 blocos após detectar o tom. Antes da correção, o pico chegou a 0,873. Depois, ficou em 0,010 tanto na faixa substituta quanto ao repetir a transição na mesma faixa. O silêncio em zero e a retomada pelo botão também passaram. Ensaio em Chromium com Web Audio; falta validar em iPhone físico.

### Revisão 4 — desbloqueio do Web Audio

O ensaio Chromium usa `session.ts` da aplicação e simula o ingresso da sala e a restrição de gesto em `resume()`. Com o elemento silenciado reproduzindo e `canPlaybackAudio` verdadeiro, o contexto suspenso manteve **Ouvir chamada** visível. O clique retomou o contexto e o botão sumiu. Uma nova suspensão fez o botão voltar e permitiu outra retomada. A política nativa de autoplay do Safari ainda precisa de verificação em dispositivo físico.

## Matriz de aceite

Parcial indica evidência de componente ou teste isolado. Bloqueado indica que a verificação exige o ambiente externo. Para concluir, usar uma campanha ativa com cena e tokens, mestre e dois jogadores em sessões independentes, Pusher e Hocuspocus disponíveis e [sinalização segura](livekit.md) verificada. Conferir no servidor a desativação da reativação remota antes de V11.

| ID | Estado | Verificação realizada e pendência |
|---|---|---|
| V01 | Parcial | Sem ingresso automático em lobby e mesa nos testes. Conferir permissões nas duas URLs. |
| V02 | Parcial | Três identidades sintéticas. Confirmar transmissão e escuta entre navegadores. |
| V03 | Parcial | Cinco ciclos no laboratório. Repetir via App Router e ouvir se há cortes ou eco. |
| V04 | Parcial | Dois indicadores simultâneos. Validar detecção de fala pelo SFU. |
| V05 | Parcial | Arraste, ordem, recolhimento e áudio verificados localmente. Conferir com as janelas da mesa. |
| V06 | Parcial | Canvas isolado e regressões de tokens, ferramentas e dados. Exercitar zoom, desenho, medidas e rolagem com chamada ativa. |
| V07 | Parcial | Troca de entrada e seleção de saída simuladas. Testar hardware e saída em navegador compatível. |
| V08 | Parcial | Volume local preservado ao substituir faixa. Comparar escuta em dois clientes. |
| V09 | Parcial | Vídeos retirados e política de assinatura testada. Medir recepção e verificar câmera física. |
| V10 | Parcial | Tecla, foco, edição, repetição e soltura durante permissão testados. Repetir nos editores da mesa. |
| V11 | Parcial | Silenciamento simulado e autorização testada. Confirmar moderação real com M pressionado. |
| V12 | Parcial | Hocuspocus simulado sem interromper o áudio. Repetir na rede. |
| V13 | Parcial | Reconexão simulada. Interromper LiveKit, medir recuperação e verificar mapa e áudio. |
| V14 | Parcial | Presença indisponível e recuperada no teste sem mudança de áudio. Repetir com Pusher real. |
| V15 | Parcial | Saída de participante simulada. Desconectar o mestre e manter dois jogadores conversando. |
| V16 | Parcial | Tratamento de identidade duplicada testado. Conferir disputa real entre abas. |
| V17 | Parcial | Remoção simulada. Desconectar dispositivo físico e selecionar outro. |
| V18 | Parcial | Mesa vazia coberta. Trocar e excluir publicação durante a chamada compartilhada. |
| V19 | Parcial | Microfone sintético encerrado. Verificar indicadores físicos e uso da mesa após sair. |
| V20 | Parcial | Arquivamento, versão e revogação cobertos em testes. Confirmar expulsão no SFU. |
| V21 | Parcial | Duas dimensões no laboratório. Conferir desktop, notebook e tela estreita com cabeçalho e janelas completos. |
