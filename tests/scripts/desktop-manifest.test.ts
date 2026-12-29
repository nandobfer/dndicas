import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { assertDistribution, CHANNELS, compareVersions, MANIFEST, nextTestVersion, packageAddress, packageName, RELEASES, tauriOverlay } from "../../scripts/desktop/distribution.mjs"
import { PLATFORM, sealManifest, sha256, signedText } from "../../scripts/desktop/manifest.mjs"

const rust = readFileSync("desktop/src-tauri/src/update/channel.rs", "utf8")
const input = { channel: "estavel", version: "0.2.1", notes: " - Novidade\r\n- Outra\n", published: "2026-12-29T12:00:00Z", bytes: Buffer.from("pacote"), signature: "assinatura\n", address: undefined }

describe("canais do Dndicas Desktop (DND-196)", () => {
    it("cada canal tem identidade própria, igual à do aplicativo", () => {
        const values = Object.values(CHANNELS)
        for (const field of ["product", "identifier"] as const) expect(new Set(values.map((value) => value[field])).size).toBe(3)
        for (const [code, { identifier }] of Object.entries(CHANNELS)) {
            expect(rust).toContain(`=> "${code}"`)
            expect(rust).toContain(`=> "${identifier}"`)
        }
        expect(rust).toContain(`RELEASES: &str = "${RELEASES}"`)
        expect(rust).toContain(`MANIFEST: &str = "${MANIFEST}"`)
        expect(rust).toContain("dndicas-desktop-{code}-{version}-x64-setup.exe")
    })

    it("a versão precisa pertencer ao canal", () => {
        for (const [channel, version] of [["estavel", "0.2.0"], ["beta", "0.3.0-beta.12"], ["teste", "0.2.1-beta.1"]]) expect(() => assertDistribution(channel, version)).not.toThrow()
        for (const [channel, version] of [["estavel", "0.3.0-beta.1"], ["beta", "0.3.0"], ["beta", "0.3.0-rc.1"], ["estavel", "01.2.0"], ["estavel", "0.2.0+1"], ["latest", "0.2.0"], ["toString", "0.2.0"], ["estavel", "0.2.0; rm"]]) {
            expect(() => assertDistribution(channel, version), `${channel} ${version}`).toThrow()
        }
    })

    it("ordena por número e põe a final depois das Betas", () => {
        const sorted = ["0.2.0", "0.3.0-beta.2", "0.3.0-beta.10", "0.3.0", "0.10.0"]
        expect([...sorted].reverse().sort(compareVersions)).toEqual(sorted)
        expect(compareVersions("0.3.0", "0.3.0")).toBe(0)
        expect(compareVersions(nextTestVersion("0.2.0"), "0.2.0")).toBe(1)
    })

    it("a configuração do canal não leva chave nem endereço", () => {
        expect(tauriOverlay("estavel", "0.2.0")).toEqual({ productName: "Dndicas Desktop", version: "0.2.0", identifier: "br.com.dndicas.desktop", bundle: { shortDescription: "Dndicas Desktop" } })
    })
})

describe("manifesto de atualização", () => {
    it("o texto assinado amarra canal, versão, plataforma e pacote, e a parte externa o repete", () => {
        const text = signedText(input)
        const signed = JSON.parse(text)
        expect(signed).toMatchObject({ schema: 1, channel: "estavel", identifier: "br.com.dndicas.desktop", platform: PLATFORM, notes: "- Novidade\n- Outra", signature: "assinatura", size: 6, sha256: sha256(input.bytes) })
        expect(signed.url).toBe(`${RELEASES}/desktop-estavel-v0.2.1/dndicas-desktop-estavel-0.2.1-x64-setup.exe`)
        const manifest = sealManifest(text, "prova\n")
        expect(manifest).toMatchObject({ version: "0.2.1", notes: signed.notes, pub_date: signed.published, dndicas: { signed: text, proof: "prova" } })
        expect(manifest.platforms).toEqual({ [PLATFORM]: { url: signed.url, signature: "assinatura" } })
    })

    it("sem assinatura, pacote ou novidades não há manifesto", () => {
        for (const change of [{ signature: "" }, { bytes: Buffer.alloc(0) }, { notes: " " }, { notes: "a".repeat(8_001) }, { version: "0.2.1-beta.1" }]) expect(() => signedText({ ...input, ...change })).toThrow()
        expect(() => sealManifest(signedText(input), " ")).toThrow(/assinado/)
    })

    it("o canal de teste aponta para o próprio endereço, nunca para as releases", () => {
        expect(packageAddress("teste", "0.2.1", "https://teste.exemplo.com/d/atualizacao.json")).toBe(`https://teste.exemplo.com/d/${packageName("teste", "0.2.1")}`)
        expect(() => packageAddress("teste", "0.2.1", undefined)).toThrow()
    })
})
