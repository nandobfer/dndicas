# LiveKit — DND-93, DND-94 e DND-197

As [sessões gravadas](campaign-recordings.md) reutilizam o cliente e a saída S3 do diagnóstico. A recuperação inclui capturas, finalizações e retenção. A rotação espera o encerramento das sessões abertas.

O [som da mesa](campaign-sound.md) não é publicado no LiveKit. Só observa quem está falando para reduzir o volume local.

`LIVEKIT_SIGNAL_LOGS_SAFE=1` é a confirmação do operador de que o proxy e os coletores foram protegidos. Sem ela `issue` recusa ingressos, inclusive no diagnóstico. Ver procedimento em [operação](../../docs/campaigns/livekit.md).

O documento em `livekit_rotation` coordena processos por implantação. Ingressos e diagnósticos usam leases compartilhados; a alteração administrativa exige exclusividade antes de consultar pendências e até concluir a persistência. O lease dura 120 s, renovado a cada 30 s. A alteração falha se ainda houver um diagnóstico ou uma admissão após a drenagem. Cada expulsão reivindica atomicamente um `claim` por 60 s, além do `nonce`. Só o titular pode finalizar ou devolver o trabalho. O `closing` continua bloqueando reentrada após falha. A central usa `livekit-recovery:<instância>` para a agenda e o lease, preservando o ID lógico na interface. As demais rotinas mantêm as chaves originais e os lembretes do Agente Opex seguem ativos nas prévias.

Se duas abas disputam a primeira admissão, a que recebe `E11000` relê a geração aberta e assina o JWT para a identidade vencedora. A segunda gravação exige essa identidade e `closing` inativo, sem `upsert`, para impedir que uma revogação concorrente seja desfeita.

Participantes remotos sem associação disparam nova leitura do mapa com atraso de 1 a 15 s. A tentativa é cancelada ao resolver a identidade, sair ou desmontar a sessão da campanha.

