/**
 * Só uma aba do navegador toca o som de cada mesa. Quem espera na fila assume quando a outra fecha; `take` toma a vez.
 * Sem Web Locks no navegador, todas as abas tocam.
 */
export function holdSoundTab(name: string, changed: (mine: boolean) => void) {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks
    let closed = false,
        release = () => {}
    if (!locks) {
        changed(true)
        return { take() {}, close() {} }
    }
    let waiting: AbortController | undefined
    const request = (steal: boolean) => {
        waiting?.abort()
        const abort = (waiting = steal ? undefined : new AbortController())
        locks
            .request(name, abort ? { signal: abort.signal } : { steal: true }, () => {
                if (closed) return
                if (waiting === abort) waiting = undefined
                changed(true)
                return new Promise<void>((resolve) => (release = resolve))
            })
            .catch(() => {
                // Outra aba tomou a vez: volta para a fila. Uma espera cancelada por esta própria aba não muda nada.
                if (closed || abort?.signal.aborted) return
                changed(false)
                request(false)
            })
    }
    changed(false)
    request(false)
    return {
        take: () => request(true),
        close() {
            closed = true
            waiting?.abort()
            release()
        },
    }
}
