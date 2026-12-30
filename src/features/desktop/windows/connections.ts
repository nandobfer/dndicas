/** Conexões WebSocket abertas pela mesa, por quantidade de janelas destacadas. Destacar não pode aumentar o número. */
export type ConnectionUse = { current: number; peak: number }

const MAX = 3
const live = new Set<WebSocket>()
/** Com 0, 1, 2 e 3 ou mais auxiliares; `null` onde nada foi medido. */
let uses: readonly (ConnectionUse | null)[] = [null, null, null, null]
let windows = 0

function measure() {
    const index = Math.min(windows, MAX)
    uses = uses.map((use, at) => (at === index ? { current: live.size, peak: Math.max(use?.peak ?? 0, live.size) } : use))
}
export const connectionUses = () => uses
export function countWindows(count: number) {
    if (count === windows) return
    windows = count
    measure()
}

const counted = new WeakSet<object>()
/** Conta as conexões criadas a partir desta janela, principal ou auxiliar. */
export function countConnections(view: Window) {
    const realm = view as Window & { WebSocket?: typeof WebSocket }
    const Original = realm.WebSocket
    if (typeof Original !== "function" || counted.has(Original)) return
    const value = new Proxy(Original, {
        construct(target, args, self) {
            const socket = Reflect.construct(target, args, self) as WebSocket
            live.add(socket)
            measure()
            socket.addEventListener("close", () => {
                live.delete(socket)
                measure()
            })
            return socket
        },
    })
    counted.add(value)
    Object.defineProperty(realm, "WebSocket", { configurable: true, writable: true, value })
}
