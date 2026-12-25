import { useSyncExternalStore } from "react"

/** Mesma medida dos estilos compactos em `globals.css`: celular em pé ou deitado. */
export const COMPACT_QUERY = "(max-width: 767.98px), (max-height: 499.98px)"
export const SIDE_QUERY = "(max-height: 499.98px) and (orientation: landscape)"
export const COARSE_QUERY = "(pointer: coarse)"

export type TableLayout = {
    /** Tela pequena: cabeçalho em uma linha, dock e um painel por vez. */
    compact: boolean
    /** Celular deitado: o dock fica na lateral. */
    side: boolean
    /** O último contato foi com o dedo. Troca dicas e mostra a faixa de modo. */
    touch: boolean
    /** Alvos de 44 px. Não volta atrás na mesma visita: um botão não muda de tamanho sob o ponteiro. */
    large: boolean
}
const none: TableLayout = { compact: false, side: false, touch: false, large: false }
const matches = (query: string) => !!window.matchMedia?.(query)?.matches
let state = none,
    stop: (() => void) | undefined
const listeners = new Set<() => void>()
function update(patch: Partial<TableLayout>) {
    const next = { ...state, ...patch }
    if ((Object.keys(next) as (keyof TableLayout)[]).every((key) => next[key] === state[key])) return
    state = next
    listeners.forEach((notify) => notify())
}
const measure = () => ({ compact: matches(COMPACT_QUERY), side: matches(SIDE_QUERY) })
function start() {
    const abort = new AbortController(),
        { signal } = abort
    snapshot()
    const resize = () => update(measure())
    window.addEventListener("resize", resize, { signal })
    const queries = [COMPACT_QUERY, SIDE_QUERY].map((query) => window.matchMedia?.(query))
    queries.forEach((query) => query?.addEventListener?.("change", resize, { signal }))
    // Na soltura, e não no toque: o alvo não pode mudar de lugar no meio do próprio toque.
    window.addEventListener(
        "pointerup",
        (e) => {
            const touch = e.pointerType === "touch"
            update(touch ? { touch, large: true } : { touch })
        },
        { signal, capture: true },
    )
    return () => abort.abort()
}
const subscribe = (notify: () => void) => {
    if (!listeners.size) stop = start()
    listeners.add(notify)
    return () => {
        listeners.delete(notify)
        if (!listeners.size) {
            stop?.()
            stop = undefined
        }
    }
}
/** Antes do primeiro assinante, mede na hora: a mesa já nasce no formato certo, sem piscar. */
function snapshot() {
    if (!listeners.size) {
        const coarse = matches(COARSE_QUERY),
            next = { ...measure(), touch: coarse, large: coarse }
        if ((Object.keys(next) as (keyof TableLayout)[]).some((key) => next[key] !== state[key])) state = next
    }
    return state
}
/** Celular: tela pequena em que o dedo é o ponteiro principal. Um toque na tela de um notebook não o torna celular. */
export const isPhone = () => matches(COMPACT_QUERY) && matches(COARSE_QUERY)
/** Formato da tela e último tipo de ponteiro. Só muda classes: girar o aparelho não desmonta a mesa. */
export const useTableLayout = () => useSyncExternalStore(subscribe, snapshot, () => none)
