import { telemetryErrorType, type TelemetryErrorType } from "@nandobfer/integracoes/telemetria"
import type { TelemetryClient } from "@nandobfer/integracoes/telemetria/browser"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { MoveBlocked } from "../barriers/blocked"
import { CommandRefused, UnconfirmedOperation } from "./realtime/errors"

type Wait = "campaigns.table.open" | "campaigns.table.scene" | "campaigns.table.reconnect"
/** Espera à vista, em ms, depois da qual a mesa é dada como indisponível. */
export const WAIT_LIMIT = 60_000
/** Intervalo mínimo entre duas confirmações medidas: o total de comandos vem do servidor. */
export const COMMAND_EVERY = 10_000
/** Janela de cada resumo de desenho. */
export const RENDER_EVERY = 60_000

function commandError(error: unknown): TelemetryErrorType {
    if (error instanceof MoveBlocked) return "validation"
    if (error instanceof CommandRefused) return "conflict"
    if (error instanceof UnconfirmedOperation) return "timeout"
    return telemetryErrorType(error)
}

/**
 * Espera percebida de quem está na mesa (DND-108). Há no máximo uma espera aberta, e só conta o tempo com a página à vista.
 * Nasce antes de a campanha e o código da mesa chegarem, e não remonta quando a mesa pausa. Definições: `aicontext/modules/telemetry.md`.
 */
export class TableSignals {
    private waiting?: { operation: Wait; since: number }
    private timer?: ReturnType<typeof setTimeout>
    /** `undefined`: a mesa ainda não respondeu; `null`: sem cena. */
    private scene?: string | null
    private commandAt = -Infinity
    private frames?: { since: number; slowest: number }

    constructor(
        private readonly client: Pick<TelemetryClient<TelemetryOperation>, "record">,
        openedAt = performance.now(),
    ) {
        this.waiting = { operation: "campaigns.table.open", since: openedAt }
    }
    /** Começa a contar o prazo. Devolve a saída da mesa. */
    enter() {
        const abort = new AbortController()
        document.addEventListener("visibilitychange", () => this.visibility(), { signal: abort.signal })
        this.arm()
        return () => {
            abort.abort()
            this.leave()
        }
    }
    /** Nova tentativa de abrir, depois de a primeira ter falhado. */
    reopen() {
        if (!this.waiting) this.wait("campaigns.table.open")
    }
    /** A mesa não chegou à tela: a campanha não carregou ou o acesso acabou. */
    refused(error: unknown) {
        this.settle("error", telemetryErrorType(error))
    }
    /** A campanha não tem mesa a abrir (arquivada ou aventura): a página mostra o lobby. */
    absent() {
        this.discard()
    }
    private wait(operation: Wait, since = performance.now()) {
        this.waiting = { operation, since }
        this.arm()
    }
    private arm() {
        clearTimeout(this.timer)
        if (this.waiting && !document.hidden) this.timer = setTimeout(() => this.settle("error", "timeout"), WAIT_LIMIT)
    }
    private settle(outcome: "ok" | "error" | "cancelled", errorType?: TelemetryErrorType) {
        const done = this.waiting
        this.discard()
        if (done) this.client.record(done.operation, { outcome, errorType, durationMs: performance.now() - done.since })
    }
    private discard() {
        clearTimeout(this.timer)
        this.waiting = undefined
    }
    /** Ao voltar para a página, a espera recomeça: ninguém esperou enquanto ela estava oculta. */
    visibility() {
        if (this.waiting && !document.hidden) this.waiting.since = performance.now()
        this.arm()
    }
    /** O que a mesa mostra agora. Sem cena não há espera a medir; a troca de cena substitui a espera que estava aberta. */
    table({ scene, lost, disconnected }: { scene?: string | null; lost: boolean; disconnected: boolean }) {
        if (lost) return this.settle("error", "unauthorized")
        if (scene === null) this.discard()
        else if (scene && this.scene !== undefined && scene !== this.scene && this.waiting?.operation !== "campaigns.table.open") this.wait("campaigns.table.scene")
        if (scene !== undefined) this.scene = scene
        if (disconnected) this.dropped()
    }
    /** A mesa parou sem que a pessoa pedisse. Trocar de cena ou compartilhar o cursor não passa por aqui. */
    dropped() {
        if (this.scene && !this.waiting) this.wait("campaigns.table.reconnect")
    }
    /** A cena aceita a primeira ação. */
    usable() {
        this.settle("ok")
    }
    /** Chame no envio: a escolha da amostra não depende do desfecho. */
    command() {
        const start = performance.now()
        if (start - this.commandAt < COMMAND_EVERY) return
        this.commandAt = start
        return (error?: unknown) =>
            this.client.record("campaigns.table.command", {
                outcome: error === undefined ? "ok" : "error",
                errorType: error === undefined ? undefined : commandError(error),
                durationMs: performance.now() - start,
            })
    }
    /** Tempo de um quadro completo. Sai só o mais lento de cada minuto em que houve desenho. */
    drawn(ms: number) {
        const now = performance.now()
        if (this.frames && now - this.frames.since >= RENDER_EVERY) this.summarize()
        this.frames ??= { since: now, slowest: 0 }
        this.frames.slowest = Math.max(this.frames.slowest, ms)
    }
    private summarize() {
        const { frames } = this
        // Antes de enviar: com o coletor fora do ar, a janela seguinte começa limpa.
        this.frames = undefined
        if (!frames) return
        try {
            this.client.record("campaigns.table.render", { outcome: "ok", durationMs: frames.slowest })
        } catch {
            // Medir nunca pode interromper o desenho.
        }
    }
    leave() {
        this.settle("cancelled")
        this.summarize()
    }
}

/** Uma abertura da ficha na mesa (DND-165): no máximo um registro de cada sinal. */
export class SheetSignals {
    private since = performance.now()
    private stage: "opening" | "fitted" | "zoomed" = "opening"

    constructor(private readonly client: Pick<TelemetryClient<TelemetryOperation>, "record">) {}
    /** Ninguém esperou enquanto a página estava oculta: ao voltar, a contagem recomeça. */
    watch() {
        const abort = new AbortController()
        document.addEventListener("visibilitychange", () => !document.hidden && (this.since = performance.now()), { signal: abort.signal })
        return () => abort.abort()
    }
    /** A ficha está na tela com a primeira escala válida. A contagem é o total de aberturas. */
    fitted() {
        if (this.stage !== "opening") return
        this.stage = "fitted"
        this.settle("campaigns.sheet.fit")
    }
    /** Primeiro uso do zoom manual. Só conta em abertura que também está no total. */
    zoomed() {
        if (this.stage !== "fitted") return
        this.stage = "zoomed"
        this.settle("campaigns.sheet.zoom")
    }
    private settle(operation: "campaigns.sheet.fit" | "campaigns.sheet.zoom") {
        const now = performance.now()
        this.client.record(operation, { outcome: "ok", durationMs: now - this.since })
        this.since = now
    }
}
