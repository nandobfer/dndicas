import { vi } from "vitest"
import type { GenerateDndImageInput } from "@/features/ai/server/image-generator"

/** Quem escreve as fichas e quem gera as imagens, simulados. */
export const SHEET = { description: "Uma mulher de capa cinza.", type: "humanoid", size: "M", alignment: "N", armorClass: "15 (cota de malha)", hitPointsFormula: "27 (5d8 + 5)", speed: "9 m", challengeRating: "1/2", attributes: { strength: 10, dexterity: 14, constitution: 12, intelligence: 10, wisdom: 13, charisma: 11 }, traits: [{ label: "Pés leves", description: "Anda sem ruído." }], actions: [{ label: "Arco", description: "Ataque à distância.", attackRoll: 4, hitRoll: "1d8 + 2" }] }
export const writer = {
    answer: (() => ({ sheet: SHEET, origins: [] })) as (prompt: string) => unknown,
    generate: vi.fn(async ({ prompt }: { instructions: string; prompt: string; consumption: { origin: string } }) => ({ text: JSON.stringify(writer.answer(prompt)) })),
}
export const stream = { generateAiText: writer.generate }

export const image = {
    available: true,
    limit: 10,
    /** `before`: cai sem chegar a enviar; `after`: cai depois do envio. */
    fail: null as "before" | "after" | null,
    png: Buffer.alloc(0),
    generate: vi.fn(async (input: GenerateDndImageInput) => {
        const job = input.privateGeneration!
        if (image.fail === "before") throw new Error("rede")
        await job.dispatch()
        if (image.fail === "after") throw new Error("rede")
        await job.save({ buffer: image.png, mimeType: "image/png", durationMs: 1, referencesUsed: 0, responseId: "x" })
    }),
}
export const generator = { generateAndStoreDndImage: image.generate }
export const settings = {
    loadImageGeneratorSettings: async () => ({ settings: { provider: "openai", model: "imagem", instructions: "", defaultAspectRatio: "1:1" } }),
    availabilityOfImageGenerator: async () => ({ available: image.available }),
    getImageGeneratorSettings: async () => ({ availability: { available: image.available }, settings: { provider: "openai", model: "imagem", campaignLimit: image.limit } }),
}
export const access = { resolveAccess: async (userId: string) => ({ userId, allowed: true }), requirePermissions: vi.fn(), requireAccess: vi.fn() }
export const resetCast = () => {
    writer.answer = () => ({ sheet: SHEET, origins: [] })
    Object.assign(image, { available: true, limit: 10, fail: null })
}
