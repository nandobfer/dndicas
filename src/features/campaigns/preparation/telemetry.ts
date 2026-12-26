import { telemetryErrorType, type TelemetryErrorType } from "@nandobfer/integracoes/telemetria"
import type { TelemetryClient } from "@nandobfer/integracoes/telemetria/browser"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { recordLast } from "@/features/telemetry/exit"
import { optedOut } from "@/features/telemetry/opt-out"
import { trackCampaignAction, type PreparationAction } from "@/lib/observability/umami"
import { preparationSize, type PreparationSize, type PreparationView } from "../preparation-telemetry-catalog"
import type { PreparationArea } from "../world/constants"

/** Espera à vista, em ms, depois da qual a área é dada como indisponível. */
export const OPEN_LIMIT = 60_000
/** Janela de cada resumo de interação, contada da primeira. */
export const INTERACT_EVERY = 60_000

export interface PreparationPlace {
    area: PreparationArea
    view: PreparationView | null
    /** A cena à vista: o roteiro ou o item do plano aberto. */
    scene: string | null
    /** A sessão cujos caminhos de duração estão abertos (DND-175). */
    comparing?: string | null
}

const OPENED: Partial<Record<PreparationView, PreparationAction>> = { network: "preparacao_rede_aberta", atlas: "preparacao_atlas_aberto", calendar: "preparacao_calendario_aberto" }

/**
 * Espera percebida e uso da Preparação durante uma visita (DND-147): do primeiro desenho da página, ou da mesa, até a pessoa sair.
 * Só conta o tempo com a página à vista. Nenhum id, título ou busca sai daqui. Definições: `aicontext/modules/preparation-telemetry.md`.
 */
export class PreparationVisit {
    private pages = 0
    private exit?: AbortController
    /** Tempo total com a página oculta e desde quando ela está assim. */
    private hidden = 0
    private hiddenAt?: number
    /** Quando a pessoa pediu para ir ao próximo lugar. */
    private movedAt?: number
    private place?: PreparationPlace
    /** Áreas que já responderam, ou falharam, nesta visita. */
    private opened = new Set<PreparationView>()
    private opening?: { view: PreparationView; since: number }
    private timer?: ReturnType<typeof setTimeout>
    private left: string | null = null
    private returning?: { scene: string; since: number }
    private comparing?: { session: string; since: number }
    private sizes = new Map<PreparationView, PreparationSize>()
    private measuring = false
    /** O minuto aberto de cada área, no relógio comum: sair da área, da aba ou da Preparação não o encerra. */
    private minutes = new Map<PreparationView, { since: number; size: PreparationSize; ms: number; close: () => void }>()
    private done = new Set<PreparationAction>()

    constructor(private readonly client: Pick<TelemetryClient<TelemetryOperation>, "record" | "settings">) {}

    /** Relógio que para enquanto a página está oculta. */
    private now() {
        return (this.hiddenAt ?? performance.now()) - this.hidden
    }
    /** Uma página que conta como visita montou. `opening`: ela já é a Preparação, e a espera começa aqui. Devolve a desmontagem. */
    enter(opening: boolean) {
        this.pages++
        if (!this.exit) {
            this.exit = new AbortController()
            this.visibility()
            document.addEventListener("visibilitychange", () => this.visibility(), { signal: this.exit.signal })
        }
        if (opening && !this.place) this.movedAt ??= this.now()
        return () => {
            this.pages--
            // Quando a campanha chega, a página remonta e entra de novo antes desta microtarefa. Se ninguém entrou, a pessoa saiu.
            queueMicrotask(() => {
                if (!this.pages) this.end()
            })
        }
    }
    private end() {
        this.exit?.abort()
        this.exit = this.movedAt = this.hiddenAt = undefined
        this.closed()
        this.opened.clear()
        this.sizes.clear()
        this.done.clear()
    }
    private visibility() {
        if (document.hidden) this.hiddenAt ??= performance.now()
        else if (this.hiddenAt !== undefined) {
            this.hidden += performance.now() - this.hiddenAt
            this.hiddenAt = undefined
        }
        this.arm()
    }
    private arm() {
        clearTimeout(this.timer)
        if (this.opening && !document.hidden) this.timer = setTimeout(() => this.settle("error", "timeout"), Math.max(0, OPEN_LIMIT - (this.now() - this.opening.since)))
    }

