/** @vitest-environment happy-dom */
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { IntegrationDefinition, IntegrationDetailDto } from "@nandobfer/integracoes"
import { FULL_CAPABILITIES } from "@nandobfer/integracoes"
import { getIntegrationDef } from "@/lib/integrations/catalog"

/**
 * Quem liga o Engramind na aplicação: o editor da integração na central `@nandobfer/integracoes` (DND-79, as abas) e as
 * páginas `/memorias` e `/memorias/canais/[channel]` (configurado, permissão de configurar e os nomes das
 * campanhas para os rótulos dos canais repassados).
 */

const access = vi.hoisted(() => ({ effective: new Set<string>(["memories.view"]) }))
const connection = vi.hoisted(() => ({ value: null as unknown }))
const campaignNames = vi.hoisted(() => vi.fn(async () => [{ id: "6650f1a2b3c4d5e6f7a8b9c0", name: "Águas de Prata" }]))

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/features/engramind/hooks/useEngramind", () => ({
    useEngramindRealtime: () => undefined,
    useEngramindBootstrap: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/features/engramind/components/integration/ConnectionTab", () => ({ ConnectionTab: () => <p>conteúdo da aba Conexão</p> }))
vi.mock("@/features/engramind/components/integration/migration/MigrationTab", () => ({ MigrationTab: () => <p>conteúdo da aba Migração</p> }))
vi.mock("@/features/engramind/components/integration/SyncTab", () => ({ SyncTab: () => <p>conteúdo da aba Sincronização</p> }))
vi.mock("@/features/engramind/components/integration/universe-layout/UniverseLayoutTab", () => ({ UniverseLayoutTab: () => <p>conteúdo da aba Visualização</p> }))
/** Layout dos universos lido no servidor pelas páginas (DND-34; `readUniverseLayoutForPage` nunca lança). */
const layout = vi.hoisted(() => ({ value: null as unknown, reads: 0 }))
vi.mock("@/features/engramind/server/universe-layout", () => ({
    readUniverseLayoutForPage: vi.fn(async () => {
        layout.reads += 1
        return layout.value
    }),
}))
vi.mock("@/features/perfix/server/page-access", () => ({ pageAccess: vi.fn(async () => ({ effective: access.effective })) }))
vi.mock("@/features/engramind/server/client", () => ({ engramindConnection: vi.fn(async () => connection.value) }))
vi.mock("@/features/engramind/server/channel-labels", () => ({ listCampaignChannelNames: campaignNames }))
vi.mock("@/features/engramind/components/page/MemoriasPage", () => ({
    MemoriasPage: ({ configured, canConfigure, campaigns, universeLayout }: { configured: boolean; canConfigure: boolean; campaigns?: { name: string }[]; universeLayout?: unknown }) => (
        <p data-testid="memorias">{`rede configured=${configured} canConfigure=${canConfigure} campanhas=${campaigns?.map((item) => item.name).join(",")} layout=${JSON.stringify(universeLayout ?? null)}`}</p>
    ),
    MemoriesChannelPage: ({ slug, configured, canConfigure, campaigns, universeLayout }: { slug: string; configured: boolean; canConfigure: boolean; campaigns?: { name: string }[]; universeLayout?: unknown }) => (
        <p data-testid="memorias">{`canal ${slug} configured=${configured} canConfigure=${canConfigure} campanhas=${campaigns?.map((item) => item.name).join(",")} layout=${JSON.stringify(universeLayout ?? null)}`}</p>
    ),
}))

const { EngramindEditorForm } = await import("@/features/engramind/components/integration/EngramindEditorForm")
const { draftFrom, IntegrationsProvider } = await import("@nandobfer/integracoes/react")
const { integrationsRegistry } = await import("@/lib/integrations/catalog")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const noApi = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }
const def = getIntegrationDef("engramind") as unknown as IntegrationDefinition
const MemoriasRoute = (await import("@/app/(dashboard)/memorias/page")).default
const ChannelRoute = (await import("@/app/(dashboard)/memorias/canais/[channel]/page")).default

