# Validação da DND-133: divergências e comparação das linhas do tempo

As regras, o servidor e as telas têm testes automáticos, com IA, storage e eventos simulados. **A conferência abaixo ainda não foi feita**: ela
precisa de um navegador, com uma campanha de teste.

## Roteiro

Prepare uma campanha com dois capítulos. No primeiro, uma sessão com as cenas "Portão" e "Emboscada de Brakka"; no segundo, uma sessão com "Rendição",
que depende da emboscada. Defina o plano original.

| Passo | Esperado |
|---|---|
| Jogar a primeira sessão, encerrar e aprovar "Portão" como acontecida | Nenhuma divergência |
| Marcar a emboscada como improviso trocado por "O pacto com Brakka" | O pacto aparece na linha, como improviso |
| Esperar 2 minutos, ou usar "Analisar" | A IA sugere que o pacto ocupou o lugar da emboscada, como "Provável" |
| Abrir a divergência | Causa, fonte, efeito e a cadeia até "Rendição", que pode precisar de revisão |
| Clicar na fonte | Abre a gravação no instante da fala, ou a revisão |
| Corrigir a correspondência e desfazer | A comparação muda na hora; o plano e o diário, não |
| Descartar e desfazer | Sai da conta e volta |
| Desmarcar "Já aconteceu" na entrada do "Portão", no diário | A cena deixa de contar como vivida |
| "Comparar" no Mapa, na Linha e na Lista | As três camadas aparecem com traços diferentes, e cada uma pode ser desligada |
| Renomear uma sessão e trocar a ordem de duas; ligar só "Original" | Nomes e ordem de antes, também no painel do item, sem edição. Com "Atual" ligada, aparecem as duas formas |
| Remover do plano uma cena já vivida | Continua na história, como "Saiu do plano"; na reprodução, só entra na sessão em que aconteceu |
| Remover do plano a emboscada já substituída | A substituição continua, sem preparação afetada |
| Esvaziar o plano atual | A história continua à vista, com "Comparar" e o convite para criar um capítulo |
| Reescrever um item que a IA apontou, ou o resumo do capítulo dele | O apontamento dela some até "Analisar de novo" |
| Conferir "Consumo da análise" | Valor e chamadas de cada etapa |
| Reproduzir, pausar, avançar e voltar | Uma sessão por vez, só depois do clique |
| Pausar na primeira sessão e abrir um item vivido só na segunda | O painel diz que ainda não aconteceu; ao avançar, passa a dizer que aconteceu |
| Corrigir um fato para um item ligado a outra entrada, ainda não acontecida | Selo e "Na história" dizem que o item aconteceu; a entrada ligada aparece à parte |
| Movimento reduzido no sistema | Nada se move; a informação é a mesma |
| Celular (390 px) | Lista por padrão, sem rolagem lateral, filtros e painel utilizáveis |
| Entrar como jogador | Nenhum sinal da comparação |

## Conferir também

- Fluidez no Mapa e na Linha com perto de 600 itens.
- Acerto e custo da IA com um modelo de verdade (chamada cobrada).
- Safari, celular de verdade e leitor de tela.
