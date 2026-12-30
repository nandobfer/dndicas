import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import nextConfig from "../../../next.config"
import { DESKTOP_AUTH_PATH, desktopAuthPage, REFERENCE_PATTERN } from "@/features/desktop/login-contract"

describe("proteção da autorização do desktop (DND-193)", () => {
    it("a página não é enquadrada, guardada nem revela o endereço a outro site", async () => {
        const rule = (await nextConfig.headers!()).find(({ source }) => source === DESKTOP_AUTH_PATH)!
        expect(Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]))).toEqual({ "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin", "Cache-Control": "no-store" })
    })

    it("a URL leva só a referência pública, e referência com outro formato não passa", () => {
        expect([...new URL(desktopAuthPage("r".repeat(32)), "https://dndicas.com.br").searchParams.keys()]).toEqual(["pedido"])
        for (const value of ["", "r".repeat(31), `${"r".repeat(31)}/`, `//exemplo.com/${"r".repeat(18)}`]) expect(REFERENCE_PATTERN.test(value)).toBe(false)
    })

    it("aplicativo e site concordam sobre contrato, capacidades, página e formato da referência", async () => {
        const rust = (file: string) => readFileSync(`desktop/src-tauri/src/${file}.rs`, "utf8")
        const { DESKTOP_CAPABILITIES, DESKTOP_CONTRACT } = await import("@/features/desktop/contracts")
        expect(rust("contracts")).toContain(`CONTRACT_VERSION: u32 = ${DESKTOP_CONTRACT};`)
        expect([...rust("contracts").matchAll(/"(desktop\.\w+)"/g)].map(([, name]) => name)).toEqual([...DESKTOP_CAPABILITIES])
        expect(rust("scope")).toContain(`self.at("${DESKTOP_AUTH_PATH}")`)
        expect(rust("auth")).toContain("REFERENCE_LENGTH: usize = 32")
        expect(rust("auth")).toContain("LIFETIME_MS: u64 = 10 * 60_000")
    })
})
