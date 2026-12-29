# DND-207 · Contrato dos agregados do motor com o Opex

**Situação: proposta. Nada aqui está implementado, nem no Dndicas nem no Opex.** Conferido em 29/12/2026: a `main` do Opex (`2b79c5ac`) não tem receptor, e o Prognóstico só lê produção. O envio começa a ser escrito quando os itens de [Falta definir](#falta-definir) estiverem fechados com a entrega de lá.

## Por que um caminho próprio

O SDK de telemetria leva operações com resultado e duração, sem distribuições, e as 1.629 séries permitidas estão ocupadas. Esses agregados não viram séries do Prometheus nem mudam as cotas.

## Caminho

Navegador → API autenticada do Dndicas → receptor do Opex → leitura pelo Prognóstico. O navegador nunca fala com o Opex, e o destino e a credencial ficam só no servidor.

## Lote proposto

Uma janela de até 60 s com atividade real, em até 16 KiB.

```json
{
    "version": 1,
    "batch": "chave aleatória, só deste lote",
    "window": { "startedAt": "2026-12-29T12:00:00.000Z", "activeMs": 18400 },
    "sampling": 1,
    "platform": "browser",
    "frames": [
        {
            "activity": "tokens",
            "complexity": "medium",
            "quality": "high",
            "frames": 920,
            "full": 40,
            "area": 1900800000,
            "reused": 1330560000,
            "pauses": 1,
            "wait": { "count": 920, "sum": 1840, "max": 31, "buckets": [] },
            "draw": { "count": 920, "sum": 6440, "max": 44, "buckets": [] },
            "interval": { "count": 919, "sum": 15300, "max": 120, "buckets": [] },
            "stages": [{ "stage": "light", "engine": "rust", "time": { "count": 610, "sum": 2440, "max": 19, "buckets": [] }, "calls": 1220, "sent": 409600, "received": 9830400 }]
        }
    ],
    "memory": { "heap": 188743680, "wasm": 4194304 },
    "lost": { "frames": 0, "batches": 0 },
    "overhead": { "count": 920, "sum": 18.4, "max": 0.3, "buckets": [] }
}
```

- **`buckets`**: contagem por faixa fixa de tempo, com as mesmas faixas nos dois lados, incluindo cortes em 16,67, 33,33 e 100 ms. Assim o Prognóstico soma janelas e estima percentis, sem tirar média de percentis.
- **Categorias**: só as listas de `engine/frame-context.ts` (`stages`, `activities`, motores), `memory-telemetry.ts` (`sceneSizes`) e os três níveis de qualidade. Valor desconhecido recusa o lote.
- **`platform`**: `browser`, `pwa` ou `desktop`.
- **Ambiente, publicação e versão** são acrescentados pelo servidor do Dndicas, nunca aceitos do navegador.
- **Ausência** é campo fora do lote, nunca zero.

## Nunca vai no lote

Usuário, campanha, cena, token ou aparelho; nomes e textos; coordenadas e geometria; imagens, arquivos e URLs; luz, paredes, visão ou preparação; credenciais; mensagens de erro. O número local da cena também fica no aparelho.

## O que cada lado garante

| Dndicas | Opex |
|---|---|
| Sessão, participação na campanha, origem, tamanho e frequência conferidos | Credencial só de envio, só deste ambiente, revogável |
| Telemetria ligada, amostragem vigente, DNT e GPC respeitados | Recusa de campo desconhecido e de totais incoerentes |
| Envio só na publicação de teste do épico. `OPEX_PREVIEW=1` sozinho não basta | Vínculo com projeto, épico, ambiente e publicação |
| Fila em memória com teto e validade, até três tentativas, perdas contadas | Chave repetida confirma sem duplicar |
| Falha ou demora não chega à mesa | Confirmação só depois de gravar |
| **Recebimento confirmado** só com a confirmação do Opex | Leitura do Prognóstico por período, contexto e motor, com perdas, separada de produção |

## Falta definir

1. Endereço e autenticação entre os servidores.
2. Como o Dndicas prova qual publicação de teste está rodando.
3. Retenção.
4. Limites finais de lote e de combinações.
5. Formato da confirmação e da consulta do Prognóstico.
