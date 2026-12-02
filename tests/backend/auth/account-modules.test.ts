import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { compare } from "bcryptjs"
import type { MongoMemoryServer } from "mongodb-memory-server"
import { clearDb, startDb, stopDb } from "../engramind/helpers"

vi.mock("@/lib/db", async (importOriginal) => ({ ...(await importOriginal<object>()), dbConnect: vi.fn().mockResolvedValue(undefined) }))
import { User } from "@/features/users/models/user"
import { appPublicOrigin, passwordResetModuleOptions, userAccounts } from "@/features/auth/server/password-reset-module"
import { inviteModuleOptions, signupEmailModuleOptions } from "@/features/auth/server/account-emails-module"
import { LegalVersion, legalStore } from "@/features/legal/server/legal-store"

/**
 * Injeções do dndicas nos módulos Autenticação e Termos da biblioteca `@nandobfer/integracoes` (DND-79): a conta é o
 * usuário do dndicas (bcrypt em `passwordHash`), definir a senha conclui o primeiro acesso e encerra as outras sessões
 * (`sessionVersion`), e o aceite dos termos fica no usuário.
 */

let mongo: MongoMemoryServer | undefined
beforeAll(async () => {
    mongo = await startDb("auth_account_modules_test")
}, 60_000)
afterAll(async () => stopDb(mongo), 30_000)
beforeEach(async () => {
    await clearDb()
    vi.unstubAllEnvs()
})

const newUser = (overrides: Record<string, unknown> = {}) =>
    User.create({ username: "hero", email: "hero@example.com", name: "Herói", passwordSetupRequired: true, roles: [], status: "active", deleted: false, ...overrides })

describe("contas da recuperação de senha e do convite", () => {
    it("encontra pelo e-mail normalizado e devolve só os dados do e-mail", async () => {
        const user = await newUser()
        expect(await userAccounts.findByEmail("HERO@example.com ")).toEqual({ id: String(user._id), email: "hero@example.com", name: "Herói", active: true })
        expect(await userAccounts.findByEmail("ninguem@example.com")).toBeNull()
        expect(await userAccounts.findById(String(user._id))).toMatchObject({ id: String(user._id) })
        expect(await userAccounts.findById("nao-e-id")).toBeNull()
    })

    it("definir a senha grava o bcrypt, conclui o primeiro acesso e, com endSessions, sobe a sessionVersion", async () => {
        const user = await newUser()
        expect(await userAccounts.setPassword(String(user._id), "nova-senha-1", { endSessions: true })).toEqual({ hadPassword: false })
        const saved = await User.findById(user._id).select("+passwordHash").lean()
        expect(await compare("nova-senha-1", saved!.passwordHash!)).toBe(true)
        expect(saved?.passwordSetupRequired).toBe(false)
        expect(saved?.sessionVersion).toBe(1)

        expect(await userAccounts.setPassword(String(user._id), "outra-senha", { endSessions: false })).toEqual({ hadPassword: true })
        expect((await User.findById(user._id).lean())?.sessionVersion).toBe(1)
    })

    it("convite emitido antes da recuperação não substitui a senha já definida", async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://dndicas.test")
        const invite = inviteModuleOptions()!
        const user = await newUser()
        // A pessoa recebeu o convite, mas definiu a senha antes pelo "Esqueci minha senha".
        await userAccounts.setPassword(String(user._id), "senha-da-recuperacao", { endSessions: true })

        expect(await invite.accounts.setPassword(String(user._id), "senha-do-convite", { endSessions: false })).toBeNull()
        const saved = await User.findById(user._id).select("+passwordHash").lean()
        expect(await compare("senha-da-recuperacao", saved!.passwordHash!)).toBe(true)
        expect(saved?.sessionVersion).toBe(1)
    })

    it("o convite define a primeira senha e conclui o primeiro acesso", async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://dndicas.test")
        const user = await newUser()
        expect(await inviteModuleOptions()!.accounts.setPassword(String(user._id), "primeira-senha", { endSessions: false })).toEqual({ hadPassword: false })
        const saved = await User.findById(user._id).select("+passwordHash").lean()
        expect(await compare("primeira-senha", saved!.passwordHash!)).toBe(true)
        expect(saved?.passwordSetupRequired).toBe(false)
    })

    it("conta inativa ou excluída não troca a senha", async () => {
        const inactive = await newUser({ status: "inactive" })
        expect(await userAccounts.setPassword(String(inactive._id), "nova-senha-1", { endSessions: true })).toBeNull()
        await User.deleteMany({})
        const removed = await newUser({ deleted: true })
        expect(await userAccounts.setPassword(String(removed._id), "nova-senha-1", { endSessions: true })).toBeNull()
    })

    it("os links usam NEXT_PUBLIC_APP_URL; em produção sem ela, os três ficam indisponíveis", () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://dndicas.test/")
        expect(appPublicOrigin()).toBe("https://dndicas.test")
        expect(passwordResetModuleOptions()?.resetUrl("a b")).toBe("https://dndicas.test/reset-password?token=a%20b")
        expect(inviteModuleOptions()?.inviteUrl("t")).toBe("https://dndicas.test/accept-invite?token=t")
        expect(signupEmailModuleOptions()?.signInUrl).toBe("https://dndicas.test/sign-in")

        vi.stubEnv("NEXT_PUBLIC_APP_URL", "")
        vi.stubEnv("NODE_ENV", "production")
        expect(passwordResetModuleOptions()).toBeNull()
        expect(inviteModuleOptions()).toBeNull()
        expect(signupEmailModuleOptions()).toBeNull()
    })
})

describe("armazenamento dos termos", () => {
    it("versões imutáveis: a mesma versão duas vezes não grava a segunda", async () => {
        const record = { versao: 1, termosDeUso: "T", politicaPrivacidade: "P", publicadoPor: "u1", publicadoEm: new Date() }
        await LegalVersion.init()
        expect(await legalStore.create(record)).toBe(true)
        expect(await legalStore.create({ ...record, termosDeUso: "outro" })).toBe(false)
        expect((await legalStore.find(1))?.termosDeUso).toBe("T")
        await legalStore.create({ ...record, versao: 2 })
        expect((await legalStore.list(5)).map((item) => item.versao)).toEqual([2, 1])
    })

    it("o aceite fica no usuário ativo", async () => {
        const user = await newUser()
        const at = new Date("2026-12-01T00:00:00Z")
        expect(await legalStore.readAcceptance(String(user._id))).toBeNull()
        expect(await legalStore.writeAcceptance(String(user._id), 3, at)).toBe(true)
        expect(await legalStore.readAcceptance(String(user._id))).toEqual({ versao: 3, aceitoEm: at })
        const inactive = await newUser({ username: "outro", email: "outro@example.com", status: "inactive" })
        expect(await legalStore.writeAcceptance(String(inactive._id), 3, at)).toBe(false)
    })
})
