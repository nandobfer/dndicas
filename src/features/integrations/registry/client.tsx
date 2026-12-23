"use client"

import { Suspense, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { AudioLines, BookOpenText, Bot, CalendarClock, Dices, ScrollText, ImagePlus, Languages, Sparkles, Workflow } from "lucide-react"
import { authClient } from "@nandobfer/integracoes/auth/react"
import { cronsClient } from "@nandobfer/integracoes/crons/react"
import { aiClientAdapters, type AiHubTab } from "@nandobfer/integracoes/ia/react"
import { internalApiClient } from "@nandobfer/integracoes/internal-api/react"
import { perfixClient } from "@nandobfer/integracoes/perfix/react"
import { termosAiAgentTabs, termosClient } from "@nandobfer/integracoes/termos/react"
import { defineIntegrationClient, extendIntegrationClient, IntegrationsCentral, IntegrationsProvider, type IntegrationClientAdapter, type IntegrationsRealtimeClient } from "@nandobfer/integracoes/react"
import { api } from "@/lib/api"
import { withLegacyEnvKeyNotice } from "@/features/integrations/components/LegacyEnvKeyNotice"
import { INTEGRATIONS_BASE_PATH, integrationsRegistry } from "@/lib/integrations/catalog"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, getPusherClient, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Markdown } from "@/components/ui/opex/markdown"
import { withBasePath } from "@/lib/base-path"
import { useAiFeatureRealtime } from "@/features/ai/hooks/useAi"
import { ImageGeneratorTab } from "@/features/ai/components/agents/ImageGeneratorTab"
import { BattlemapTab } from "@/features/ai/components/agents/BattlemapTab"
import { SessionTranscriptionTab } from "@/features/ai/components/agents/SessionTranscriptionTab"
import { SessionAnalysisTab } from "@/features/ai/components/agents/SessionAnalysisTab"
import { MaterialReaderTab } from "@/features/ai/components/agents/MaterialReaderTab"
import { CampaignStructurerTab } from "@/features/ai/components/agents/CampaignStructurerTab"
import { EntityUnderstandingTab } from "@/features/ai/components/agents/EntityUnderstandingTab"
import { EntityImportTab } from "@/features/ai/components/agents/EntityImportTab"
import { OpexAgentTab } from "@/features/opex-agent/components/settings/OpexAgentTab"
import { OpexJobsTab } from "@/features/opex-agent/components/jobs/OpexJobsTab"
import { MaddoxTab } from "@/features/maddox/components/settings/MaddoxTab"
import { EngramindEditorForm } from "@/features/engramind/components/integration/EngramindEditorForm"
import { ExternalAppsEditor } from "@/features/external-apps/components/ExternalAppsEditor"
import { McpServerCard } from "../components/internal-api/McpServerCard"
import {HocuspocusCard} from '@/features/hocuspocus/Card'
import {LiveKitCard} from '@/features/livekit/Card'

/**
 * Partes de cliente das integrações do DnDicas sobre a central `@nandobfer/integracoes` (DND-79): os módulos da
 * biblioteca com as peças do app (abas dos agentes, card do servidor MCP, jobs do Agente Opex, editor do Engramind) e
 * o provedor da central, montado nas páginas de Integrações com o axios do projeto e o Pusher do app.
 */

/** Abas do hub "Agentes" (`/integracoes/ia`): uma por agente do dndicas que usa IA, mais o Redator de termos. */
export const AGENT_TABS: readonly AiHubTab[] = [
    { id: "gerador-imagens", label: "Gerador de imagens", icon: ImagePlus, component: ImageGeneratorTab },
    { id: "battlemaps", label: "Battlemaps", icon: ImagePlus, component: BattlemapTab },
    { id: "entender-com-ia", label: "Entender com IA", icon: Sparkles, component: EntityUnderstandingTab },
    { id: "importador-5etools", label: "Importador 5etools", icon: Languages, component: EntityImportTab },
    { id: "agente-opex", label: "Agente Opex", icon: Bot, component: OpexAgentTab },
    { id: "agente-maddox", label: "Agente Maddox", icon: Dices, component: MaddoxTab },
    { id: "transcricao-sessoes", label: "Transcrição de sessões", icon: AudioLines, component: SessionTranscriptionTab },
    { id: "analise-sessoes", label: "Análise de sessões", icon: ScrollText, component: SessionAnalysisTab },
    { id: "leitor-materiais", label: "Leitor de materiais", icon: BookOpenText, component: MaterialReaderTab },
    { id: "estruturador-campanhas", label: "Estruturador de campanhas", icon: Workflow, component: CampaignStructurerTab },
    ...termosAiAgentTabs(),
]

