import { createHash, randomBytes } from "node:crypto"
import { encode } from "next-auth/jwt"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { makeRequest, readJson } from "../helpers/http"

vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)
vi.mock("@/lib/integrations/config", async () => (await import("./mocks")).configModule)
vi.mock("next/headers", async () => (await import("./mocks")).headersModule)
// O Auth.js real lê `next/headers` por fora do mock: aqui ele recebe a mesma requisição de forma explícita.
vi.mock("next-auth", async (original) => {
    const real = await original<typeof import("next-auth")>()
    const { incoming } = await import("./mocks")
    const getServerSession = (options: Parameters<typeof real.getServerSession>[2]) =>
        real.getServerSession({ headers: {}, cookies: Object.fromEntries(incoming.cookies) } as never, { getHeader() {}, setHeader() {} } as never, options)
    return { ...real, getServerSession }
})
vi.hoisted(() => { process.env.AUTH_SECRET = "segredo-de-teste" })

import * as mocks from "./mocks"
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

/** Conta escolhida no Google, na sessão isolada do desktop. */
async function choose(userId: string, cookie = "dndicas-desktop.session") {
    mocks.incoming.cookies.set(cookie, await encode({ token: { id: userId, sub: userId, name: "Ana", email: "ana@example.com", status: "active", sessionVersion: 0 }, secret: "segredo-de-teste" }))
}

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
        const approved = await post("approve", { reference: login.reference, decision: "approve" })
        expect(approved.status).toBe(200)
        expect(approved.headers.get("cache-control")).toBe("no-store")
        expect(approved.headers.get("set-cookie")).toMatch(/dndicas-desktop\.session=;/)
        expect(approved.headers.get("set-cookie")).not.toContain("next-auth")
        expect((await post("status", { reference: login.reference, proof })).body.data).toEqual({ status: "approved" })
    })

    it("a sessão comum do navegador não autoriza", async () => {
        const login = await begin()
        await choose(await mocks.seedUser(), "next-auth.session-token")
        expect((await post("approve", { reference: login.reference, decision: "approve" })).status).toBe(401)
        expect((await post("status", { reference: login.reference, proof })).body.data).toEqual({ status: "pending" })
    })

    it("recusa conta desativada e identidade simulada do Perfix", async () => {
        const login = await begin()
        const userId = await mocks.seedUser()
        await choose(userId)
        mocks.incoming.headers.set("x-perfix-view-as", "qualquer-simulacao")
        expect((await post("approve", { reference: login.reference, decision: "approve" })).body.code).toBe("SIMULATED_IDENTITY")
        mocks.incoming.headers.set("x-perfix-view-as", "none")
        await mocks.updateUser(userId, { status: "inactive" })
        expect((await post("approve", { reference: login.reference, decision: "approve" })).status).toBe(401)
    })

    it("cancelar impede a autorização que chega depois", async () => {
        const login = await begin()
        await choose(await mocks.seedUser())
        expect((await post("cancel", { reference: login.reference, proof })).status).toBe(200)
        expect((await post("approve", { reference: login.reference, decision: "approve" })).status).toBe(409)
    })
})
