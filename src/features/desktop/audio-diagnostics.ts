/** Indicadores locais da chamada, enquanto a página estiver aberta. Nenhum aparelho, tecla ou pessoa entra aqui e nada é enviado. */
export interface AudioReport {
    recovered: number
    failed: number
    lastMs: number | null
    slowestMs: number | null
    /** Captura encerrada pelo aparelho ou pela permissão, sem ninguém pedir. */
    interruptions: number
    /** Avisos inválidos ou antigos e recuperações sem desfecho. */
    discarded: number
}

/** Sem outro aparelho neste prazo, a recuperação falhou. */
export const RECOVERY_LIMIT_MS = 60_000

let report: AudioReport = { recovered: 0, failed: 0, lastMs: null, slowestMs: null, interruptions: 0, discarded: 0 }
export const audioReport = () => report
export const interruptedAudio = () => void (report = { ...report, interruptions: report.interruptions + 1 })
export const discardedAudio = () => void (report = { ...report, discarded: report.discarded + 1 })

/** Da perda até haver uma entrada disponível ou a saída tocar em outro aparelho. Avisos repetidos da mesma perda não recomeçam a conta. */
export class DeviceRecovery {
    private readonly open = new Map<MediaDeviceKind, { at: number; timer: ReturnType<typeof setTimeout> }>()

    lost(kind: MediaDeviceKind) {
        if (this.open.has(kind)) return
        this.open.set(kind, { at: performance.now(), timer: setTimeout(() => this.failed(kind), RECOVERY_LIMIT_MS) })
    }
    recovered(kind: MediaDeviceKind) {
        const started = this.end(kind)
        if (!started) return
        const lastMs = Math.round(performance.now() - started.at)
        report = { ...report, recovered: report.recovered + 1, lastMs, slowestMs: Math.max(report.slowestMs ?? 0, lastMs) }
    }
    failed(kind: MediaDeviceKind) {
        if (this.end(kind)) report = { ...report, failed: report.failed + 1 }
    }
    /** A chamada acabou antes do desfecho. */
    settle() {
        for (const kind of [...this.open.keys()]) {
            this.end(kind)
            discardedAudio()
        }
    }
    private end(kind: MediaDeviceKind) {
        const started = this.open.get(kind)
        clearTimeout(started?.timer)
        this.open.delete(kind)
        return started
    }
}
