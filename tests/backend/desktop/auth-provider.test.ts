import { createHash, randomBytes } from "node:crypto"
import { decode, encode } from "next-auth/jwt"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

vi.hoisted(() => { process.env.AUTH_SECRET = "segredo-de-teste" })
vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)
vi.mock("@/lib/integrations/config", async () => (await import("./mocks")).configModule)

import * as mocks from "./mocks"
import NextAuth from "next-auth"
import { buildAuthOptions } from "@/features/auth/auth-options"
import { approveLogin, startLogin } from "@/features/desktop/server/login-service"
import { withDesktopFlow } from "@/features/desktop/server/oauth"

const SECRET = "segredo-de-teste"
const ORIGIN = "https://dndicas.com.br"
const csrf = `token|${createHash("sha256").update(`token${SECRET}`).digest("hex")}`

interface Sent { status: number; body: unknown; cookies: string[] }
/** Auth.js real pelo adaptador de `pages/api`, que não depende do contexto do Next. */
async function send(path: string[], init: { method?: string; body?: Record<string, string>; cookies?: Record<string, string>; query?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<Sent> {
    const { method = "GET", body = {}, cookies = {}, query = {}, headers = {} } = init
    const all = { "x-forwarded-proto": "https", "x-forwarded-host": "dndicas.com.br", host: "dndicas.com.br", ...headers }
    const request = new NextRequest(`${ORIGIN}/api/auth/${path.join("/")}?${new URLSearchParams(query)}`, { method, headers: { ...all, cookie: Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join("; ") } })
    const options = await withDesktopFlow(request, path, { ...(await buildAuthOptions()), secret: SECRET })
    const sent: Sent = { status: 200, body: null, cookies: [] }
    const res = {
        status(code: number) { sent.status = code; return res },
        getHeader: (name: string) => (name === "Set-Cookie" ? sent.cookies : undefined),
        setHeader(name: string, value: string | string[]) {
            if (name === "Set-Cookie") sent.cookies = [value].flat()
            if (name === "Location") sent.body = value
            return res
        },
        json(value: unknown) { sent.body = value },
        send(value: unknown) { sent.body = value },
        end() {},
    }
    await (NextAuth(options) as unknown as (req: unknown, res: unknown) => Promise<void>)({ method, query: { ...query, nextauth: path }, body, cookies, headers: all }, res)
    return sent
}
const secure = { "__Host-next-auth.csrf-token": csrf }

beforeAll(() => mocks.startMongo("desktop_auth_provider"), 180_000)
afterAll(() => mocks.stopMongo())
beforeEach(async () => {
    await mocks.reset()
    vi.stubEnv("NEXTAUTH_URL", ORIGIN)
})

async function approved() {
    const userId = await mocks.seedUser()
    const proof = randomBytes(32).toString("base64url")
    const { reference } = await startLogin(createHash("sha256").update(proof).digest("base64url"))
    await approveLogin(reference, userId)
    return { userId, reference, proof }
}
const exchange = (body: Record<string, string>) => send(["callback", "desktop"], { method: "POST", cookies: secure, body: { csrfToken: "token", json: "true", ...body } })
const sessionCookie = (sent: Sent) => sent.cookies.find((cookie) => cookie.startsWith("__Secure-next-auth.session-token="))

describe("troca da autorização pelo Auth.js (DND-193)", () => {
    it("cria a sessão comum do site, uma vez só", async () => {
        const { userId, reference, proof } = await approved()
        const first = await exchange({ reference, proof })
        const token = sessionCookie(first)!.split(";")[0]!.split("=")[1]!
        expect(await decode({ token, secret: SECRET })).toMatchObject({ id: userId, sessionVersion: 0 })
        const again = await exchange({ reference, proof })
        expect(again.status).toBe(401)
        expect(sessionCookie(again)).toBeUndefined()
        expect(JSON.stringify([first.body, again.body])).not.toContain(proof)
    })

    it("sem CSRF, com prova errada ou com o Google desligado não há sessão", async () => {
        const { reference, proof } = await approved()
        expect(sessionCookie(await exchange({ reference, proof, csrfToken: "outro" }))).toBeUndefined()
        expect(sessionCookie(await exchange({ reference, proof: randomBytes(32).toString("base64url") }))).toBeUndefined()
        mocks.google.enabled = false
        expect(sessionCookie(await exchange({ reference, proof }))).toBeUndefined()
        mocks.google.enabled = true
        expect(sessionCookie(await exchange({ reference, proof }))).toBeDefined()
    })

    it("a troca só aparece na lista de métodos com o Google ligado", async () => {
        expect(Object.keys((await send(["providers"])).body as object)).toEqual(["credentials", "google", "desktop"])
        mocks.google.enabled = false
        expect(Object.keys((await send(["providers"])).body as object)).toEqual(["credentials"])
    })
})

describe("Google isolado da sessão do navegador", () => {
    const flow = async (request: NextRequest, path: string[]) => withDesktopFlow(request, path, await buildAuthOptions())
    const reference = "r".repeat(32)
    const state = (value: string) => encode({ token: { value }, secret: SECRET, salt: "dndicas-desktop.state" })

    it("o login comum segue com as opções intactas", async () => {
        const options = await buildAuthOptions()
        for (const [path, url] of [[["signin", "google"], "/signin/google"], [["callback", "google"], "/callback/google?state=abc"], [["session"], "/session"]] as const) {
            expect(await withDesktopFlow(new NextRequest(`${ORIGIN}/api/auth${url}`, { method: path[0] === "signin" ? "POST" : "GET" }), [...path], options)).toBe(options)
        }
    })

    it("o início marcado usa cookies próprios e volta à mesma tentativa em caso de erro", async () => {
        const options = await flow(new NextRequest(`${ORIGIN}/api/auth/signin/google`, { method: "POST", headers: { "x-dndicas-desktop": "1", referer: `${ORIGIN}/desktop/auth?pedido=${reference}` } }), ["signin", "google"])
        expect(options.cookies?.sessionToken?.name).toBe("dndicas-desktop.session")
        expect(options.cookies?.state?.name).toBe("dndicas-desktop.state")
        expect(options.session?.maxAge).toBe(600)
        expect(options.pages).toEqual({ signIn: `/desktop/auth?pedido=${reference}`, error: `/desktop/auth?pedido=${reference}` })
    })

    it("cada login isolado tem um identificador próprio, que as leituras da sessão preservam", async () => {
        const id = await mocks.seedUser()
        const options = await flow(new NextRequest(`${ORIGIN}/api/auth/callback/google?state=abc`, { headers: { cookie: `dndicas-desktop.state=${await state("abc")}` } }), ["callback", "google"])
        type Params = Parameters<NonNullable<NonNullable<typeof options.callbacks>["jwt"]>>[0]
        const signed = () => options.callbacks!.jwt!({ token: {}, user: { id, status: "active" }, account: null } as Params)
        const [first, second] = [await signed(), await signed()]
        expect(first).toMatchObject({ id, desktopLogin: expect.any(String) })
        expect(second.desktopLogin).not.toBe(first.desktopLogin)
        expect((await (await buildAuthOptions()).callbacks!.jwt!({ token: { ...first } } as Params)).desktopLogin).toBe(first.desktopLogin)
    })

    it("o retorno só é do desktop com o state assinado igual ao recebido", async () => {
        const back = (query: string, cookie: string) => flow(new NextRequest(`${ORIGIN}/api/auth/callback/google?state=${query}`, { headers: { cookie: `dndicas-desktop.state=${cookie}` } }), ["callback", "google"])
        expect((await back("abc", await state("abc"))).cookies?.sessionToken?.name).toBe("dndicas-desktop.session")
        expect((await back("outro", await state("abc"))).cookies).toBeUndefined()
        expect((await back("abc", "forjado")).cookies).toBeUndefined()
    })
})
