import { vi } from "vitest"

/** Estado e serviços externos simulados da central de preparação (DND-124). Cada teste liga com `vi.mock(..., () => import("./mocks").then(...))`. */
export const U = { gm: "a00000000000000000000001", A: "a00000000000000000000002", B: "a00000000000000000000003", admin: "a00000000000000000000009" }
export const state = { user: U.gm, realUserId: undefined as string | undefined, permissions: ["campaigns.play"] }
export const publish = vi.fn()
export const audit = vi.fn().mockResolvedValue(undefined)
export const db = { dbConnect: vi.fn(), recordAudit: audit }
export const coreDb = { default: vi.fn() }
export const pusher = { publishToChannels: publish }
export const storage = { getFileObject: vi.fn(async () => ({ contentType: "image/png", body: new Response(new Uint8Array([1])).body })), uploadFile: vi.fn(), deleteFile: vi.fn(), copyFile: vi.fn(), headFile: vi.fn(async (_key: string): Promise<unknown> => ({})), storageErrorInfo: (error: unknown) => ({ kind: (error as Error)?.name === "NoSuchKey" ? "not_found" : "unknown" }) }
export const actor = {
    requirePermissionActor: async (key: string) => {
        if (key !== "campaigns.play") throw new Error(`Permissão inesperada: ${key}`)
        return { id: state.user, name: state.user, role: "user", permissions: state.permissions, realUserId: state.realUserId }
    },
}
