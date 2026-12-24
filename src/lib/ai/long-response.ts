import { AsyncLocalStorage } from "node:async_hooks"
import { loggerFor } from "@/lib/logger"

/**
 * O `fetch` do Node corta sozinho uma resposta que fica 300 s em silêncio, antes do cabeçalho ou entre dois trechos. Aqui a espera
 * cresce só para as chamadas feitas dentro de `withLongResponse` (DND-156); fora dele, nada muda.
 *
 * O despachante global é o ponto que o Node expõe ao pacote `undici`, sem precisar dele como dependência. Se uma versão futura o
 * mudar, a chamada segue com o limite do Node e o log avisa.
 */
const DISPATCHER = Symbol.for("undici.globalDispatcher.1")
type Dispatch = (options: object, handler: unknown) => unknown
type Dispatcher = { dispatch?: Dispatch }
const holder = globalThis as unknown as Record<symbol, Dispatcher | undefined>

const waiting = new AsyncLocalStorage<number>()
const ready = new WeakSet<Dispatcher>()

async function prepare(): Promise<boolean> {
    try {
        // O Node só cria o despachante no primeiro uso do `fetch`; este não sai para a rede.
        if (!holder[DISPATCHER]) await fetch("data:,")
        const dispatcher = holder[DISPATCHER]
        if (typeof dispatcher?.dispatch !== "function") return false
        if (ready.has(dispatcher)) return true
        const original = dispatcher.dispatch
        dispatcher.dispatch = function (options, handler) {
            const ms = waiting.getStore()
            return original.call(this, ms === undefined ? options : { ...options, headersTimeout: ms, bodyTimeout: ms }, handler)
        }
        ready.add(dispatcher)
        return true
    } catch {
        return false
    }
}

/** Roda `run` deixando cada resposta ficar até `ms` em silêncio. O prazo total continua sendo o do sinal de quem chama. */
export async function withLongResponse<T>(ms: number, run: () => Promise<T>): Promise<T> {
    if (await prepare()) return waiting.run(ms, run)
    loggerFor({ module: "ai" }).warn({ waitMs: ms }, "[ai] não foi possível ampliar a espera do fetch; vale o limite do Node")
    return run()
}
