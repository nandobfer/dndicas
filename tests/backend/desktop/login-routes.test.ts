import { createHash, randomBytes, randomUUID } from "node:crypto"
import type { NextAuthOptions } from "next-auth"
import { encode } from "next-auth/jwt"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { makeRequest, readJson } from "../helpers/http"

vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)
vi.mock("@/features/desktop/components/DesktopAuthorize", () => ({ DesktopAuthorize: () => null }))
vi.mock("@/lib/integrations/config", async () => (await import("./mocks")).configModule)
vi.mock("next/headers", async () => (await import("./mocks")).headersModule)
// O Auth.js real lê `next/headers` por fora do mock: aqui ele recebe a mesma requisição de forma explícita.
vi.mock("next-auth", async (original) => {
    const real = await original<typeof import("next-auth")>()
    const { incoming } = await import("./mocks")
    const getServerSession = (options: NextAuthOptions) =>
        real.getServerSession({ headers: {}, cookies: Object.fromEntries(incoming.cookies) } as never, { getHeader() {}, setHeader() {} } as never, options)
    return { ...real, getServerSession }
})
vi.hoisted(() => { process.env.AUTH_SECRET = "segredo-de-teste" })

import type { ReactElement } from "react"
import * as mocks from "./mocks"
import DesktopAuthPage from "@/app/desktop/auth/page"
import * as approve from "@/app/api/desktop/auth/approve/route"
import * as cancel from "@/app/api/desktop/auth/cancel/route"
import * as start from "@/app/api/desktop/auth/start/route"
import * as status from "@/app/api/desktop/auth/status/route"

const routes = { approve, cancel, start, status }
type Body = { success: boolean; code?: string; data?: Record<string, string> }

async function post(name: keyof typeof routes, body: unknown, headers: Record<string, string> = {}) {
    const request = makeRequest(`http://localhost/api/desktop/auth/${name}`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) })
    const response = await routes[name].POST(request, { params: Promise.resolve({}) })
    return { status: response.status, headers: response.headers, body: await readJson<Body>(response) }
}
const proof = randomBytes(32).toString("base64url")
const challenge = createHash("sha256").update(proof).digest("base64url")
const begin = async () => (await post("start", { challenge })).body.data!

/** Conta escolhida no Google, na sessão isolada do desktop. Cada chamada é um login novo, salvo com o mesmo `login`. */
async function choose(userId: string, cookie = "dndicas-desktop.session", login: string = randomUUID()) {
    mocks.incoming.cookies.set(cookie, await encode({ token: { id: userId, sub: userId, name: "Ana", email: "ana@example.com", status: "active", sessionVersion: 0, desktopLogin: login }, secret: "segredo-de-teste" }))
}

type Shown = { identity: { name: string; confirmation: string } | null }
/** O que a página mostra agora a quem abriu a tentativa, com a sessão isolada do momento. */
const page = async (reference: string) => ((await DesktopAuthPage({ searchParams: Promise.resolve({ pedido: reference }) })) as ReactElement<Shown>).props.identity
const decide = async (reference: string, decision = "approve", confirmation?: string) => post("approve", { reference, decision, confirmation: confirmation ?? (await page(reference))?.confirmation ?? "sem-conta" })

beforeAll(() => mocks.startMongo("desktop_login_routes"), 180_000)
afterAll(() => mocks.stopMongo())
beforeEach(() => mocks.reset())

