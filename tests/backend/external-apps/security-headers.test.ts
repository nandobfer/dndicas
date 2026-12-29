import { describe, expect, it } from "vitest"
import nextConfig from "../../../next.config"

/** DND-82 (F8): a página de consentimento `/conectar` não pode ser enquadrada em iframe (clickjacking). */
describe("cabeçalhos da página /conectar", () => {
    it("proíbem o enquadramento com CSP frame-ancestors 'none' e X-Frame-Options DENY", async () => {
        const rules = (await nextConfig.headers?.()) ?? []
        for (const source of ["/conectar", "/conectar/:path*"]) {
            const rule = rules.find((item) => item.source === source)
            expect(rule, `regra de cabeçalhos para ${source}`).toBeDefined()
            const headers = Object.fromEntries(rule!.headers.map((header) => [header.key.toLowerCase(), header.value]))
            expect(headers["content-security-policy"]).toMatch(/(^|;)\s*frame-ancestors 'none'\s*(;|$)/)
            expect(headers["x-frame-options"]).toBe("DENY")
        }
    })

    it("não aplica a restrição às rotas que precisam ser enquadradas (actions do Owlbear)", async () => {
        const rules = (await nextConfig.headers?.()) ?? []
        const framed = rules.filter((rule) => rule.headers.some((header) => header.key.toLowerCase() === "x-frame-options"))
        expect(framed.map((rule) => rule.source).sort()).toEqual(["/conectar", "/conectar/:path*", "/desktop/auth"])
    })
})
