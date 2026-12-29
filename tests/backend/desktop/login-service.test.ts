import { createHash, randomBytes } from "node:crypto"
import mongoose from "mongoose"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)
vi.mock("@/lib/integrations/config", async () => (await import("./mocks")).configModule)

import * as mocks from "./mocks"
import { approveLogin, cancelLogin, denyLogin, exchangeLogin, loginStatus, pendingLogin, startLogin } from "@/features/desktop/server/login-service"

const newProof = () => randomBytes(32).toString("base64url")
const start = async (proof = newProof()) => ({ proof, ...(await startLogin(createHash("sha256").update(proof).digest("base64url"))) })
const attempts = () => mongoose.connection.collection<{ _id: string }>("desktop_login_attempts")
const expire = (reference: string) => attempts().updateOne({ _id: reference }, { $set: { expiresAt: new Date(Date.now() - 1) } })

beforeAll(() => mocks.startMongo("desktop_login_service"), 180_000)
afterAll(() => mocks.stopMongo())
beforeEach(() => mocks.reset())

describe("autorização de login do desktop (DND-193)", () => {
    it("abre, autoriza no navegador e troca uma única vez", async () => {
        const userId = await mocks.seedUser()
        const login = await start()
        expect(login.code).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/)
        expect(await pendingLogin(login.reference)).toEqual({ reference: login.reference, code: login.code })
        expect(await loginStatus(login.reference, login.proof)).toBe("pending")
        expect(await exchangeLogin(login.reference, login.proof)).toBeNull()

        await approveLogin(login.reference, userId)
        expect(await loginStatus(login.reference, login.proof)).toBe("approved")
        expect(await exchangeLogin(login.reference, login.proof)).toMatchObject({ id: userId, email: "ana@example.com", status: "active" })
        expect(await exchangeLogin(login.reference, login.proof)).toBeNull()
        expect(await loginStatus(login.reference, login.proof)).toBe("consumed")
    })

    it("trocas simultâneas criam só uma sessão", async () => {
        const userId = await mocks.seedUser()
        const login = await start()
        await approveLogin(login.reference, userId)
        const results = await Promise.all(Array.from({ length: 12 }, () => exchangeLogin(login.reference, login.proof)))
        expect(results.filter(Boolean)).toHaveLength(1)
    })

    it("a referência pública não serve sem a prova da própria tentativa", async () => {
        const userId = await mocks.seedUser()
        const [mine, other] = [await start(), await start()]
        await approveLogin(mine.reference, userId)
        expect(await exchangeLogin(mine.reference, other.proof)).toBeNull()
        expect(await loginStatus(mine.reference, other.proof)).toBe("expired")
        await cancelLogin(mine.reference, other.proof)
        expect(await loginStatus(mine.reference, mine.proof)).toBe("approved")
    })

    it("vencida, cancelada ou recusada não autoriza nem troca, mesmo antes da limpeza do TTL", async () => {
        const userId = await mocks.seedUser()
        const late = await start()
        await approveLogin(late.reference, userId)
        await expire(late.reference)
        expect(await loginStatus(late.reference, late.proof)).toBe("expired")
        expect(await exchangeLogin(late.reference, late.proof)).toBeNull()

        const cancelled = await start()
        await approveLogin(cancelled.reference, userId)
        await cancelLogin(cancelled.reference, cancelled.proof)
        expect(await exchangeLogin(cancelled.reference, cancelled.proof)).toBeNull()
        await expect(approveLogin(cancelled.reference, userId)).rejects.toMatchObject({ status: 409 })

        const denied = await start()
        await denyLogin(denied.reference, userId)
        expect(await loginStatus(denied.reference, denied.proof)).toBe("denied")
        await expect(approveLogin(denied.reference, userId)).rejects.toMatchObject({ status: 409 })
        expect((await attempts().indexes()).find((index) => index.expireAfterSeconds === 0)?.key).toEqual({ expiresAt: 1 })
    })

    it.each([
        ["conta desativada", { status: "inactive" }],
        ["conta excluída", { deleted: true }],
        ["sessões revogadas", { sessionVersion: 1 }],
    ])("%s entre a autorização e a troca: recusa e gasta a autorização", async (_name, change) => {
        const userId = await mocks.seedUser()
        const login = await start()
        await approveLogin(login.reference, userId)
        await mocks.updateUser(userId, change)
        expect(await exchangeLogin(login.reference, login.proof)).toBeNull()
        await mocks.updateUser(userId, { status: "active", deleted: false, sessionVersion: 0 })
        expect(await exchangeLogin(login.reference, login.proof)).toBeNull()
    })

    it("com o Google desligado, não abre nem conclui", async () => {
        const userId = await mocks.seedUser()
        const login = await start()
        await approveLogin(login.reference, userId)
        mocks.google.enabled = false
        await expect(start()).rejects.toMatchObject({ status: 503 })
        expect(await exchangeLogin(login.reference, login.proof)).toBeNull()
    })

    it("audita autorização e entrada sem guardar a prova em lugar nenhum", async () => {
        const userId = await mocks.seedUser()
        const login = await start()
        await approveLogin(login.reference, userId)
        await exchangeLogin(login.reference, login.proof)
        expect(await mongoose.connection.collection("auditlogs").findOne({ action: "APROVAR" })).toMatchObject({ collectionName: "LoginDesktop", userId })
        expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ acao: "LOGIN", userId }))
        expect(await mocks.everythingStored()).not.toContain(login.proof)
    })
})
