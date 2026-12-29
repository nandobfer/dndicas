/** @vitest-environment happy-dom */
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/features/perfix/components/view-as/ViewAsBanner", () => ({ ViewAsBanner: () => <div role="status">Visualizando como Jogador</div> }))

const { default: OwlbearLayout } = await import("@/app/owlbear/layout")

describe("faixa da simulação 'Visualizar como' fora do layout do app", () => {
    it("as extensões do Owlbear mostram a faixa antes do conteúdo", () => {
        const { container } = render(<OwlbearLayout><p>Ficha no Owlbear</p></OwlbearLayout>)
        expect(container.firstElementChild).toBe(screen.getByRole("status"))
        expect(screen.getByText("Ficha no Owlbear")).toBeInTheDocument()
    })

    it("todas as rotas fora de (dashboard) estão sob um layout que mostra a faixa", async () => {
        const { readdirSync, statSync } = await import("node:fs")
        const { join } = await import("node:path")
        const app = join(process.cwd(), "src/app")
        const hasPage = (dir: string): boolean =>
            readdirSync(dir).some((entry) => {
                const path = join(dir, entry)
                return statSync(path).isDirectory() ? hasPage(path) : /^page\.(tsx|ts|jsx|js)$/.test(entry)
            })
        // Pastas só com route handlers (api, sw.js, offline.html...) não renderizam tela e não precisam da faixa.
        const routeGroups = readdirSync(app).filter((name) => statSync(join(app, name)).isDirectory() && name !== "api" && hasPage(join(app, name)))
        expect(routeGroups.sort()).toEqual(["(dashboard)", "conectar", "dados", "desktop", "owlbear"])
        const { readFileSync } = await import("node:fs")
        for (const group of routeGroups.filter((name) => name !== "(dashboard)")) {
            const layout = readFileSync(join(app, group, "layout.tsx"), "utf8")
            expect(layout, `layout de ${group} mostra a faixa`).toContain("<ViewAsBanner />")
        }
    })
})