/** Partes de cliente: as dos módulos (com as peças do app) e as integrações próprias com o editor padrão. */
export function appClientAdapters(): readonly IntegrationClientAdapter[] {
    const modules: IntegrationClientAdapter[] = [
        // O Gemini avisa quando a chave em uso vem do `.env` (GOOGLE_API_KEY, somente leitura).
        ...aiClientAdapters({ tabs: AGENT_TABS, useHubEffects: useAiFeatureRealtime }).map((adapter) =>
            adapter.id === "ai_gemini" && adapter.editor ? extendIntegrationClient(adapter, { editor: withLegacyEnvKeyNotice("ai_gemini", adapter.editor) }) : adapter,
        ),
        authClient(),
        defineIntegrationClient({id:'hocuspocus',cards:HocuspocusCard}),
        defineIntegrationClient({id:'livekit',cards:LiveKitCard}),
        perfixClient({
            texts: {
                globalRolesHref: `${INTEGRATIONS_BASE_PATH}/perfix/perfis`,
                signupDescription: "Perfil dado a quem cria a própria conta pela tela de cadastro ou pelo primeiro login com Google.",
                signupHelper: "Aplica-se ao cadastro pela tela de entrada (Criar conta) e ao primeiro login com Google. Sem perfil padrão, o cadastro fica indisponível.",
            },
        }),
        termosClient({ ai: true }),
        internalApiClient({ cards: McpServerCard }),
        cronsClient({ tabs: [{ id: "jobs", label: "Jobs do Agente Opex", icon: CalendarClock, component: OpexJobsTab }] }),
        defineIntegrationClient({ id: "engramind", editor: EngramindEditorForm }),
        defineIntegrationClient({ id: "apps_externos", editor: ExternalAppsEditor }),
    ]
    return modules
}

/** Estado da conexão do Pusher do app, para o indicador de tempo real da central. */
type ConnectionState = "connected" | "connecting" | "unavailable"

function usePusherConnectionState(): ConnectionState {
    const [state, setState] = useState<ConnectionState>(() => (isPusherClientAvailable() ? "connecting" : "unavailable"))
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const connection = getPusherClient().connection
        const update = () => setState(connection.state === "connected" ? "connected" : connection.state === "unavailable" || connection.state === "failed" ? "unavailable" : "connecting")
        update()
        connection.bind("state_change", update)
        return () => {
            connection.unbind("state_change", update)
        }
    }, [])
    return state
}

/** Pusher do app (contagem de referências por canal) para a central. */
const realtime: IntegrationsRealtimeClient = {
    isAvailable: isPusherClientAvailable,
    acquire: (channel) => acquireChannel(channel),
    release: releaseChannel,
    useConnectionState: usePusherConnectionState,
}

const SLOTS = {
    // Sem HTML cru: o Markdown do app (react-markdown) não interpreta tags.
    renderMarkdown: (markdown: string) => <Markdown lineAction={null}>{markdown}</Markdown>,
    notFound: (
        <EmptyState title="Integração não encontrada" description="Não encontramos o endereço solicitado.">
            <Link href={INTEGRATIONS_BASE_PATH} className="font-medium text-primary hover:underline">
                Voltar para Integrações
            </Link>
        </EmptyState>
    ),
}

const CLIENTS = appClientAdapters()

/** Provedor da central de integrações (páginas de Integrações). */
export function AppIntegrationsProvider({ children }: { children: ReactNode }) {
    return (
        <IntegrationsProvider registry={integrationsRegistry} clients={CLIENTS} api={api} apiBasePath={withBasePath("/api")} realtime={realtime} appChannel={appChannel()} slots={SLOTS}>
            {children}
        </IntegrationsProvider>
    )
}

/** Lista, detalhe e páginas das integrações (`/integracoes/[[...slug]]`). */
export function IntegrationsCentralPage({ slug }: { slug: string[] }) {
    return (
        <Suspense>
            <IntegrationsCentral slug={slug} />
        </Suspense>
    )
}
