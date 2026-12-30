/** @vitest-environment happy-dom */
import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AppTelemetry, usePublication } from "@/features/telemetry/components/AppTelemetry"

vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ isSignedIn: false }) }))
afterEach(cleanup)

const Shown = () => <p>{usePublication() ?? "nenhuma"}</p>
const page = (publication?: string) => (
    <AppTelemetry enabled={false} sampleRate={1} publication={publication}>
        <Shown />
    </AppTelemetry>
)

it("a página guarda a publicação que a serviu, mesmo quando os dados passam a vir da seguinte", () => {
    const { container, rerender } = render(page("a"))
    expect(container.textContent).toBe("a")
    rerender(page("b"))
    expect(container.textContent).toBe("a")
})

it("fora do ambiente de teste não há publicação", () => {
    expect(render(page()).container.textContent).toBe("nenhuma")
})

it("republicar o mesmo commit e voltar a uma versão anterior também não trocam a referência da página", () => {
    const { container, rerender } = render(page("a"))
    for (const next of ["b", "c", "a"]) {
        rerender(page(next))
        expect(container.textContent).toBe("a")
    }
})
