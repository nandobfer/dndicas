import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { health } from "@/features/livekit/server/config"
import { deployment } from "@/lib/integrations/deployment"
import { encryptSecret, decryptSecret } from "@/lib/crypto/secretBox"

const mock = vi.hoisted(() => ({ getIntegration: vi.fn(), listRooms: vi.fn() }))
vi.mock("@/lib/integrations/config", () => mock)
vi.mock("livekit-server-sdk", () => ({
    RoomServiceClient: class {
        listRooms = mock.listRooms
    },
}))
const values = {
    namespace: "dndicaspreview",
    apiKey: "dndicaspreview",
    apiSecret: "SEGREDO_PRIVADO",
    internalUrl: "http://livekit:7880",
    publicUrl: "wss://livekit.nandoburgos.dev",
}
beforeEach(() => {
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", "1")
    vi.resetAllMocks()
    mock.getIntegration.mockResolvedValue({ values })
})
afterEach(() => vi.unstubAllEnvs())
it("sinaliza o bloqueio do proxy mesmo com a API interna disponível", async () => {
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", "0")
    await expect(health()).rejects.toThrow("logs do proxy")
    expect(mock.listRooms).toHaveBeenCalledOnce()
})

it("consulta apenas a sala reservada e protege credenciais no cofre", async () => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 42).toString("base64"))
    const encrypted = encryptSecret(values.apiSecret)
    expect(JSON.stringify(encrypted)).not.toContain(values.apiSecret)
    expect(decryptSecret(encrypted)).toBe(values.apiSecret)
    mock.listRooms.mockResolvedValue([{ name: "PRIVADO" }])
    await expect(health()).resolves.toMatch(/^API interna autenticada/)
    expect(mock.listRooms).toHaveBeenCalledWith([`dndicaspreview:${deployment("livekit").instance}:health`])
})
it.each([
    [401, "Credenciais recusadas"],
    [503, "Serviço interno"],
] as const)("sanitiza resposta %i", async (status, expected) => {
    mock.listRooms.mockRejectedValue(Object.assign(Error(values.apiSecret), { status }))
    await expect(health()).rejects.toThrow(expected)
    await expect(health()).rejects.not.toThrow(values.apiSecret)
})
it("recusa chave de produção e configuração incompleta antes de usar a rede", async () => {
    for (const change of [{ apiKey: "dndicas" }, { apiSecret: "" }]) {
        mock.getIntegration.mockResolvedValue({ values: { ...values, ...change } })
        await expect(health()).rejects.toThrow("Confira o ambiente")
    }
    expect(mock.listRooms).not.toHaveBeenCalled()
})
