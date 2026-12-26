/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { INTERACT_EVERY, OPEN_LIMIT, PreparationVisit, type PreparationPlace } from "@/features/campaigns/preparation/telemetry"
import { recordLast } from "@/features/telemetry/exit"
import { trackCampaignAction } from "@/lib/observability/umami"

vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
// O envio de saída, com o cliente de verdade, está em `preparation-exit.test.ts`.
vi.mock("@/features/telemetry/exit", () => ({ recordLast: vi.fn() }))

const at = (area: PreparationPlace["area"], view: PreparationPlace["view"] = null, scene: string | null = null): PreparationPlace => ({ area, view, scene })
const home = at("visao-geral")
const network = at("rede", "network")
const atlas = at("atlas", "atlas")
const script = (id: string) => at("sessoes", null, id)

const record = vi.fn()
const recorded = () => record.mock.calls.map(([operation, { outcome, errorType, durationMs }]) => [operation, outcome, ...(errorType ? [errorType] : []), Math.round(durationMs)])
const uses = () => vi.mocked(trackCampaignAction).mock.calls.map(([action]) => action)
const later = (ms: number) => vi.advanceTimersByTime(ms)
const hide = (hidden: boolean) => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(hidden)
    document.dispatchEvent(new Event("visibilitychange"))
}
let visit: PreparationVisit
const leaves: (() => void)[] = []
/** A pessoa pede para ir, e a tela muda 10 ms depois. */
const go = (place: PreparationPlace) => {
    visit.moved()
    later(10)
    visit.show(place)
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "requestAnimationFrame", "cancelAnimationFrame"] })
    vi.clearAllMocks()
    vi.mocked(recordLast).mockImplementation((_client, operation, result) => record(operation, result))
    visit = new PreparationVisit({ record, settings: () => ({ enabled: true, sampleRate: 1 }) })
    const enter = visit.enter.bind(visit)
    visit.enter = (opening) => {
        const leave = enter(opening)
        let left = false
        const once = () => {
            if (!left) leave()
            left = true
        }
        leaves.push(once)
        return once
    }
})
afterEach(async () => {
    // A visita deste caso não pode responder à página do seguinte.
    for (const leave of leaves.splice(0)) leave()
    await Promise.resolve()
    document.body.innerHTML = ""
    vi.restoreAllMocks()
    vi.useRealTimers()
})

describe("abertura da área", () => {
    it("conta do pedido até o conteúdo responder, só na primeira vez da visita", () => {
        visit.enter(false)
        visit.show(home)
        go(network)
        later(400)
        visit.ready("network", 3)
        visit.ready("network", 4)
        go(home)
        go(network)
        later(5)
        visit.ready("network", 4)
        expect(recorded()).toEqual([["preparation.network.open", "ok", 410]])
        expect(uses()).toEqual(["preparacao_rede_aberta"])
    })

    it("abrir direto na área conta desde a entrada, inclusive quando a página remonta com a campanha", async () => {
        const first = visit.enter(true)
        later(300)
        first()
        visit.enter(true)
        await Promise.resolve()
        visit.show(at("linha-do-tempo", "timeline"))
        later(100)
        visit.ready("timeline", 1)
        expect(recorded()).toEqual([["preparation.timeline.open", "ok", 400]])
    })

    it("sair antes de responder não conta, e a volta mede a primeira abertura concluída", () => {
        visit.enter(false)
        go(network)
        later(700)
        go(home)
        expect(recorded()).toEqual([])
        go(network)
        later(300)
        visit.ready("network", 1)
        go(home)
        go(network)
        visit.ready("network", 1)
        expect(recorded()).toEqual([["preparation.network.open", "ok", 310]])
    })

    it("a falha conta uma vez, e tentar de novo não vira sucesso", () => {
        visit.enter(false)
        go(atlas)
        later(20)
        visit.failed("atlas", Object.assign(new Error("x"), { isAxiosError: true, response: { status: 500 } }))
        visit.ready("atlas", 1)
        expect(recorded()).toHaveLength(1)
        expect(recorded()[0]!.slice(0, 2)).toEqual(["preparation.atlas.open", "error"])
    })

    it("sem resposta no limite é indisponível; página oculta não gasta o tempo", () => {
        visit.enter(false)
        go(atlas)
        later(OPEN_LIMIT / 2)
        hide(true)
        later(OPEN_LIMIT * 5)
        expect(recorded()).toEqual([])
        hide(false)
        later(OPEN_LIMIT / 2 - 20)
        expect(recorded()).toEqual([])
        later(20)
        expect(recorded()).toEqual([["preparation.atlas.open", "error", "timeout", OPEN_LIMIT]])
    })

    it("o endereço que leva a outra tela da área não deixa abertura pendente", () => {
        visit.enter(false)
        go(at("linha-do-tempo", "timeline", "n1"))
        visit.skipped("timeline")
        later(OPEN_LIMIT * 2)
        visit.ready("timeline", 1)
        expect(recorded()).toEqual([])
    })
})

