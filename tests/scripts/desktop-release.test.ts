import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { assertRelease, currentVersion } from "../../scripts/desktop/release.mjs"

const workflow = readFileSync(".github/workflows/desktop-release.yml", "utf8")
const [head, rest] = workflow.split("\njobs:\n") as [string, string]
/** Cada job pelo nome, com o cabeçalho e os passos. */
const jobs = Object.fromEntries(
    rest.split(/^ {2}(?=\w+:$)/m).filter(Boolean).map((text) => {
        const [intro, ...steps] = text.split("\n      - name: ")
        return [text.slice(0, text.indexOf(":")), { intro: intro!, steps }]
    }),
) as Record<"check" | "build" | "sign" | "publish", { intro: string; steps: string[] }>
const { check, build, sign, publish } = jobs
const steps = Object.values(jobs).flatMap((job) => job.steps)
const names = (list: string[]) => list.map((step) => step.split("\n")[0])

describe("workflow de release do desktop (DND-196)", () => {
    it("é só manual, desligado por padrão, com aprovação antes de compilar", () => {
        expect(Object.keys(jobs)).toEqual(["check", "build", "sign", "publish"])
        expect(head).toMatch(/^on:\n {2}workflow_dispatch:$/m)
        expect(head).not.toMatch(/^ {2}(push|pull_request\w*|schedule|release|workflow_run|workflow_call):/m)
        expect(check.intro).toContain("if: vars.DESKTOP_RELEASE_ENABLED == 'true' && github.ref == 'refs/heads/main'")
        expect(check.intro).toMatch(/^ {4}environment: desktop-release$/m)
        // Um job pulado pula os que dependem dele, a menos que alguém troque a condição.
        for (const [job, needs] of [[build, "check"], [sign, "build"], [publish, "sign"]] as const) {
            expect(job.intro).toContain(`needs: ${needs}\n`)
            expect(job.intro).not.toMatch(/^ {4}if:/m)
        }
        expect(head).toContain("group: desktop-release-${{ inputs.canal }}\n  cancel-in-progress: false")
    })

    it("escreve só na publicação e usa a chave só no passo de assinatura", () => {
        expect(head).toContain("permissions:\n  contents: read\n")
        expect(workflow.match(/: write/g)).toHaveLength(1)
        expect(publish.intro).toContain("permissions:\n      contents: write")
        expect(sign.intro).toContain("environment: desktop-release-${{ inputs.canal }}")
        expect(names(steps.filter((step) => step.includes("secrets.")))).toEqual(["Assinar o pacote e o manifesto"])
        expect(workflow).not.toMatch(/self-hosted|docker|continue-on-error/i)
    })

    it("entradas nunca entram no texto dos comandos", () => {
        const scripts = steps.map((step) => /^ {8}run: ([\s\S]*)/m.exec(step)?.[1] ?? "")
        expect(scripts.filter(Boolean).length).toBeGreaterThan(10)
        for (const script of scripts) expect(script.split(/^ {8}\w/m)[0]).not.toContain("${{")
    })

    it("confere a assinatura antes de publicar e muda o canal por último", () => {
        const signing = names(sign.steps)
        expect(signing.slice(-3)).toEqual(["Assinar o pacote e o manifesto", "Conferir com a chave pública que está no aplicativo", "Entregar para a publicação"])
        expect(names(publish.steps).slice(-3)).toEqual(["Criar o rascunho", "Conferir o rascunho e publicar", "Atualizar o canal"])
        expect(publish.steps.at(-3)).toContain("--draft --latest=false")
        expect(names(steps.filter((step) => step.includes("--clobber")))).toEqual(["Atualizar o canal"])
    })
})

describe("condições de uma release", () => {
    const good = { channel: "estavel", version: "0.2.1", cargo: "0.2.1", notes: "- Novidade", current: "0.2.0" as string | null }

    it("aceita só versão superior, igual à do Cargo e com novidades", () => {
        expect(() => assertRelease(good)).not.toThrow()
        expect(() => assertRelease({ ...good, current: null })).not.toThrow()
        expect(() => assertRelease({ ...good, current: "0.2.1" })).toThrow(/já oferece/)
        expect(() => assertRelease({ ...good, current: "0.3.0" })).toThrow(/já oferece/)
        expect(() => assertRelease({ ...good, cargo: "0.2.0" })).toThrow(/Cargo/)
        expect(() => assertRelease({ ...good, notes: "" })).toThrow(/novidades/)
        expect(() => assertRelease({ ...good, channel: "teste" })).toThrow(/não é publicado/)
        expect(() => assertRelease({ ...good, channel: "beta" })).toThrow()
    })

    it("canal vazio é diferente de canal fora do ar", async () => {
        const answer = (status: number, body?: unknown) => async () => new Response(JSON.stringify(body ?? {}), { status })
        const manifest = (channel: string) => ({ dndicas: { signed: JSON.stringify({ channel, version: "0.2.0" }) } })
        expect(await currentVersion("estavel", answer(404))).toBeNull()
        expect(await currentVersion("estavel", answer(200, manifest("estavel")))).toBe("0.2.0")
        await expect(currentVersion("estavel", answer(503))).rejects.toThrow("503")
        await expect(currentVersion("estavel", answer(200, manifest("beta")))).rejects.toThrow(/outro canal/)
    })
})
