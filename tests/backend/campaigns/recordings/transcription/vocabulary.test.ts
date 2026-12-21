import { describe, expect, it, vi } from "vitest"

vi.mock("@/features/campaigns/models/preparation", () => ({ Characters: {}, Npcs: {} }))
vi.mock("@/features/campaigns/models/recordings", () => ({ lines: () => ({}), people: () => ({}) }))

import { DND_VOCABULARY, vocabularyOf, type Cast } from "@/features/campaigns/server/recordings/transcription/attribution"

const cast = (over: Partial<Cast> = {}): Cast => ({
    characters: [
        { kind: "character", id: "c1", label: "Thorin", member: "u1" },
        { kind: "character", id: "c2", label: "Personagem", member: "u2" },
    ],
    npcs: [
        { kind: "npc", id: "n1", label: "Goblin #2" },
        { kind: "npc", id: "n2", label: "NPC" },
        { kind: "npc", id: "n3", label: "Strahd von Zarovich" },
    ],
    roles: new Map(),
    ...over,
})

describe("vocabulário da transcrição", () => {
    it("usa só os nomes da campanha, antes dos termos de D&D, sem o número da instância", () => {
        expect(vocabularyOf(cast())).toEqual(["Thorin", "Goblin", "Strahd von Zarovich", ...DND_VOCABULARY])
    })

    it("campanha sem personagens nem NPCs fica só com os termos de D&D", () => {
        expect(vocabularyOf(cast({ characters: [], npcs: [] }))).toEqual(DND_VOCABULARY)
    })
})