describe("visita", () => {
    it("sair da página encerra: a próxima mede e conta de novo", async () => {
        const leave = visit.enter(true)
        visit.show(network)
        visit.ready("network", 1)
        visit.closed()
        leave()
        await Promise.resolve()
        visit.enter(true)
        visit.show(network)
        visit.ready("network", 1)
        expect(recorded()).toHaveLength(2)
        expect(uses()).toEqual(["preparacao_rede_aberta", "preparacao_rede_aberta"])
    })

    it("fechar e reabrir a central na mesa é a mesma visita", () => {
        visit.enter(false)
        for (let i = 0; i < 2; i++) {
            visit.show(network)
            visit.ready("network", 1)
            visit.closed()
        }
        expect(recorded()).toHaveLength(1)
        expect(uses()).toHaveLength(1)
    })

    it("a menção só conta com a central aberta", () => {
        visit.enter(false)
        visit.mentioned()
        expect(uses()).toEqual([])
        visit.show(home)
        visit.mentioned()
        visit.mentioned()
        expect(uses()).toEqual(["preparacao_mencao_aberta"])
    })
})

describe("volta à cena", () => {
    it("conta só o tempo da volta, e não o que durou a consulta", () => {
        visit.enter(false)
        go(script("s1"))
        visit.sceneShown("s1")
        go(at("materiais"))
        later(90_000)
        go(script("s1"))
        later(40)
        visit.sceneShown("s1")
        visit.sceneShown("s1")
        expect(recorded()).toEqual([["preparation.scene.return", "ok", 50]])
        expect(uses()).toEqual(["preparacao_cena_retomada"])
    })

    it.each<[string, PreparationPlace[]]>([
        ["outra cena", [script("s1"), at("materiais"), script("s2")]],
        ["fechar a cena na própria área", [script("s1"), at("sessoes"), script("s1")]],
        ["a primeira abertura", [at("materiais"), script("s1")]],
    ])("%s não é volta", (_name, places) => {
        visit.enter(false)
        for (const place of places) {
            go(place)
            if (place.scene) visit.sceneShown(place.scene)
        }
        expect(recorded()).toEqual([])
    })
})

