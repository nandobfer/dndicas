import { describe, expect, it } from "vitest"
import { emptyPart } from "@/features/campaigns/chapters/types"
import { canPrepare, chapterOf, differing, durationText, fieldsOf, grownIn, parseDuration, partEdit, runNotice } from "@/features/campaigns/chapters/view"
import { planTree } from "@/features/campaigns/plan/tree"
import { add, move, node, P, plan } from "../plan/build"

describe("duração escrita pelo mestre", () => {
    it.each([
        ["3h40", 220],
        ["3:40", 220],
        ["3,5", 210],
        ["4", 240],
        ["4h", 240],
        ["90 min", 90],
        ["2 h 30 min", 150],
    ])("lê “%s”", (text, minutes) => expect(parseDuration(text)).toBe(minutes))

    it.each(["", "abc", "3h75", "99", "0", "-2"])("recusa “%s”", (text) => expect(parseDuration(text)).toBeNull())

    it("escreve como se fala", () => expect([220, 240, 45, 245].map(durationText)).toEqual(["3h40", "4h", "45 min", "4h05"]))
})

describe("o que a tela mostra de uma parte", () => {
    it("sem a duração do grupo, nenhum tempo aparece", () => {
        const situation = { kind: "block" as const, section: "situation" as const }
        expect(fieldsOf(situation, true)).toContain("minutes")
        expect(fieldsOf(situation, false)).not.toContain("minutes")
        expect(fieldsOf({ kind: "milestone", section: null }, false)).not.toContain("minutes")
    })

    it("só envia o que o mestre mexeu, inclusive o campo apagado", () => {
        const content = { ...emptyPart("Cripta"), minutes: 40, entry: "a".repeat(24) }
        expect(partEdit({ minutes: 60 }, content)).toEqual({ minutes: 60 })
        expect(partEdit({ entry: null }, content)).toEqual({ entry: null })
    })

    it("compara duas versões sem a ordem nem o ponto de parada", () => {
        const before = emptyPart("Cripta")
        expect(differing(before, { ...before, title: "Cova", order: 9, stop: 3 })).toEqual(["title"])
    })
})

describe("estado de uma preparação", () => {
    const run = (state: "running" | "ready" | "failed" | "canceled", finishedAt: string | null = null, appliedAt: string | null = null) => runNotice({ state, finishedAt, appliedAt })
    it("avisa só enquanto há o que fazer", () => {
        expect(run("running")).toBe("running")
        expect([run("failed"), run("canceled")]).toEqual(["stopped", "stopped"])
        expect(run("ready", "2026-12-20")).toBe("ready")
        expect(run("ready", "2026-12-20", "2026-12-21")).toBeNull()
        // Preparado de novo depois de aplicar.
        expect(run("ready", "2026-12-22", "2026-12-21")).toBe("ready")
    })
})

describe("capítulo na linha do tempo", () => {
    const before = plan(add("cap", "chapter"), add("s1", "session", "cap"), add("cena", "scene", "s1"), add("fim", "chapter", null, { entryId: "a".repeat(24) }))

    it("só o que ainda não aconteceu pode ser preparado", () => {
        const lived = new Set(["a".repeat(24)])
        expect(canPrepare(node(before, "fim"), new Set())).toBe(true)
        expect(canPrepare(node(before, "cap"), lived)).toBe(true)
        expect(canPrepare(node(before, "fim"), lived)).toBe(false)
        expect(canPrepare(node(before, "s1"), lived)).toBe(false)
        expect(canPrepare(undefined, lived)).toBe(false)
    })

    it("acha o capítulo de um item, e o que cresceu dentro dele", () => {
        const after = plan(add("cap", "chapter"), add("s1", "session", "cap"), add("s2", "session", "cap"), add("cena", "scene", "s1"), move("cena", "s2"), add("fora", "chapter"))
        const tree = planTree(after)
        expect(chapterOf(tree, P("cena"))?.id).toBe(P("cap"))
        expect(grownIn(tree, P("cap"), new Map(before.nodes.map((row) => [row.id, row.parentId])))).toEqual(new Set([P("s2"), P("cena")]))
    })
})
