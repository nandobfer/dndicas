const catalog = ["backgrounds", "classes", "feats", "items", "monsters", "races", "rules", "spells", "traits"]
const pages = ["/", "/campanhas", "/campanhas-maddox", "/my-sheets", "/my-npcs", "/sheets", "/privacidade", "/termos"]

/** Só devolve caminhos do catálogo local. A URL original e o título nunca vão para o tracker. */
function analyticsPage(pathname: string, table: boolean) {
    const path = pathname.replace(/\/$/, "") || "/"
    const fixed = pages.find((page) => page === path)
    if (fixed) return fixed
    const [, section, id, page] = path.split("/")
    const category = catalog.find((key) => key === section)
    if (category) return id ? `/${category}/detalhe` : `/${category}`
    if (section === "sheets" || section === "my-npcs") return `/${section}/detalhe`
    if (section !== "campanhas" && section !== "campanhas-maddox") return null
    if (id === "convite") return `/${section}/convite`
    if (table) return `/${section}/mesa`
    if (!page) return `/${section}/lobby`
    if (page === "diario" || page === "preparacao" || page === "final" || page === "sessoes" || page === "entrevista") return `/${section}/${page}`
    return null
}

const PREPARATION = "/campanhas/preparacao"

const actions = {
    campanha_criada: "/campanhas",
    convite_aceito: "/campanhas/convite",
    cena_publicada: "/campanhas/mesa",
    mesa_rolagem_confirmada: "/campanhas/mesa",
    preparacao_mapa_usado: PREPARATION,
    preparacao_linha_usada: PREPARATION,
    preparacao_lista_usada: PREPARATION,
    preparacao_item_expandido: PREPARATION,
    preparacao_busca_feita: PREPARATION,
    preparacao_busca_vazia: PREPARATION,
    preparacao_entidade_aberta: PREPARATION,
    preparacao_mencao_aberta: PREPARATION,
    preparacao_rede_aberta: PREPARATION,
    preparacao_atlas_aberto: PREPARATION,
    preparacao_calendario_aberto: PREPARATION,
    preparacao_escudo_aberto: "/campanhas/mesa",
    preparacao_improviso_iniciado: "/campanhas/mesa",
    preparacao_cena_retomada: PREPARATION,
} as const
/** Uso da Preparação (DND-147), no máximo um de cada por visita: conte por `PreparationVisit.did`. */
export type PreparationAction = Extract<keyof typeof actions, `preparacao_${string}`>

interface Tracker {
    track: (payload: { website: string; hostname: string; url: string; name?: string }) => Promise<void>
}

let website: string | undefined

export function enableAnalytics(websiteId: string) {
    if (window.location.origin === "https://dndicas.com.br") website = websiteId
    return () => { website = undefined }
}

// O overload de objeto substitui o payload inteiro do Umami, inclusive title, referrer, id e data.
async function send(page: string, name?: keyof typeof actions) {
    if (!website) return
    try {
        const { umami } = window as Window & { umami?: Tracker }
        await umami?.track({ website, hostname: "dndicas.com.br", url: `https://dndicas.com.br${page}`, ...(name && { name }) })
    } catch {
        // Bloqueio de analytics não interfere na navegação nem na operação confirmada.
    }
}

export function trackCampaignAction(name: keyof typeof actions) {
    void send(actions[name], name)
}

export function trackPage(pathname: string, table: boolean) {
    const page = analyticsPage(pathname, table)
    if (page) void send(page)
}
