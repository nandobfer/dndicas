import { describe, expect, it, vi } from "vitest"
import { makeJsonRequest, makeRequest } from "../helpers/http"
import { importFresh } from "../helpers/module"
import { defaults, sessionTranscriptionSettings } from "@/features/ai/session-transcription"
import { transcriptionModesOf, transcriptionModelOptions } from "@/lib/ai/transcription-providers"

const valid = {
    ...defaults,
    transcription: { ...defaults.transcription, enabled: true, provider: "openai" as const, model: "gpt-4o-transcribe", fallbacks: [{ provider: "gemini" as const, model: "gemini-3-flash", modo: "arquivo" as const }] },
}

describe("configuração da Transcrição de sessões", () => {
    it("aceita modelo dedicado com reserva multimodal e valida modo, modelo e limites", () => {
        expect(sessionTranscriptionSettings.safeParse(valid).success).toBe(true)
        expect(sessionTranscriptionSettings.safeParse(defaults).success).toBe(true)
        const issues = (input: unknown) => (sessionTranscriptionSettings.safeParse(input).error?.issues ?? []).map((i) => i.message)
        expect(issues({ ...valid, transcription: { ...valid.transcription, model: "gpt-4o" } })).toContain("Escolha um modelo de transcrição do provedor")
        expect(issues({ ...valid, transcription: { ...valid.transcription, modo: "arquivo", model: "gpt-4o" } })).toContain("O provedor não transcreve neste modo")
        expect(issues({ ...valid, transcription: { ...valid.transcription, fallbacks: [{ provider: null, model: null, modo: "dedicado" }] } })).toContain("Selecione o provedor")
        expect(issues({ ...valid, transcription: { ...valid.transcription, concurrency: 9 } })).toContain("Máximo 4")
        expect(issues({ ...valid, transcription: { ...valid.transcription, timeoutSeconds: 5 } })).toContain("Mínimo 10")
        expect(issues({ ...valid, transcription: { ...valid.transcription, provider: "anthropic" } }).length).toBeGreaterThan(0)
    })

    it("as capacidades locais separam modelos dedicados dos multimodais", () => {
        expect(transcriptionModesOf("openai")).toEqual(["dedicado"])
        expect(transcriptionModesOf("gemini")).toEqual(["dedicado", "arquivo"])
        const options = transcriptionModelOptions("gemini", [{ id: "gemini-3-flash", name: "Gemini 3 Flash" }] as never)
        expect(options.map((o) => o.modo)).toContain("arquivo")
        expect(options.some((o) => o.modo === "dedicado")).toBe(true)
    })
})

describe("rota da Transcrição de sessões", () => {
    function mock(result: "admin" | "user") {
        const permissions: string[] = []
        vi.doMock("@/features/auth/server/actor", () => ({
            requireAdminActor: vi.fn(async (permission: string) => {
                permissions.push(permission)
                const { DomainError } = await import("@/lib/api/route")
                if (result === "user") throw new DomainError(403, "Acesso restrito a administradores.", "FORBIDDEN")
                return { id: "admin-1", name: "Ana", role: "admin" }
            }),
        }))
        const service = { sessionTranscriptionDto: vi.fn(async () => ({ settings: defaults })), saveSessionTranscription: vi.fn(async () => ({ settings: valid })) }
        vi.doMock("@/features/ai/server/session-transcription", () => service)
        return { permissions, service }
    }
    const load = () => importFresh<typeof import("@/app/api/ai/features/session-transcription/route")>("@/app/api/ai/features/session-transcription/route")
    const ctx = { params: Promise.resolve({}) } as never
    const put = (body: unknown) => makeJsonRequest("http://localhost/api/ai/features/session-transcription", { method: "PUT", body: JSON.stringify(body) })

    it("leitura exige integrations.ai.view e gravação integrations.ai.edit com corpo validado", async () => {
        const { permissions, service } = mock("admin")
        const route = await load()
        expect((await route.GET(makeRequest("http://localhost/api/ai/features/session-transcription"), ctx)).status).toBe(200)
        expect((await route.PUT(put(valid), ctx)).status).toBe(200)
        expect(permissions).toEqual(["integrations.ai.view", "integrations.ai.edit"])
        expect(service.saveSessionTranscription).toHaveBeenCalledWith(valid, "admin-1")
        const bad = await route.PUT(put({ ...valid, transcription: { ...valid.transcription, attempts: 0 } }), ctx)
        expect(bad.status).toBe(400)
    })

    it("quem não administra recebe 403", async () => {
        const { service } = mock("user")
        const route = await load()
        expect((await route.GET(makeRequest("http://localhost/api/ai/features/session-transcription"), ctx)).status).toBe(403)
        expect(service.sessionTranscriptionDto).not.toHaveBeenCalled()
    })
})
