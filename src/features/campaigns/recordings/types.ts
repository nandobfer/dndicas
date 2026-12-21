export const labels = {
    starting: "Iniciando gravação…",
    recording: "Gravando",
    pausing: "Pausando gravação…",
    paused: "Gravação pausada",
    resuming: "Retomando gravação…",
    finalizing: "Finalizando gravação…",
    completed: "Concluída",
    partial: "Concluída com lacunas",
    failed: "Falha na gravação",
}
export const media = {
    pending: "Áudio em recuperação",
    available: "Áudio disponível",
    deleting: "Excluindo áudio…",
    deleted: "Áudio excluído",
    expired: "Áudio expirado",
    unavailable: "Sem áudio disponível",
}
export type Status = keyof typeof labels
export type Interval = { start: number; end?: number }
export type Current = {
    now: number
    days: number
    owner: boolean
    revision: number
    id?: string
    status?: Status
    elapsed: number
    since?: number
    waiting?: boolean
    warning?: boolean
}
export type Summary = {
    id: string
    startedAt: number
    endedAt: number
    status: Status
    revision: number
    visibility: "owner" | "campaign"
    audioStatus: keyof typeof media
    expiresAt: number
    count: number
    uncertainGap?: boolean
    duration: number
}
export type Detail = Summary & {
    owner: boolean
    intervals: Interval[]
    people: {
        id: string
        name: string
        color: string
        role: string
        periods: Interval[]
    }[]
    segments: {
        id: string
        member: string
        start: number
        end: number
        gap: boolean
    }[]
    markers: { id: string; title: string; at: number }[]
}
export const duration = (rows: (Interval & { cutoff?: number })[], now: number) =>
    rows.reduce((n, x) => n + Math.max(0, (x.cutoff ?? x.end ?? now) - x.start), 0)
export function clock(ms: number) {
    const s = Math.floor(Math.max(0, ms) / 1000)
    return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, "0")).join(":")
}