describe("interação", () => {
    /** Um gesto na área cujo quadro seguinte sai `ms` depois. */
    const gesture = (ms: number, type = "click", target = "#dentro") => {
        const event = new Event(type, { bubbles: true })
        Object.defineProperty(event, "timeStamp", { value: performance.now() - ms })
        const before = record.mock.calls.length
        document.querySelector(target)!.dispatchEvent(event)
        vi.advanceTimersToNextFrame()
        vi.advanceTimersByTime(1)
        return record.mock.calls.length - before
    }
    let unwatch: () => void
    beforeEach(() => {
        document.body.innerHTML = '<section><button id="fora"></button><div data-preparation-panel="network"><button id="dentro"></button></div></section>'
        unwatch = visit.watch(document.querySelector("section")!)
        visit.enter(false)
        go(network)
    })

    /** O que saiu, com a duração exata: o gesto mais lento e o quadro que o mostrou. */
    const samples = () => recorded().map(([operation, , ms]) => [operation, Math.floor((ms as number) / 100) * 100])

    it("entrega só a mais lenta de cada minuto, no fim dele e na faixa de elementos do momento", () => {
        visit.ready("network", 51)
        record.mockClear()
        for (const ms of [30, 400, 60]) gesture(ms)
        expect(recorded()).toEqual([])
        later(INTERACT_EVERY)
        expect(samples()).toEqual([["preparation.network.interact_medium", 400]])
        // Sem gesto, o minuto seguinte não tem amostra.
        later(INTERACT_EVERY)
        gesture(700, "keydown")
        later(INTERACT_EVERY)
        expect(samples()).toEqual([["preparation.network.interact_medium", 400], ["preparation.network.interact_medium", 700]])
    })

    it("ocultar a aba não encerra o minuto: o gesto mais lento depois da volta é o que sai, uma vez", () => {
        visit.ready("network", 201)
        record.mockClear()
        gesture(400)
        hide(true)
        later(5_000)
        hide(false)
        gesture(900)
        hide(true)
        expect(recorded()).toEqual([])
        later(INTERACT_EVERY)
        expect(samples()).toEqual([["preparation.network.interact_large", 900]])
    })

    it("trocar de área no mesmo minuto não gera outra amostra, e a mais lenta de todas é a que vale", () => {
        visit.ready("network", 1)
        record.mockClear()
        for (let i = 0; i < 4; i++) {
            gesture(100 + i * 100)
            go(home)
            go(network)
        }
        expect(recorded()).toEqual([])
        later(INTERACT_EVERY)
        expect(samples()).toEqual([["preparation.network.interact_small", 400]])
    })

    it("quem sai da Preparação não perde o minuto, e fechar a página o entrega na hora, uma vez", async () => {
        visit.ready("network", 1)
        record.mockClear()
        gesture(300)
        for (const leave of leaves.splice(0)) leave()
        await Promise.resolve()
        expect(recorded()).toEqual([])
        window.dispatchEvent(new Event("pagehide"))
        expect(samples()).toEqual([["preparation.network.interact_small", 300]])
        window.dispatchEvent(new Event("pagehide"))
        later(INTERACT_EVERY)
        expect(samples()).toEqual([["preparation.network.interact_small", 300]])
    })

    it("com o temporizador atrasado pela aba oculta, o gesto da volta já é do minuto seguinte", () => {
        visit.ready("network", 1)
        record.mockClear()
        gesture(400)
        const real = performance.now()
        const clock = vi.spyOn(performance, "now").mockImplementation(() => real + INTERACT_EVERY)
        gesture(900)
        clock.mockRestore()
        expect(samples()).toEqual([["preparation.network.interact_small", 400]])
    })

    it("antes de a área responder, fora dela, com a página oculta ou depois de desmontar, não mede", () => {
        gesture(100)
        visit.ready("network", 1)
        record.mockClear()
        gesture(100, "click", "#fora")
        hide(true)
        gesture(100)
        hide(false)
        unwatch()
        gesture(100)
        go(home)
        later(INTERACT_EVERY)
        expect(recorded()).toEqual([])
    })
})

describe("quem recusa a coleta no navegador", () => {
    it.each([
        ["Global Privacy Control", "globalPrivacyControl", true],
        ["Do Not Track", "doNotTrack", "1"],
    ])("%s: nenhum uso sai para o Umami", (_name, key, value) => {
        Object.defineProperty(navigator, key, { value, configurable: true })
        try {
            visit.enter(false)
            visit.did("preparacao_escudo_aberto")
            visit.did("preparacao_busca_feita")
            expect(uses()).toEqual([])
        } finally {
            Reflect.deleteProperty(navigator, key)
        }
        visit.did("preparacao_escudo_aberto")
        expect(uses()).toEqual(["preparacao_escudo_aberto"])
    })
})

describe("caminhos de duração (DND-175)", () => {
    const compare = (session: string | null): PreparationPlace => ({ ...at("sessoes"), comparing: session })
    it("mede da abertura até poder comparar, uma vez por abertura", () => {
        visit.enter(false)
        go(compare("s1"))
        later(300)
        visit.compared("s1")
        // Trocar de caminho ou reler não é outra abertura, e a resposta de outra sessão não conta.
        go(compare("s1"))
        visit.compared("s1")
        visit.compared("s2")
        expect(recorded()).toEqual([["preparation.route.compare", "ok", 310]])
        go(script("s1"))
        go(compare("s1"))
        visit.compared("s1", new Error("caiu"))
        expect(recorded().at(-1)!.slice(0, 2)).toEqual(["preparation.route.compare", "error"])
    })
    it("sair antes de abrir não gera medida", () => {
        visit.enter(false)
        go(compare("s1"))
        go(home)
        visit.compared("s1")
        expect(recorded()).toEqual([])
    })
})