describe("rotas de login do desktop (DND-193)", () => {
    it.each(Object.keys(routes) as (keyof typeof routes)[])("%s recusa outra origem, origem ausente e corpo que não é JSON", async (name) => {
        expect((await post(name, {}, { origin: "https://exemplo.com" })).status).toBe(403)
        expect((await post(name, {}, { origin: "" })).status).toBe(403)
        expect((await post(name, {}, { "sec-fetch-site": "same-site" })).status).toBe(403)
        expect((await post(name, "a=1", { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415)
        expect((await post(name, { reference: "x", proof: "y", challenge: "z" })).status).toBe(400)
    })

    it("não aceita campos fora do contrato", async () => {
        expect((await post("start", { challenge, userId: "outro" })).status).toBe(400)
    })

    it("limita os inícios por endereço", async () => {
        const headers = { "x-real-ip": "203.0.113.9" }
        for (let i = 0; i < 20; i++) expect((await post("start", { challenge }, headers)).status).toBe(200)
        expect((await post("start", { challenge }, headers)).status).toBe(429)
        expect((await post("start", { challenge }, { "x-real-ip": "203.0.113.10" })).status).toBe(200)
    })

    it("autoriza com a conta isolada, apaga essa sessão e não devolve segredo", async () => {
        const login = await begin()
        await choose(await mocks.seedUser())
        const approved = await decide(login.reference)
        expect(approved.status).toBe(200)
        expect(approved.headers.get("cache-control")).toBe("no-store")
        expect(approved.headers.get("set-cookie")).toMatch(/dndicas-desktop\.session=;/)
        expect(approved.headers.get("set-cookie")).not.toContain("next-auth")
        expect((await post("status", { reference: login.reference, proof })).body.data).toEqual({ status: "approved" })
    })

    it("a sessão comum do navegador não autoriza", async () => {
        const login = await begin()
        await choose(await mocks.seedUser(), "next-auth.session-token")
        expect((await decide(login.reference)).status).toBe(401)
        expect((await post("status", { reference: login.reference, proof })).body.data).toEqual({ status: "pending" })
    })

    it("recusa conta desativada e identidade simulada do Perfix", async () => {
        const login = await begin()
        const userId = await mocks.seedUser()
        await choose(userId)
        const { confirmation } = (await page(login.reference))!
        mocks.incoming.headers.set("x-perfix-view-as", "qualquer-simulacao")
        expect((await decide(login.reference, "approve", confirmation)).body.code).toBe("SIMULATED_IDENTITY")
        mocks.incoming.headers.set("x-perfix-view-as", "none")
        await mocks.updateUser(userId, { status: "inactive" })
        expect((await decide(login.reference, "approve", confirmation)).status).toBe(401)
    })

    it("cancelar impede a autorização que chega depois", async () => {
        const login = await begin()
        await choose(await mocks.seedUser())
        const { confirmation } = (await page(login.reference))!
        expect((await post("cancel", { reference: login.reference, proof })).status).toBe(200)
        expect((await decide(login.reference, "approve", confirmation)).status).toBe(409)
    })
    it("duas abas com contas diferentes: só vale a conta que a página mostrou para aquela tentativa", async () => {
        const [first, second] = [await begin(), await begin()]
        const ana = await mocks.seedUser()
        const bruno = await mocks.seedUser({ username: "bruno", name: "Bruno", email: "bruno@example.com" })
        await choose(ana)
        const shownAna = (await page(first.reference))!
        await choose(bruno)
        const shownBruno = (await page(second.reference))!
        for (const decision of ["approve", "deny"]) expect((await decide(first.reference, decision, shownAna.confirmation)).body.code).toBe("IDENTITY_CHANGED")
        expect((await decide(first.reference, "approve", shownBruno.confirmation)).body.code).toBe("IDENTITY_CHANGED")
        expect((await decide(first.reference, "approve", "forjada")).body.code).toBe("IDENTITY_CHANGED")
        expect((await post("status", { reference: first.reference, proof })).body.data).toEqual({ status: "pending" })
        expect((await decide(second.reference, "approve", shownBruno.confirmation)).status).toBe(200)
        expect((await decide(second.reference, "approve", shownBruno.confirmation)).status).toBe(409)
        expect(mocks.recordAudit.mock.calls.flat()).not.toContainEqual(expect.objectContaining({ entidadeId: first.reference }))
    })

    it("entrar de novo com a mesma conta em outra aba invalida a confirmação já exibida", async () => {
        const login = await begin()
        const userId = await mocks.seedUser()
        await choose(userId)
        const before = (await page(login.reference))!
        await choose(userId)
        for (const decision of ["approve", "deny"]) {
            const refused = await decide(login.reference, decision, before.confirmation)
            expect([refused.status, refused.body.code]).toEqual([409, "IDENTITY_CHANGED"])
        }
        expect((await post("status", { reference: login.reference, proof })).body.data).toEqual({ status: "pending" })
        expect((await decide(login.reference)).status).toBe(200)
    })

    it("o cookie reemitido no mesmo login não invalida a confirmação", async () => {
        const login = await begin()
        const userId = await mocks.seedUser()
        await choose(userId, undefined, "mesmo-login")
        const { confirmation } = (await page(login.reference))!
        await choose(userId, undefined, "mesmo-login")
        expect((await decide(login.reference, "approve", confirmation)).status).toBe(200)
    })

    it("a confirmação vence junto com a sessão isolada", async () => {
        const login = await begin()
        const userId = await mocks.seedUser()
        await choose(userId, undefined, "mesmo-login")
        const { confirmation } = (await page(login.reference))!
        vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 })
        try {
            await choose(userId, undefined, "mesmo-login")
            expect((await decide(login.reference, "approve", confirmation)).body.code).toBe("IDENTITY_CHANGED")
        } finally {
            vi.useRealTimers()
        }
    })
})
