# Validação da DND-101 — transcrição por participante

Roteiro manual para conferir a transcrição das sessões gravadas numa implantação com LiveKit e storage configurados.

## Preparação

1. Em Integrações › Agentes › **Transcrição de sessões**, ligue "Transcrever sessões gravadas", escolha o provedor (Gemini ou OpenAI conectado) e o modelo. Para testar a reserva, adicione um segundo modelo.
2. Opcional: na etapa "Sugestão de personagem", ligue e escolha um modelo de texto.
3. Numa campanha com três membros (mestre, jogador com um personagem e jogador com dois), cadastre um NPC ativo.

## Roteiro

| # | Ação | Esperado |
| --- | --- | --- |
| 1 | Grave 3 a 5 minutos com falas alternadas, uma fala simultânea, um silêncio de mais de 20 s e o mestre narrando e interpretando o NPC. Encerre. | A página da sessão mostra "Transcrevendo · n de m trechos" e, ao fim, "Transcrição concluída". |
| 2 | Confira a ordem e os horários. | Linhas no relógio do player; a fala simultânea aparece lado a lado; divisor "Silêncio · …". |
| 3 | Clique ▶ numa linha. | O player toca só aquele trecho e pausa no fim; na fala simultânea, só o falante. |
| 4 | Confira o personagem. | Jogador de um personagem: "como Fulano". Mestre: "Sugestão: … · incerta" só para o dono. |
| 5 | Como dono, confirme uma sugestão e corrija o texto de outra linha. | Jogador vê o personagem confirmado e o texto corrigido; o selo "corrigida" e o "Histórico" registram a mudança. |
| 6 | Busque uma palavra sem acento. | Ocorrências destacadas; ↑/↓ navegam e posicionam a linha. |
| 7 | Desligue a rede do provedor (ou use uma chave inválida) e grave outra sessão. | "Concluída com falhas" para o dono, com o código ("Falha do provedor de IA"); jogador vê só a mensagem genérica. |
| 8 | Restaure o provedor e clique "Tentar de novo". | Só os trechos com falha são refeitos; o consumo em Provedores de IA mostra cobrança só desses trechos; a correção do passo 5 permanece. |
| 9 | Exclua o áudio da sessão (ou espere o prazo). | A transcrição continua legível; ▶ desabilitado com "Mídia indisponível: áudio expirado/excluído". |
| 10 | Torne a sessão privada. | Jogadores deixam de ver a sessão e a transcrição (404). |

## Limites e custos

- Padrões: tempo-limite de 90 s por trecho, 3 tentativas, 2 trechos em paralelo e 600 minutos de fala por sessão. Silêncio não gera trecho nem custo.
- Trechos de até 30 s (fala contínua cortada em até 60 s). Só `whisper-1` e Gemini com marcação de tempo devolvem segmentos; nos demais, o horário vem da segmentação por silêncio.
- O ffmpeg roda com `-threads 1`; a faixa é baixada para disco e nunca carregada inteira na memória.
- Se a lease se perder no meio de uma chamada, a tentativa descartada pode ser cobrada uma vez; o resultado não é gravado em dobro.
- Pontos a revisar com uso real: limiar de confiança da sugestão (0,7), divisor de silêncio (20 s) e duração dos trechos (30 s, máximo 60 s).
