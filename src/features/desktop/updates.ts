import { useSyncExternalStore } from "react"
import { hasCapability, readUpdateStatus, reportActivity } from "./runtime"
import { currentHolds, freezePage, isPageFrozen, onUpdateHolds, watchEditedDialogs } from "./update-activity"
import type { UpdateStatus } from "./update-contract"

/** Pergunta do aplicativo logo antes de encerrar; `detail` é o número que a resposta repete. */
const PROBE_EVENT = "dndicas-desktop-activity"
/** O aplicativo parou (`true`) ou soltou (`false`) a janela para abrir o instalador. */
const FREEZE_EVENT = "dndicas-desktop-freeze"
/** A saída aceita espera uma verificação: a central abre para mostrar isso e permitir desistir. */
const WAITING_EVENT = "dndicas-desktop-waiting"
const IDLE_MS = 5_000
const OPEN_MS = 1_000
/** O aplicativo esquece o que a página disse depois de 90 s. */
const REPEAT_MS = 20_000

export interface UpdatesView {
    /** `undefined` antes da primeira resposta; `null` quando o aplicativo não respondeu como esperado. */
    status: UpdateStatus | null | undefined
    /** Fim da última atualização. Continua na central depois que o aplicativo o esquece. */
    outcome: UpdateStatus["outcome"]
    /** Central de atualizações aberta. */
    open: boolean
}

const EMPTY: UpdatesView = { status: undefined, outcome: null, open: false }
let view = EMPTY
const listeners = new Set<() => void>()
function publish(next: Partial<UpdatesView>) {
    view = { ...view, ...next }
    listeners.forEach((listener) => listener())
}
function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}
export const useDesktopUpdates = () => useSyncExternalStore(subscribe, () => view, () => EMPTY)

let refreshNow: (() => Promise<void>) | undefined
export const refreshUpdates = () => refreshNow?.() ?? Promise.resolve()
export function showUpdates(open: boolean) {
    publish({ open })
    void refreshUpdates()
}

/** Mantém o aplicativo informado do que está aberto e a página informada da atualização. Devolve como parar. */
export function startUpdates(): () => void {
    if (!hasCapability("desktop.updates")) return () => undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let page: number | null = null
    let sent = { key: "", at: 0 }

    async function refresh() {
        const status = await readUpdateStatus().catch(() => null)
        if (stopped) return
        page = status?.page ?? null
        publish({ status, outcome: status?.outcome ?? view.outcome })
    }
    async function report(probe: number | null) {
        const holds = currentHolds()
        const frozen = isPageFrozen()
        const key = `${page}:${frozen}:${holds.join()}`
        if (page === null || (probe === null && key === sent.key && Date.now() - sent.at < REPEAT_MS)) return
        sent = { key, at: Date.now() }
        await reportActivity(page, holds, probe, frozen)
    }
    /** O número da página muda a cada navegação: uma recusa pede o número atual e tenta mais uma vez. */
    async function tell(probe: number | null) {
        try {
            if (page === null) await refresh()
            await report(probe)
        } catch {
            sent = { key: "", at: 0 }
            await refresh()
            if (!stopped) await report(probe).catch(() => void (sent = { key: "", at: 0 }))
        }
    }
    async function turn() {
        clearTimeout(timer)
        await refresh()
        await tell(null)
        clearTimeout(timer)
        if (!stopped) timer = setTimeout(() => void turn(), view.open ? OPEN_MS : IDLE_MS)
    }
    const probed = (event: Event) => {
        const { detail } = event as CustomEvent<unknown>
        if (typeof detail === "number") void tell(detail)
    }
    let unfreeze: (() => void) | undefined
    const froze = (event: Event) => {
        unfreeze?.()
        unfreeze = (event as CustomEvent<unknown>).detail === true ? freezePage() : undefined
    }
    const waiting = () => showUpdates(true)
    refreshNow = turn
    window.addEventListener(PROBE_EVENT, probed)
    window.addEventListener(FREEZE_EVENT, froze)
    window.addEventListener(WAITING_EVENT, waiting)
    const unwatch = [onUpdateHolds(() => void tell(null)), watchEditedDialogs()]
    void turn()
    return () => {
        stopped = true
        clearTimeout(timer)
        refreshNow = undefined
        window.removeEventListener(PROBE_EVENT, probed)
        window.removeEventListener(FREEZE_EVENT, froze)
        window.removeEventListener(WAITING_EVENT, waiting)
        unfreeze?.()
        unwatch.forEach((stop) => stop())
        publish(EMPTY)
    }
}
