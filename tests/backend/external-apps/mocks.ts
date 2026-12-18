import { vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"

/**
 * Dublês compartilhados dos testes dos apps externos (DND-82). Cada arquivo liga com
 * `vi.mock("<módulo>", async () => (await import("./mocks")).<módulo>)`.
 */

export const recordAudit = vi.fn(async (_input: unknown) => undefined)
export const pusherTrigger = vi.fn(async (_channel: string, _event: string, _payload: unknown) => undefined)
export const pusherClientConfig = vi.fn(async (_page?: unknown) => ({ key: "pk_publica", cluster: "sa1" }))
export const logCalls: unknown[][] = []
const record = (...args: unknown[]) => {
    logCalls.push(args)
}
const childLogger = { info: vi.fn(record), warn: vi.fn(record), error: vi.fn(record), debug: vi.fn(record) }
export const logApiError = vi.fn((context: unknown) => record(context))

export const session = { userId: null as string | null, realUserId: null as string | null, simulation: null as unknown }
export const permissions = new Set<string>()
export const actorId = "665f1c2a9b1e8a00000000ad"

export const dbModule = {
    dbConnect: vi.fn(async () => undefined),
    recordAudit,
    AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", LOGIN: "LOGIN", REVELAR_SEGREDO: "REVELAR_SEGREDO" },
}

export const pusherModule = {
    PusherService: { getInstance: () => ({ trigger: pusherTrigger, getClientConfig: pusherClientConfig }) },
}

export const loggerModule = {
    logger: childLogger,
    loggerFor: () => childLogger,
    logApiError,
}

export const authModule = {
    auth: vi.fn(async () => ({ userId: session.userId })),
}

/** `@/features/perfix/server/auth`: a identidade efetiva e, em "Visualizar como", o administrador real. */
export const perfixAuthModule = {
    auth: vi.fn(async () => ({ userId: session.userId })),
    optionalAccess: vi.fn(async () =>
        session.userId ? { userId: session.userId, realUserId: session.realUserId ?? session.userId, dto: { simulation: session.simulation } } : null,
    ),
}

export const actorModule = {
    requirePermissionActor: vi.fn(async (permission: string) => {
        // Import tardio: `@/lib/api/route` importa o logger, que é dublê deste módulo (evita o ciclo na carga).
        const { DomainError } = await import("@/lib/api/route")
        if (!session.userId) throw new DomainError(401, "Faça login para continuar.", "UNAUTHENTICATED")
        if (!permissions.has(permission)) throw new DomainError(403, "Sem permissão.", "FORBIDDEN")
        return { id: actorId, name: "Dono", role: "admin" as const, permissions: [...permissions] }
    }),
}

export const ENCRYPTION_KEY = Buffer.alloc(32, 4).toString("base64")

export function resetMocks() {
    recordAudit.mockClear()
    pusherTrigger.mockClear()
    pusherClientConfig.mockClear()
    logApiError.mockClear()
    logCalls.length = 0
    session.userId = null
    session.realUserId = null
    session.simulation = null
    permissions.clear()
    vi.stubEnv("AUTH_SECRET", "segredo-de-teste")
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", ENCRYPTION_KEY)
}

/** Tudo que passou por log e auditoria, serializado, para procurar segredos. */
export function everythingLogged(): string {
    return JSON.stringify([logCalls, recordAudit.mock.calls, logApiError.mock.calls], (_key, value: unknown) => (value instanceof Error ? { message: value.message, stack: value.stack } : value))
}

let mongo: MongoMemoryServer | null = null

export async function startMongo(dbName: string) {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName })
    const { ExternalAppModel } = await import("@/features/external-apps/models/external-app")
    const { ExternalAppHandoffUseModel } = await import("@/features/external-apps/models/handoff-use")
    await Promise.all([ExternalAppModel.init(), ExternalAppHandoffUseModel.init()])
}

export async function stopMongo() {
    await mongoose.disconnect()
    await mongo?.stop()
}

export async function clearCollections() {
    const { ExternalAppModel } = await import("@/features/external-apps/models/external-app")
    const { ExternalAppHandoffUseModel } = await import("@/features/external-apps/models/handoff-use")
    await Promise.all([
        ExternalAppModel.deleteMany({}),
        ExternalAppHandoffUseModel.deleteMany({}),
        mongoose.connection.collection("users").deleteMany({}),
        mongoose.connection.collection("auditlogs").deleteMany({}),
    ])
}

/** Registros gravados na trilha de auditoria (`auditlogs`), como o banco guardou. */
export async function auditRows(filter: Record<string, unknown> = {}) {
    return mongoose.connection.collection("auditlogs").find(filter).toArray()
}

export async function seedUser(overrides: Record<string, unknown> = {}) {
    const _id = new mongoose.Types.ObjectId()
    await mongoose.connection
        .collection("users")
        .insertOne({ _id, username: "ana", name: "Ana Aventureira", email: "ana@example.com", avatarUrl: "https://cdn.example.com/ana.png", status: "active", deleted: false, roles: [], createdAt: new Date(), updatedAt: new Date(), ...overrides })
    return String(_id)
}
