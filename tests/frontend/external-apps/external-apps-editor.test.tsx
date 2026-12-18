/** @vitest-environment happy-dom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { IntegrationEditorFormProps } from "@nandobfer/integracoes/react"
import { ExternalAppsEditor } from "@/features/external-apps/components/ExternalAppsEditor"
import type { ExternalAppDto } from "@/features/external-apps/hooks/use-external-apps"

const SECRET = "dndicas_app_segredoDeTesteQueNaoPodeFicarNaTela0000"

const APP: ExternalAppDto = {
    id: "665f1c2a9b1e8a00aaaaaaaa",
    clientId: "bardin",
    name: "Bardin",
    allowedOrigins: ["https://bardin.example.com"],
    active: true,
    secretPrefix: "dndicas_app_segr",
    secretSuffix: "0000",
    secretCreatedAt: "2026-12-17T12:00:00.000Z",
    lastUsedAt: null,
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
    version: 1,
}

const hooks = vi.hoisted(() => {
    const mutation = () => ({ mutate: vi.fn(), isPending: false })
    return { list: { apps: [] as unknown[], vaultConfigured: true }, reveal: mutation(), regenerate: mutation(), create: mutation(), update: mutation() }
})

vi.mock("@/features/external-apps/hooks/use-external-apps", () => ({
    useExternalApps: () => ({ data: hooks.list, isLoading: false, error: null, refetch: vi.fn() }),
    useCreateExternalApp: () => hooks.create,
    useUpdateExternalApp: () => hooks.update,
    useRegenerateExternalAppSecret: () => hooks.regenerate,
    useRevealExternalAppSecret: () => hooks.reveal,
}))
vi.mock("@nandobfer/integracoes/react", () => ({ DetailHeader: () => <div data-testid="detail-header" /> }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const props = (readOnly: boolean) => ({ def: { id: "apps_externos" }, data: {}, readOnly }) as unknown as IntegrationEditorFormProps

describe("editor dos Apps externos (DND-82)", () => {
    beforeEach(() => {
        hooks.list = { apps: [APP], vaultConfigured: true }
        for (const mutation of [hooks.reveal, hooks.regenerate, hooks.create, hooks.update]) mutation.mutate.mockReset()
        hooks.reveal.mutate.mockImplementation((_id: string, options?: { onSuccess?: (result: unknown) => void }) => options?.onSuccess?.({ app: APP, secret: SECRET }))
    })

    it("Revelar mostra a credencial com Copiar e, ao fechar, ela some do DOM", async () => {
        const writeText = vi.fn(async () => undefined)
        Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
        render(<ExternalAppsEditor {...props(false)} />)

        expect(screen.queryByText(SECRET)).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: /Revelar credencial/ }))
        expect(hooks.reveal.mutate).toHaveBeenCalledWith(APP.id, expect.anything())
        expect(await screen.findByTestId("external-app-secret")).toHaveTextContent(SECRET)

        fireEvent.click(screen.getByRole("button", { name: /Copiar/ }))
        await waitFor(() => expect(writeText).toHaveBeenCalledWith(SECRET))

        fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
        await waitFor(() => expect(screen.queryByText(SECRET)).toBeNull())
    })

    it("Regenerar e Desativar pedem confirmação antes de agir", async () => {
        render(<ExternalAppsEditor {...props(false)} />)
        fireEvent.click(screen.getByRole("button", { name: /Regenerar credencial/ }))
        expect(hooks.regenerate.mutate).not.toHaveBeenCalled()
        expect(await screen.findByText("Regenerar a credencial de Bardin?")).toBeInTheDocument()
    })

    it("sem permissão de edição, só a lista aparece: nada de cadastrar, editar, revelar ou regenerar", () => {
        render(<ExternalAppsEditor {...props(true)} />)
        expect(screen.getByText("Bardin")).toBeInTheDocument()
        for (const name of [/Cadastrar app/, /Editar/, /Revelar credencial/, /Regenerar credencial/, /Desativar/]) expect(screen.queryByRole("button", { name })).toBeNull()
    })

    it("sem o cofre configurado avisa e bloqueia o cadastro", () => {
        hooks.list = { apps: [], vaultConfigured: false }
        render(<ExternalAppsEditor {...props(false)} />)
        expect(screen.getByRole("status")).toHaveTextContent("INTEGRATIONS_ENCRYPTION_KEY")
        expect(screen.getByRole("button", { name: /Cadastrar app/ })).toBeDisabled()
        expect(screen.getByText("Nenhum app externo cadastrado.")).toBeInTheDocument()
    })
})
