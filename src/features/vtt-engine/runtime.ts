import { capabilities, failureReason, gestureCapabilities, type Capability, type EngineCore, type EngineKind, type FailureReason, type Preference } from "./contracts"

export type CapabilityState = {
    /** `idle`: ninguém pediu o Rust ainda. `failed`: em recuperação, até alguém pedir nova tentativa. */
    phase: "idle" | "loading" | "ready" | "failed"
    reason: FailureReason | null
    /** Motor que respondeu à última operação, ou `null` se ainda não houve nenhuma. */
    effective: EngineKind | null
}
export type RuntimeState = Readonly<Record<Capability, Readonly<CapabilityState>>> & { readonly version: string | null }

export type RuntimeOptions = {
    classic: EngineCore
    load: () => Promise<EngineCore>
    preference: (capability: Capability) => Preference
    /** Uma operação respondida, com o custo em ms. `recovered`: o Rust falhou nela, e o clássico a refez. */
    onOperation?: (capability: Capability, kind: EngineKind, ms: number, recovered: boolean) => void
    /** Um núcleo entrou ou saiu da memória. */
    onCore?: () => void
    /** O Rust falhou. `loading`: não chegou a carregar, e a mesma falha vale para todas as capacidades. `fallback`: já respondia. */
    onFailure?: (failure: { capabilities: Capability[]; loading: boolean; fallback: boolean }) => void
}
const idle: CapabilityState = { phase: "idle", reason: null, effective: null }
const blank: RuntimeState = { grid: idle, measurement: idle, collision: idle, map: idle, movement: idle, light: idle, sight: idle, fog: idle, compose: idle, version: null }

/**
 * Escolhe o motor de cada capacidade e troca para o clássico quando o Rust falha. A escolha fica presa do começo ao fim do gesto:
 * preferência nova ou carregamento que termina no meio só valem no próximo. Cada gesto
 * prende só as capacidades que usa: a régua não pede a colisão, nem o arraste pede a régua.
 */
export class EngineRuntime {
    private state = blank
    private core?: EngineCore
    private loading?: Promise<void>
    /** Muda ao sair da mesa: um carregamento anterior que termina depois é descartado. */
    private session = 0
    private readonly pinned: Partial<Record<Capability, EngineCore>> = {}
    private readonly listeners = new Set<() => void>()

    constructor(private readonly options: RuntimeOptions) {}

    readonly snapshot = () => this.state
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    memory() {
        return this.core?.memory() ?? null
    }
    /** Este núcleo ainda pode responder: é o atual ou está preso a um gesto que não terminou. */
    holds(core: EngineCore) {
        return core === this.options.classic || core === this.core || Object.values(this.pinned).includes(core)
    }
    /** É o núcleo atual. Para quem não é de gesto, o substituído já não serve, mesmo que uma medição ainda o prenda. */
    current(core: EngineCore) {
        return core === this.core
    }
    private hold(core?: EngineCore) {
        if (this.core === core) return
        this.core = core
        this.options.onCore?.()
    }
    private set(names: readonly Capability[], patch: Partial<CapabilityState>, version = this.state.version) {
        this.state = { ...this.state, ...Object.fromEntries(names.map((c) => [c, { ...this.state[c], ...patch }])), version }
        this.listeners.forEach((notify) => notify())
    }
    private pick(capability: Capability, passive?: boolean, preference = this.options.preference(capability)): EngineCore {
        const { classic } = this.options
        if (preference === "classic" || this.state[capability].phase === "failed") return classic
        if (this.core) return this.core
        if (!passive) void this.request()
        return classic
    }
    /** Começo de um gesto: fixa o motor das capacidades que ele usa. `passive`: sem pedir carregamento. O mapa, a luz, a visão, a névoa e a composição não são de gesto. */
    begin(names: readonly Capability[] = gestureCapabilities, passive?: boolean) {
        for (const c of names) this.pinned[c] = this.pick(c, passive)
    }
    end(names: readonly Capability[] = capabilities) {
        for (const c of names) delete this.pinned[c]
    }
    /** Motor que responde agora por esta capacidade. `preference`: a de quem a fixou antes, no lugar da atual. */
    kind(capability: Capability, preference?: Preference): EngineKind {
        return (this.pinned[capability] ?? this.pick(capability, true, preference)).kind
    }
    /** Carrega o núcleo. Chamadas ao mesmo tempo dividem um só carregamento. */
    request() {
        if (this.core || this.loading) return this.loading ?? Promise.resolve()
        const session = this.session,
            { load, onFailure } = this.options
        this.set(capabilities, { phase: "loading", reason: null })
        this.loading = load().then(
            (core) => {
                if (session !== this.session) return
                this.loading = undefined
                this.hold(core)
                const missing = capabilities.filter((c) => core.problem(c))
                for (const c of capabilities) this.set([c], { phase: core.problem(c) ? "failed" : "ready", reason: core.problem(c) }, core.version)
                if (missing.length) onFailure?.({ capabilities: missing, loading: true, fallback: false })
            },
            (error) => {
                if (session !== this.session) return
                this.loading = undefined
                this.set(capabilities, { phase: "failed", reason: failureReason(error) })
                onFailure?.({ capabilities: [...capabilities], loading: true, fallback: false })
            },
        )
        return this.loading
    }
    /** Nova tentativa pedida pela pessoa. Liga um núcleo novo: o que falhou pode ter ficado com o estado pela metade. */
    retry() {
        if (this.loading) return this.loading
        this.hold()
        return this.request()
    }
    /**
     * Responde uma operação. Se o Rust falhar, refaz na hora no clássico com os mesmos dados. `passive` usa o que já estiver pronto,
     * sem pedir carregamento: vale para o que só é exibido. `preference` é como em `kind`.
     */
    use<T>(capability: Capability, run: (core: EngineCore) => T, passive?: boolean, preference?: Preference): T {
        const core = this.pinned[capability] ?? this.pick(capability, passive, preference)
        if (core.kind === "classic") return this.timed(capability, core, run)
        try {
            return this.timed(capability, core, run)
        } catch (error) {
            if (this.pinned[capability]) this.pinned[capability] = this.options.classic
            this.set([capability], { phase: "failed", reason: failureReason(error) })
            this.options.onFailure?.({ capabilities: [capability], loading: false, fallback: true })
            return this.timed(capability, this.options.classic, run, true)
        }
    }
    private timed<T>(capability: Capability, core: EngineCore, run: (core: EngineCore) => T, recovered = false) {
        const start = performance.now(),
            result = run(core)
        this.options.onOperation?.(capability, core.kind, performance.now() - start, recovered)
        if (this.state[capability].effective !== core.kind) this.set([capability], { effective: core.kind })
        return result
    }
    /** Saída da mesa: solta o núcleo e ignora o que ainda estiver carregando. */
    dispose() {
        this.session++
        this.loading = undefined
        this.end()
        this.hold()
        this.state = blank
        this.listeners.forEach((notify) => notify())
    }
}
