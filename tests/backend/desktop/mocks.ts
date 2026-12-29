import { vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"

export const recordAudit = vi.fn(async (_input: unknown) => undefined)
const logged: unknown[][] = []
const record = (...args: unknown[]) => void logged.push(args)
const child = { info: record, warn: record, error: record, debug: record }
export const loggerModule = { logger: child, loggerFor: () => child, logApiError: record }
export const dbModule = { dbConnect: vi.fn(async () => undefined), recordAudit }

/** Integração Autenticação: o Google liga e desliga por teste. */
export const google = { enabled: true }
export const configModule = {
    getIntegrationConfig: vi.fn(async () => ({ emailPasswordEnabled: true, googleEnabled: google.enabled, clientId: "id-google", clientSecret: "segredo-google", sessionMaxAgeDays: 30, sessionUpdateAgeDays: 1 })),
}

/** `next/headers` da requisição em andamento. */
export const incoming = { headers: new Headers(), cookies: new Map<string, string>() }
export const headersModule = {
    headers: async () => incoming.headers,
    cookies: async () => ({ getAll: () => [...incoming.cookies].map(([name, value]) => ({ name, value })), get: (name: string) => (incoming.cookies.has(name) ? { name, value: incoming.cookies.get(name)! } : undefined) }),
}

let mongo: MongoMemoryServer
export async function startMongo(dbName: string) {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName })
    await (await import("@/features/desktop/models/login-attempt")).DesktopLoginAttemptModel.init()
}
export async function stopMongo() {
    await mongoose.disconnect()
    await mongo?.stop()
}

export async function reset() {
    vi.stubEnv("AUTH_SECRET", "segredo-de-teste")
    vi.stubEnv("NEXTAUTH_URL", undefined)
    recordAudit.mockClear()
    logged.length = 0
    google.enabled = true
    incoming.headers = new Headers()
    incoming.cookies.clear()
    ;(globalThis as { __desktopLoginHits?: Map<string, unknown> }).__desktopLoginHits?.clear()
    for (const name of ["desktop_login_attempts", "users", "auditlogs"]) await mongoose.connection.collection(name).deleteMany({})
}

export async function seedUser(overrides: Record<string, unknown> = {}) {
    const _id = new mongoose.Types.ObjectId()
    await mongoose.connection.collection("users").insertOne({ _id, username: "ana", name: "Ana", email: "ana@example.com", status: "active", deleted: false, roles: [], sessionVersion: 0, ...overrides })
    return String(_id)
}
export const updateUser = (id: string, change: Record<string, unknown>) => mongoose.connection.collection("users").updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: change })

/** Tudo o que ficou em log, auditoria e banco, para procurar segredos. */
export async function everythingStored() {
    const rows = await Promise.all(["desktop_login_attempts", "auditlogs"].map((name) => mongoose.connection.collection(name).find().toArray()))
    return JSON.stringify([logged, recordAudit.mock.calls, rows])
}
