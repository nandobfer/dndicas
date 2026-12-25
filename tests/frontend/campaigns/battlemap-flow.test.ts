import { describe, it, expect } from "vitest"
import { battlemapFlow } from "@/features/campaigns/battlemaps/flow"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import type { Availability, Content, Draft } from "@/features/campaigns/battlemaps/schema"

const settings = { name: "Castelo de strahd", description: "Salões", style: "", rows: 30, columns: 40, unit: "m" as const, distance: 1.5 }
const plan = { rooms: [{ x: 0, y: 0, w: 8, h: 8, name: "Salão" }], openings: [], lights: [] }
const content = (c: Partial<Content> = {}): Content => ({
    graph: emptyGraph(),
    checked: false,
    resolved: [],
    rejected: [],
    lights: [],
    issues: [],
    ...c,
})
const draft = (current: Content, extra: Partial<Draft> = {}): Draft =>
    ({ id: "a", revision: 9, settings, upload: false, width: 2800, height: 2100, grid: initialGrid, current, ...extra }) as Draft
const on: Availability = { plan: { available: true }, vision: { available: true }, image: { available: true }, configurable: true }
const visionOff: Availability = { ...on, vision: { available: false, reason: "disabled" } }
const issue = { a: { x: 0, y: 0 }, b: { x: 0, y: 100 }, message: "Nova parede", key: "x" }

