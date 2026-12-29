import { isDesktop, markDesktop } from "./runtime"

/** Queda que passa deste prazo conta como falha de reconexão, como a espera da mesa em `table/telemetry.ts`. */
export const RECONNECT_LIMIT = 60_000

/** Acompanha uma mesa aberta: a primeira ação possível e as quedas depois dela. */
export class DesktopTableWatch {
    private usableOnce = false
    private down = false
    private timer?: ReturnType<typeof setTimeout>

    usable() {
        if (!this.usableOnce) markDesktop("table-usable")
        this.usableOnce = true
        if (this.down) markDesktop("connection-restored")
        this.settle()
    }
    disconnected() {
        if (!this.usableOnce || this.down) return
        this.down = true
        markDesktop("connection-lost")
        this.timer = setTimeout(() => {
            markDesktop("connection-failed")
            this.settle()
        }, RECONNECT_LIMIT)
    }
    /** Saiu da mesa ou perdeu o acesso: a queda não tem desfecho. */
    settle() {
        clearTimeout(this.timer)
        this.down = false
    }
}

export const desktopTableWatch = () => (isDesktop() ? new DesktopTableWatch() : undefined)