const detail: IntegrationDetailDto = {
    id: "engramind",
    name: "Engramind",
    description: "",
    definition: def,
    publicValues: { baseUrl: "https://engramind.test", publicAppUrl: "" },
    secrets: { appToken: { configured: true, source: "db", unreadable: false } },
    encryptionKeyConfigured: true,
    stored: true,
    health: { status: "ok", message: null, checkedAt: null } as never,
    swaggerUrl: null,
    explorerAuth: null,
}

beforeEach(() => {
    access.effective = new Set(["memories.view"])
    connection.value = null
    layout.value = null
    layout.reads = 0
})

describe("editor da integração Engramind na central", () => {
    it("mostra o formulário do Engramind com as abas Conexão, Migração, Sincronização e Visualização", () => {
        render(
            <QueryClientProvider client={new QueryClient()}>
            <IntegrationsProvider registry={integrationsRegistry} clients={[]} api={noApi as never} apiBasePath="/api">
                <EngramindEditorForm def={def} data={detail} draft={draftFrom(detail)} setDraft={vi.fn()} dirty={false} pending={false} onSave={vi.fn()} onUndo={vi.fn()} readOnly={false} capabilities={FULL_CAPABILITIES} />
            </IntegrationsProvider>
            </QueryClientProvider>,
        )
        for (const name of ["Conexão", "Migração", "Sincronização", "Visualização"]) expect(screen.getByRole("tab", { name: new RegExp(name) })).toBeInTheDocument()
        expect(screen.getByText("conteúdo da aba Conexão")).toBeInTheDocument()
    })
})

describe("páginas /memorias", () => {
    it("sem a integração configurada, repassa configured=false e a permissão de configurar", async () => {
        access.effective = new Set(["memories.view", "integrations.engramind.edit"])
        campaignNames.mockClear()
        render(await MemoriasRoute())
        expect(screen.getByTestId("memorias")).toHaveTextContent("rede configured=false canConfigure=true campanhas=")
        expect(campaignNames).not.toHaveBeenCalled()
    })

    it("configurada e sem permissão de configurar", async () => {
        connection.value = { baseUrl: "https://engramind.test", appToken: "t", agentTokens: {} }
        render(await MemoriasRoute())
        expect(screen.getByTestId("memorias")).toHaveTextContent("rede configured=true canConfigure=false campanhas=Águas de Prata")
    })

    it("página do canal decodifica o slug e repassa o estado da integração", async () => {
        connection.value = { baseUrl: "https://engramind.test", appToken: "t", agentTokens: {} }
        render(await ChannelRoute({ params: Promise.resolve({ channel: encodeURIComponent("dndicas/maddox") }) }))
        expect(screen.getByTestId("memorias")).toHaveTextContent("canal dndicas/maddox configured=true canConfigure=false campanhas=Águas de Prata")
        connection.value = null
        render(await ChannelRoute({ params: Promise.resolve({ channel: "dndicas%2Fopex%2Fglobal" }) }))
        expect(screen.getAllByTestId("memorias")[1]).toHaveTextContent("canal dndicas/opex/global configured=false")
    })

    it("com a integração configurada, lê o layout dos universos no servidor e repassa à rede e ao canal", async () => {
        connection.value = { baseUrl: "https://engramind.test", appToken: "t", agentTokens: {} }
        layout.value = { layout: "spiral" }
        render(await MemoriasRoute())
        expect(screen.getByTestId("memorias")).toHaveTextContent('layout={"layout":"spiral"}')
        render(await ChannelRoute({ params: Promise.resolve({ channel: "dndicas%2Fmaddox" }) }))
        expect(screen.getAllByTestId("memorias")[1]).toHaveTextContent('layout={"layout":"spiral"}')
        expect(layout.reads).toBe(2)
    })

    it("sem a integração configurada, não lê o layout (padrão)", async () => {
        render(await MemoriasRoute())
        expect(screen.getByTestId("memorias")).toHaveTextContent("layout=null")
        expect(layout.reads).toBe(0)
    })
})