describe("ação principal por estado", () => {
    it.each([
        ["sem planta", draft(content()), "plan"],
        ["planta não aprovada", draft(content({ plan })), "approve-plan"],
        ["planta aprovada", draft(content({ plan }), { accepted: content({ plan }) }), "image"],
        ["arte pronta sem análise", draft(content({ plan, asset: "art" }), { accepted: content({ plan }) }), "approve"],
        ["aprovada", draft(content({ plan, asset: "art", approval: "manual" }), { accepted: content({ plan, asset: "art", approval: "manual" }) }), "save"],
        [
            "salva",
            draft(content({ plan, asset: "art", approval: "manual" }), { accepted: content({ plan, asset: "art", approval: "manual" }), saved: 9 }),
            "apply",
        ],
    ] as const)("%s → %s", (_, d, expected) => {
        expect(battlemapFlow(d, on, false).primary?.id).toBe(expected)
    })
    it("arte em geração: sem ação principal e etapa Arte em andamento", () => {
        const f = battlemapFlow(draft(content({ plan }), { accepted: content({ plan }), job: "j", running: "image" }), on, false)
        expect(f.primary).toBeUndefined()
        expect(f.steps.find((s) => s.id === "art")?.state).toBe("running")
        expect(f.status).toBe("processing")
        expect(f.notices.map((n) => n.text).join()).toContain("Gerando a arte")
    })
    it("a arte guardada em conferência tem rótulo próprio e não promete o prazo da etapa", () => {
        const text = battlemapFlow(draft(content({ plan }), { accepted: content({ plan }), job: "j", running: "image", verifying: true }), on, false).notices.map((n) => n.text).join()
        expect(text).toContain("Conferindo a arte guardada")
        expect(text).toContain("sem gerar outra arte")
    })
    it("avisa como a mesa aplica o abismo e a barreira fechada", () => {
        const free = { version: 2, environment: "underground", floors: [], solids: [], accesses: [], paths: [], lights: [], rooms: [], openings: [], features: [{ kind: "chasm" }], barriers: [{ blocks: true }] } as unknown as Content["plan"]
        const graph = { walls: [{ id: "w", a: "a", b: "b", revision: 0, void: true }], doors: [], vertices: [] } as unknown as Content["graph"]
        expect(battlemapFlow(draft(content({ plan: free, graph })), on, false).notices.map((n) => n.id)).toEqual(expect.arrayContaining(["chasm", "barrier"]))
    })
    it("avisa que os telhados não tapam a visão, só quando há algum", () => {
        const free = { version: 2, environment: "outdoor", floors: [], solids: [], accesses: [], paths: [], lights: [], rooms: [], openings: [], features: [], barriers: [] } as unknown as Content["plan"]
        const ids = (wall: object) => battlemapFlow(draft(content({ plan: free, graph: { walls: [{ id: "w", a: "a", b: "b", revision: 0, ...wall }], doors: [], vertices: [] } as unknown as Content["graph"] })), on, false).notices.map((n) => n.id)
        expect(ids({ seeThrough: true })).toContain("roof")
        expect(ids({})).not.toContain("roof")
    })
    it("pendências da análise bloqueiam a aprovação com motivo", () => {
        const f = battlemapFlow(draft(content({ plan, asset: "art", checked: true, issues: [issue] }), { accepted: content({ plan }) }), on, false)
        expect(f.primary).toMatchObject({ id: "approve", disabled: expect.stringContaining("pendência") })
    })
    it("arte pronta com conferência desativada continua aprovável e mostra o motivo na ação secundária", () => {
        const f = battlemapFlow(draft(content({ plan, asset: "art" }), { accepted: content({ plan }) }), visionOff, false)
        expect(f.primary).toEqual(expect.objectContaining({ id: "approve" }))
        expect(f.primary?.disabled).toBeUndefined()
        expect(f.secondary.find((a) => a.id === "review")?.disabled).toBe("Conferência por IA desativada. Você pode aprovar o mapa manualmente.")
    })
    it("diferencia a aprovação manual da aprovação com IA e o legado checked", () => {
        const manual = draft(content({ plan, asset: "art", approval: "manual" }), { accepted: content({ plan, asset: "art", approval: "manual" }) })
        expect(battlemapFlow(manual, on, false).approval).toBe("manual")
        const legacy = draft(content({ plan, asset: "art", checked: true }), { accepted: content({ plan, asset: "art", checked: true }) })
        expect(battlemapFlow(legacy, on, false)).toMatchObject({ approval: "ai", status: "approved" })
    })
})
describe("upload", () => {
    it("detecção opcional: aprovar é a ação principal e detectar é secundária", () => {
        const f = battlemapFlow(draft(content({ asset: "img" }), { upload: true }), on, false)
        expect(f.steps.map((s) => s.id)).toEqual(["detect", "review", "finish"])
        expect(f.primary?.id).toBe("approve")
        expect(f.secondary.map((a) => a.id)).toContain("detect")
    })
})
describe("separação das ações", () => {
    const states = [
        draft(content({ plan, asset: "art" }), { accepted: content({ plan }) }),
        draft(content({ plan, asset: "art", checked: true, issues: [issue] }), { accepted: content({ plan }) }),
        draft(content({ plan }), { accepted: content({ plan }) }),
        draft(content({ plan, asset: "art", approval: "manual" }), { accepted: content({ plan, asset: "art", approval: "manual" }), lastSaved: content({ plan, asset: "old", approval: "manual" }) }),
    ]
    it("conferir com IA nunca é a ação principal", () => {
        for (const d of states) for (const a of [on, visionOff]) expect(battlemapFlow(d, a, false).primary?.id).not.toMatch(/review|detect/)
    })
    it("descartar e restaurar ficam só nas destrutivas, nunca junto do avanço", () => {
        for (const d of states) {
            const f = battlemapFlow(d, on, false)
            expect([f.primary, ...f.secondary].map((a) => a?.id)).not.toContain("discard")
            expect([f.primary, ...f.secondary].map((a) => a?.id)).not.toContain("restore")
        }
        expect(battlemapFlow(states[0], on, false).destructive.map((a) => a.id)).toEqual(["discard"])
        expect(battlemapFlow(states[3], on, false).destructive.map((a) => a.id)).toEqual(["restore"])
    })
    it("com ajustes locais, nenhuma ação do fluxo fica disponível", () => {
        const f = battlemapFlow(states[0], on, true)
        expect(f.primary).toBeUndefined()
        expect(f.notices.some((n) => n.id === "dirty")).toBe(true)
    })
})
describe("revisões após salvar e legado (rodada 1)", () => {
    const saved = draft(content({ plan, asset: "art", approval: "manual" }), { accepted: content({ plan, asset: "art", approval: "manual" }), saved: 9 })
    it("mapa salvo mantém repetir planta, repetir arte e conferir com IA como secundárias", () => {
        const f = battlemapFlow(saved, on, false)
        expect(f.primary?.id).toBe("apply")
        expect(f.secondary.map((a) => a.label)).toEqual(["Repetir planta", "Repetir arte", "Conferir com IA"])
    })
    it("com arte pronta, repetir planta continua disponível", () => {
        const f = battlemapFlow(draft(content({ plan, asset: "art" }), { accepted: content({ plan }) }), on, false)
        expect(f.secondary.map((a) => a.label)).toContain("Repetir planta")
    })
    it("upload legado com só a pendência manual aparece como aprovação manual; análise real como IA", () => {
        const manual = { ...issue, key: "manual" }
        const legacy = content({ asset: "img", checked: true, issues: [manual], resolved: ["manual"] })
        expect(battlemapFlow(draft(legacy, { upload: true, accepted: legacy }), on, false).approval).toBe("manual")
        const real = content({ asset: "img", checked: true, issues: [issue], resolved: ["x"] })
        expect(battlemapFlow(draft(real, { upload: true, accepted: real }), on, false).approval).toBe("ai")
    })
})
describe("pedido ajustado depois da planta (DND-154)", () => {
    const outdoor = { ...settings, environment: "outdoor" as const }
    const planned = { description: settings.description, style: settings.style }
    const approvedMap = content({ plan, asset: "art", approval: "manual" })
    it("ambiente novo pede outra planta antes da arte, mesmo com a planta aprovada", () => {
        const f = battlemapFlow(draft(content({ plan }), { settings: outdoor, accepted: content({ plan }) }), on, false)
        expect(f.primary).toMatchObject({ id: "plan", label: "Repetir planta" })
        expect(f.secondary.map((a) => a.id)).not.toContain("plan")
        expect(f.notices.find((n) => n.id === "environment")?.text).toContain("Exterior")
    })
    it("mapa aprovado continua podendo ser salvo; só a repetição da arte espera a planta nova", () => {
        const f = battlemapFlow(draft(approvedMap, { settings: outdoor, accepted: approvedMap }), on, false)
        expect(f.primary?.id).toBe("save")
        expect(f.secondary.find((a) => a.id === "image")?.disabled).toContain("Repita a planta")
    })
    it("mudar só o texto avisa, mas não trava a arte", () => {
        const f = battlemapFlow(draft(content({ plan }), { settings: { ...settings, description: "Outra" }, planned, accepted: content({ plan }) } as Partial<Draft>), on, false)
        expect(f.primary?.id).toBe("image")
        expect(f.notices.map((n) => n.id)).toContain("reworded")
    })
    it("rascunho antigo, sem ambiente nem registro do pedido, segue sem aviso", () => {
        const f = battlemapFlow(draft(content({ plan }), { accepted: content({ plan }) }), on, false)
        expect(f.notices).toEqual([])
    })
})