`src/features/livekit` concentra SDKs, diagnóstico e recuperação. O cliente carrega `livekit-client` após o gesto. `session` controla sala, eventos, faixas e encerramento; `capture` publica faixas fornecidas pela aplicação para impedir troca automática de entrada pelo SDK. Os pedidos são serializados por entrada e uma nova intenção invalida a anterior. `usePushToTalk` interrompe a transmissão ao soltar M, perder foco ou sair; o atalho global do [aplicativo](desktop.md#áudio-da-chamada) não depende do foco. `CallAudio` fica no provider com um elemento por microfone remoto autorizado. Os cartões só anexam vídeo silenciado. Somente áudio desliga a câmera e desassina câmeras atuais e futuras. Recolher ou ocultar é visual. Disposição e volume ficam no navegador por campanha, usuário e vínculo; veja o [painel de vídeos](campaign-table.md#painel-de-vídeos-dnd-186). Pusher atualiza dados do lobby, LiveKit determina quem está conectado. Não há operação de gravação.

**Quem decide falar** é `Transmission` (`call/transmission.ts`), que reúne o microfone manual, M, o botão e o atalho global. Não chame `session.microphone` por outro caminho. Silêncio do mestre, captura perdida, queda ou mudança de modo interrompem, e só soltar e apertar de novo volta a falar. **Silenciar microfone** prevalece sobre os atalhos. A interface mostra a faixa publicada, não a tecla. `capture` distingue o próprio mudo do que veio de fora, e trata a fonte calada pelo sistema (`mute` na faixa nativa) como captura perdida. O mudo pedido pela pessoa sobrevive à renovação do acesso.

**Reconexão:** ao primeiro sinal de queda, `session` desliga o microfone e encerra a tela, antes de o SDK republicar as faixas. A chamada sempre volta sem transmitir.

**Preferências de áudio** (`call/audio-preferences.ts`): microfone, saída, modo, atalho e escuta em segundo plano, por conta e neste computador. A escolha guardada é separada do aparelho em uso: desconectar não a apaga, e ela volta sozinha quando o aparelho volta, com a fala desligada. Volumes e disposição continuam por campanha e vínculo.

**Compartilhar tela** (`client/screen-share.ts`): o ingresso normal autoriza `screen_share`, e o de diagnóstico não. Só imagem, só por gesto e só onde existe `getDisplayMedia`. Não volta sozinha, some com **Somente áudio** e não entra na gravação, que captura apenas microfones. **Ver tela compartilhada**, no menu do participante, abre em janela.

Em segundo plano com a escuta desligada, `CallAudio` leva o volume a zero sem soltar a faixa.

Se `supportsAudioOutputSelection()` for falso (incluindo WebKit), a sessão cria e fecha o `AudioContext` usado em `webAudioMix`. Antes de cada anexo, `CallAudio` insere via `setWebAudioPlugins` um `GainNode` por participante já ajustado ao volume escolhido. O ganho interno do SDK fica em 1 e os elementos permanecem silenciados pelo SDK para evitar reprodução dupla. Nos demais navegadores `RemoteAudioTrack.setVolume` e a seleção de saída atuam pelos elementos.

`Ouvir chamada` continua disponível se o SDK bloquear reprodução ou se o contexto da sessão estiver fora de `running`. O elemento silenciado pode tocar enquanto o contexto está suspenso. `statechange` atualiza a interface; o clique solicita `resume()` e `startAudio()` no mesmo gesto.

Com volume local zero, `CallAudio` mantém o elemento sem faixa anexada. Isso impede que o ganho inicial de uma faixa substituta deixe passar som antes de atingir zero. Ao voltar a ouvir, só a faixa vigente é anexada.

`POST /api/campaigns/[id]/call/mute` aceita apenas `{memberId, accessVersion}`. `authorizeCall` compartilha a verificação do ingresso. O proprietário e a admissão aberta do jogador são verificados novamente sob o lease de leitura antes de silenciar o SID de microfone observado. O servidor usa apenas `muted: true`, registra `silenciar_microfone` e não invalida a mesa. [Ensaio e pendências](../../docs/campaigns/validacao-dnd-94.md).

`POST /api/campaigns/[id]/call/access` recebe somente `{accessVersion}`. Auth.js fornece identidade e validade, Perfix exige `campaigns.play` e o domínio exige `joined` e `active`. A API compara origem, identidade e versão, emite JWT de até 60 s e revalida a campanha. Resposta `private, no-store`; não usar cache de queries, URL, eventos ou logs para transportar o token. GET e POST associam em lote os vínculos ativos às admissões abertas na versão vigente da sala. A chave do documento é estável por sala e vínculo. A identidade enviada ao SFU é estável entre abas da mesma admissão e muda após a revogação, para que uma expulsão atrasada alcance somente a geração anterior. A segunda aba substitui a primeira.

`livekit_admissions` registra a admissão antes da entrega, sem JWT. A chave combina sala e identidade. `nonce` protege contra leituras antigas. Na revogação `closing` impede sobrescrita até o SFU confirmar `RemoveParticipant` com corte temporal. A validade da sessão, `sessionVersion`, a autoridade, o vínculo e a configuração são conferidos novamente pelo servidor. O cron `livekit-recovery` roda a cada minuto por padrão e a inicialização faz uma passagem. O registro persiste após a saída do navegador para cobrir reentrada até a revogação. A rotação administrativa tenta encerrar as admissões com a credencial anterior.

`POST /api/integrations/livekit/diagnostic` aceita `open` ou `{action: "capture" | "close", id}`. O servidor deriva a sala apenas de `livekit_diagnostics`, com `_id` único por implantação, dono, UUID e prazo. Uma execução aguarda o navegador por 60 s; após a confirmação tem prazo de recuperação de 90 s. A rotina reconcilia pelo nome da sala e pelos dois caminhos previstos, inclusive após resposta perdida. Não criar TTL que apague trabalho pendente. Em falha de limpeza, preservar o registro e repetir. Somente os dois tons de teste podem ser reproduzidos pelo diagnóstico no navegador. Veja [operação](../../docs/campaigns/livekit.md) e [validação](../../docs/campaigns/validacao-dnd-93.md).
