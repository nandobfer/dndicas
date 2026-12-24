import { vi } from "vitest"
import type { GenerateDndImageInput } from "@/features/ai/server/image-generator"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { DomainError } from "@/lib/api/route"
import { storage } from "../world/mocks"

const spend = (dedupKey: string, { origin, subject }: { origin: string; subject: string }, costUsd: number | null) =>
    AiConsumption.collection.insertOne({ dedupKey, provider: "openai", origin, subject, model: "modelo", inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd, createdAt: new Date() } as never)

/** Quem escreve as fichas e quem gera as imagens, simulados. */
export const SHEET = { description: "Uma mulher de capa cinza.", type: "humanoid", size: "M", alignment: "N", armorClass: "15 (cota de malha)", hitPointsFormula: "27 (5d8 + 5)", speed: "9 m", challengeRating: "1/2", attributes: { strength: 10, dexterity: 14, constitution: 12, intelligence: 10, wisdom: 13, charisma: 11 }, traits: [{ label: "Pés leves", description: "Anda sem ruído." }], actions: [{ label: "Arco", description: "Ataque à distância.", attackRoll: 4, hitRoll: "1d8 + 2" }] }
export const writer = {
    answer: (() => ({ sheet: SHEET, origins: [] })) as (prompt: string) => unknown,
    /** Custo que o provedor informa; `lost`: o pedido sai e a resposta não volta. */
    usd: 0.02 as number | null,
    lost: false,
    generate: vi.fn(async (request: { instructions: string; prompt: string; consumption: { origin: string; subject: string }; consumptionKey: string; dispatch?: () => Promise<void> }) => {
        await request.dispatch?.()
        if (writer.lost) throw new Error("rede")
        await spend(request.consumptionKey, request.consumption, writer.usd)
        return { text: JSON.stringify(writer.answer(request.prompt)) }
    }),
}
export const stream = { generateAiText: writer.generate }

export const image = {
    available: true,
    /** `before`: cai sem chegar a enviar; `after`: cai depois do envio; `oversize`: a imagem passa de 5 MB; `storage`: a imagem chega e não é guardada; `limit`: o provedor recusa por limite. */
    fail: null as "before" | "after" | "oversize" | "storage" | "limit" | null,
    png: Buffer.alloc(0),
    generate: vi.fn(async (input: GenerateDndImageInput) => {
        const job = input.privateGeneration!
        if (image.fail === "before") throw new Error("rede")
        await job.dispatch()
        if (image.fail === "limit") throw Object.assign(new Error("conta-privada"), { status: 429 })
        if (image.fail === "after") throw new Error("rede")
        if (image.fail === "oversize") throw new DomainError(422, "A imagem gerada excedeu o limite de 5MB.", "AI_IMAGE_TOO_LARGE")
        if (image.fail === "storage") storage.uploadFile.mockRejectedValueOnce(new Error("rede"))
        await spend(job.dedupKey, { origin: "campaign-image", subject: String(input.consumptionSubject) }, 0.05)
        await job.save({ buffer: image.png, mimeType: "image/png", durationMs: 1, referencesUsed: 0, responseId: "x" })
    }),
}
export const generator = { generateAndStoreDndImage: image.generate }
export const settings = {
    loadImageGeneratorSettings: async () => ({ settings: { provider: "openai", model: "imagem", instructions: "", defaultAspectRatio: "1:1" } }),
    availabilityOfImageGenerator: async () => ({ available: image.available }),
    getImageGeneratorSettings: async () => ({ availability: { available: image.available }, settings: { provider: "openai", model: "imagem", campaignLimit: 0, campaignUserLimit: 0 } }),
}
export const access = { resolveAccess: async (userId: string) => ({ userId, allowed: true }), requirePermissions: vi.fn(), requireAccess: vi.fn() }
export const resetCast = () => {
    writer.answer = () => ({ sheet: SHEET, origins: [] })
    Object.assign(writer, { usd: 0.02, lost: false })
    Object.assign(image, { available: true, fail: null })
}