    /** A pessoa pediu para ir a outro lugar; a tela ainda vai mudar. */
    moved() {
        this.movedAt = this.now()
    }
    /** O lugar que a tela passou a mostrar. Só a primeira abertura concluída de cada área na visita é medida. */
    show(next: PreparationPlace) {
        const since = this.movedAt ?? this.now()
        this.movedAt = undefined
        const before = this.place
        this.place = next
        if (next.view !== before?.view) {
            // Sair antes de a área responder não é falha nem desistência: a espera só deixa de existir, e a próxima entrada mede de novo.
            this.discard()
            if (next.view && !this.opened.has(next.view)) {
                this.opening = { view: next.view, since }
                this.arm()
            }
        }
        // Trocar de caminho dentro da comparação não é outra abertura.
        if (!next.comparing) this.comparing = undefined
        else if (next.comparing !== before?.comparing) this.comparing = { session: next.comparing, since }
        if (next.scene === before?.scene) return
        this.returning = next.scene && next.scene === this.left ? { scene: next.scene, since } : undefined
        if (before?.scene) this.left = before.area === next.area ? null : before.scene
    }
    /** A central saiu da tela. A visita continua: na mesa, ela pode ser reaberta. */
    closed() {
        this.discard()
        this.place = this.returning = this.comparing = undefined
        this.left = null
    }
    /** O conteúdo atual da área responde à pessoa, com esta quantidade de elementos carregados. */
    ready(view: PreparationView, elements: number) {
        this.sizes.set(view, preparationSize(elements))
        const action = OPENED[view]
        if (action) this.did(action)
        if (this.opening?.view === view) this.settle("ok")
        this.opened.add(view)
    }
    failed(view: PreparationView, error: unknown) {
        if (this.opening?.view === view) this.settle("error", telemetryErrorType(error))
    }
    /** O endereço levou a outra tela dentro da área: não há abertura a medir. */
    skipped(view: PreparationView) {
        if (this.opening?.view === view) this.discard()
    }
    /** O conteúdo da cena está à vista. */
    sceneShown(scene: string) {
        if (this.returning?.scene !== scene) return
        this.client.record("preparation.scene.return", { outcome: "ok", durationMs: this.now() - this.returning.since })
        this.returning = undefined
        this.did("preparacao_cena_retomada")
    }
    /** Os caminhos da sessão podem ser comparados, ou não abriram. Uma vez por abertura. */
    compared(session: string, error?: unknown) {
        if (this.comparing?.session !== session) return
        const { since } = this.comparing
        this.comparing = undefined
        this.client.record("preparation.route.compare", { outcome: error ? "error" : "ok", errorType: error ? telemetryErrorType(error) : undefined, durationMs: this.now() - since })
    }
    private settle(outcome: "ok" | "error", errorType?: TelemetryErrorType) {
        const done = this.opening
        this.discard()
        if (!done) return
        this.opened.add(done.view)
        this.client.record(`preparation.${done.view}.open`, { outcome, errorType, durationMs: this.now() - done.since })
    }
    private discard() {
        clearTimeout(this.timer)
        this.opening = undefined
    }

    /** Mede, do gesto ao quadro seguinte, os cliques, teclas e giros de roda dentro das áreas. Arrastar não entra. */
    watch(root: HTMLElement) {
        const abort = new AbortController()
        for (const type of ["click", "keydown", "wheel"]) root.addEventListener(type, (event) => this.interacted(event), { capture: true, passive: true, signal: abort.signal })
        return () => abort.abort()
    }
    private interacted(event: Event) {
        const view = this.place?.view
        const size = view && this.sizes.get(view)
        if (!size || this.measuring || document.hidden || !(event.target instanceof Element && event.target.closest("[data-preparation-panel]"))) return
        this.measuring = true
        const start = event.timeStamp
        const { hidden } = this
        requestAnimationFrame(() =>
            // Depois do quadro, e não antes dele.
            setTimeout(() => {
                this.measuring = false
                if (!document.hidden && hidden === this.hidden && this.place?.view === view) this.interaction(view, size, performance.now() - start)
            }),
        )
    }
    /** Uma amostra por minuto e área, com a interação mais lenta dele. Só sai no fim do minuto, ou quando a página é fechada. */
    private interaction(view: PreparationView, size: PreparationSize, ms: number) {
        const now = performance.now()
        const open = this.minutes.get(view)
        // Com a aba oculta, o navegador pode atrasar o temporizador.
        if (open && now - open.since >= INTERACT_EVERY) open.close()
        else if (open) {
            if (ms > open.ms) Object.assign(open, { size, ms })
            return
        }
        const close = (leaving = document.hidden) => {
            clearTimeout(timer)
            window.removeEventListener("pagehide", leave)
            this.minutes.delete(view)
            const operation = `preparation.${view}.interact_${minute.size}` as const
            const result = { outcome: "ok", durationMs: minute.ms } as const
            if (leaving) recordLast(this.client, operation, result)
            else this.client.record(operation, result)
        }
        const leave = () => close(true)
        const minute = { since: now, size, ms, close: () => close() }
        const timer = setTimeout(minute.close, INTERACT_EVERY)
        window.addEventListener("pagehide", leave)
        this.minutes.set(view, minute)
    }

    /** Uso de um recurso, no máximo uma vez por visita. Só o nome fixo é enviado, e nada sai de quem recusa a coleta no navegador. */
    did(action: PreparationAction) {
        if (this.done.has(action) || optedOut()) return
        this.done.add(action)
        trackCampaignAction(action)
    }
    /** Os mesmos componentes de menção servem ao diário e à mesa: só conta com a central aberta. */
    mentioned() {
        if (this.place) this.did("preparacao_mencao_aberta")
    }
}
