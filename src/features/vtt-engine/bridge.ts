/**
 * Travessia entre o JavaScript e o binário, medida em uma operação. `input`: preparo dos dados e escrita nos buffers. `call`: dentro das
 * funções exportadas. `output`: cópia, conferência e transformação da resposta. Os adaptadores convertem enquanto escrevem e conferem enquanto
 * leem: separar mais do que isto exigiria uma medição por número.
 */
export type BridgeCost = { calls: number; input: number; call: number; output: number; /** Bytes escritos e copiados nesta operação. */ sent: number; received: number }
/** Planejamento de mapa no processo do aplicativo. `compute`: a conta. `total`: ida e volta. Sem eles, a resposta não chegou. */
export type NativeOutcome = "used" | "late" | "compared" | "different" | "failed"
export type NativeCost = { outcome: NativeOutcome; compute?: number; total?: number }
export type BridgeObserver = { crossed(cost: BridgeCost): void; native(cost: NativeCost): void }

let observer: BridgeObserver | undefined,
    open: (BridgeCost & { mark: number }) | undefined

/** Só a mesa aberta observa. Sem ninguém, nada é medido. Devolve a saída. */
export function observeBridge(next: BridgeObserver) {
    observer = next
    return () => {
        if (observer === next) observer = undefined
    }
}
function tell(run: (observer: BridgeObserver) => void) {
    try {
        if (observer) run(observer)
    } catch {
        // A conta do motor segue sem este sinal.
    }
}
/** Uma operação do contrato, do pedido à resposta pronta. */
export function crossing<T>(run: () => T): T {
    if (!observer || open) return run()
    const own = (open = { calls: 0, input: 0, call: 0, output: 0, sent: 0, received: 0, mark: performance.now() })
    try {
        return run()
    } finally {
        open = undefined
        const { mark, ...cost } = own,
            rest = performance.now() - mark
        // Sem chamada nenhuma, tudo foi preparo.
        if (cost.calls) cost.output += rest
        else cost.input += rest
        tell((observer) => observer.crossed(cost))
    }
}
/** Uma chamada a uma função exportada, com o que veio antes dela na conta do preparo. */
export function crossed<T>(run: () => T): T {
    const own = open
    if (!own) return run()
    const began = performance.now()
    own.input += began - own.mark
    try {
        return run()
    } finally {
        own.mark = performance.now()
        own.call += own.mark - began
        own.calls++
    }
}
export function sent(bytes: number) {
    if (open) open.sent += bytes
}
export function received(bytes: number) {
    if (open) open.received += bytes
}
export const nativePlan = (cost: NativeCost) => tell((observer) => observer.native(cost))

/** Mede cada operação de uma capacidade e dos objetos que ela devolve. */
export function measured<T extends object>(target: T): T {
    return Object.fromEntries(
        Object.entries(target).map(([name, value]) => [
            name,
            typeof value !== "function"
                ? value
                : (...args: unknown[]) => {
                      const answer: unknown = crossing(() => value(...args))
                      return answer && typeof answer === "object" && Object.values(answer).some((part) => typeof part === "function") ? measured(answer) : answer
                  },
        ]),
    ) as T
}
