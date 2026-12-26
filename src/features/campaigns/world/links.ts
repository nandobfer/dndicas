import { JOURNAL_VISIBILITY_MODES, statusesOf, type JournalEntryStatus, type JournalVisibilityMode } from "../journal/constants"
import { formatPlace, isMaterialId, parsePlace } from "../materials/references"
import { NETWORK_START, parseNetwork, writeNetwork, type NetworkSpot } from "../network/links"
import { campaignRoutes } from "../routes"
import type { RouteKey } from "../session-routes/constants"
import { isWorldKind, PREPARATION_AREAS, PREPARATION_DEFAULT_AREA, type PreparationArea, type WorldKind } from "./constants"

/** Onde o mestre está na preparação: vira a URL da página e a posição guardada para retomar. */
export interface PreparationLocation {
    area: PreparationArea
    kind: WorldKind | null
    status: JournalEntryStatus | null
    /** Filtro "Quem vê" do Mundo. */
    audience: JournalVisibilityMode | null
    q: string
    /** Registro aberto. */
    record: string | null
    /** Linha do tempo: item do plano aberto, entidade do filtro e o modo escolhido (sem escolha, vale a área disponível). */
    item: string | null
    entity: string | null
    view: TimelineViewMode | null
    /** Original, vivido e atual sobrepostos, e a divergência ou o fato aberto (DND-133). */
    compare: boolean
    divergence: string | null
    /** Ajustes da preparação abertos sobre a linha do tempo (DND-134): "sim" ou o item a que ir. */
    adjust: string | null
    /** Materiais: o aberto, a versão citada (sem ela, a atual), o lugar (`formatPlace`) e o termo pesquisado. */
    material: string | null
    version: number | null
    place: string | null
    term: string
    /** Estruturar: a aba da revisão e o item da proposta aberto (DND-128). */
    section: StructureSection | null
    proposal: string | null
    /** Histórico: a aba da revisão (DND-145). O item aberto também usa `proposal`. */
    history: HistorySection | null
    /** Capítulo cuja preparação está aberta sobre a linha do tempo, e a aba dela (DND-129). A parte aberta também usa `proposal`. */
    prep: string | null
    tab: ChapterTab | null
    /** Sessões: a que está com o roteiro aberto (DND-130). */
    script: string | null
    /** O elenco da mesa está aberto no lugar do roteiro dessa sessão (DND-135). */
    cast: boolean
    /** Aba "Nas cenas" do elenco (DND-157). */
    castScenes: boolean
    /** A conferência dessa sessão está aberta no lugar do roteiro (DND-138). */
    ready: boolean
    /** Os caminhos de duração dessa sessão, abertos no lugar do roteiro, e qual deles está à vista (DND-175). */
    routes: RouteKey | null
    /** Lista de lugares ou de encontros da sessão, no lugar do roteiro (one-shot, DND-174). */
    part: SessionPart | null
    /** Encontro do roteiro dessa sessão aberto para preparar (DND-137). */
    encounter: string | null
    /** Arcos e tempo: a visão aberta e o arco em detalhe (DND-141). */
    arcs: ArcsSection | null
    arc: string | null
    /** Simulação "E se…" sobre a tela atual (DND-143): "sim" ou o registro ou item do plano de que ela parte. */
    simulate: string | null
    /** O ponto a destacar no lugar aberto (`markOf`): o trecho do roteiro, o relógio, a data, o tempo, a rota ou a informação (DND-143). */
    mark: string | null
    /** Atlas: o lugar cujo mapa está aberto e o registro com o cartão aberto (DND-140). */
    atlas: string | null
    spot: string | null
    /** Rede: centro, vínculo, sessão, filtros e modo (DND-139). */
    network: NetworkSpot
    /** A linha do tempo foi aberta a partir da rede: o botão de voltar leva a ela. */
    fromNetwork: boolean
    /** O material foi aberto a partir da proposta ou do roteiro: o botão de voltar leva a ele. */
    fromProposal: boolean
    /** O mesmo, a partir do histórico. */
    fromHistory: boolean
}

/** O que pode ser destacado: a tela de destino usa a mesma marca em `data-mark`. */
export const MARK_KINDS = ["target", "clock", "date", "span", "journey", "knowledge"] as const
export type MarkKind = (typeof MARK_KINDS)[number]
export const markOf = (kind: MarkKind, id: string) => `${kind}:${id}`
const isMark = (value: string | null) => new RegExp(`^(?:${MARK_KINDS.join("|")}):[0-9a-z-]{1,40}$`).test(value ?? "")

const ROUTE_NAMES: Record<RouteKey, string> = { essential: "essencial", planned: "planejado", extended: "estendido" }
const routeNamed = (name: string | null) => (Object.keys(ROUTE_NAMES) as RouteKey[]).find((key) => ROUTE_NAMES[key] === name) ?? null

export const STRUCTURE_SECTIONS = ["historia", "linha", "elenco", "decisoes"] as const
export type StructureSection = (typeof STRUCTURE_SECTIONS)[number]

export const SESSION_PARTS = ["lugares", "encontros"] as const
export type SessionPart = (typeof SESSION_PARTS)[number]

export const ARCS_SECTIONS = ["arcos", "relogios", "calendario", "revisar"] as const
export type ArcsSection = (typeof ARCS_SECTIONS)[number]

export const HISTORY_SECTIONS = ["decisoes", "sessoes", "quem", "ponto"] as const
export type HistorySection = (typeof HISTORY_SECTIONS)[number]

export const CHAPTER_TABS = ["situacoes", "elenco", "sessoes", "impactos"] as const
export type ChapterTab = (typeof CHAPTER_TABS)[number]

export const TIMELINE_VIEWS = ["mapa", "linha", "lista"] as const
export type TimelineViewMode = (typeof TIMELINE_VIEWS)[number]

export const PREPARATION_START: PreparationLocation = { area: PREPARATION_DEFAULT_AREA, kind: null, status: null, audience: null, q: "", record: null, item: null, entity: null, view: null, compare: false, divergence: null, adjust: null, material: null, version: null, place: null, term: "", section: null, proposal: null, history: null, prep: null, tab: null, script: null, cast: false, castScenes: false, ready: false, part: null, routes: null, encounter: null, arcs: null, arc: null, simulate: null, mark: null, atlas: null, spot: null, network: NETWORK_START, fromNetwork: false, fromProposal: false, fromHistory: false }

/** Lê `?area=&tipo=&situacao=&quem=&busca=&registro=&item=&entidade=&visao=&comparar=&desvio=&ajustes=&material=&versao=&local=&termo=&aba=&proposta=&preparo=&roteiro=&elenco=&conferencia=&caminhos=&parte=&encontro=&arco=&simular=&marca=&lugar=&ponto=&volta=` e a posição da rede (`parseNetwork`); valores desconhecidos são ignorados. */
export function parsePreparation(params: URLSearchParams): PreparationLocation {
    const area = params.get("area")
    const kind = params.get("tipo")
    const status = params.get("situacao")
    const audience = params.get("quem")
    const record = params.get("registro")
    const item = params.get("item")
    const entity = params.get("entidade")
    const view = params.get("visao")
    const divergence = params.get("desvio")
    const adjust = params.get("ajustes")
    const known = isWorldKind(kind) ? kind : null
    const material = params.get("material")
    const version = params.get("versao")
    const place = parsePlace(params.get("local"))
    const section = params.get("aba")
    const proposal = params.get("proposta")
    const prep = params.get("preparo")
    const script = params.get("roteiro")
    const part = params.get("parte")
    const encounter = params.get("encontro")
    const written = script && /^[0-9a-f-]{36}$/.test(script) ? script : null
    const preparing = prep && /^[0-9a-f-]{36}$/.test(prep) ? prep : null
    const opened = isMaterialId(material) ? material : null
    const id = (name: string) => (/^[a-f0-9]{24}$/.test(params.get(name) ?? "") ? params.get(name) : null)
    const at: PreparationArea = (PREPARATION_AREAS as readonly string[]).includes(area ?? "") ? (area as PreparationArea) : record ? "mundo" : opened ? "materiais" : PREPARATION_DEFAULT_AREA
    const arc = params.get("arco")
    const simulate = params.get("simular")
    const past = at === "historico" || (at === "materiais" && !!opened && params.get("volta") === "historico")
    return {
        area: at,
        kind: known,
        status: known && (statusesOf(known) as readonly string[]).includes(status ?? "") ? (status as JournalEntryStatus) : null,
        audience: (JOURNAL_VISIBILITY_MODES as readonly string[]).includes(audience ?? "") ? (audience as JournalVisibilityMode) : null,
        q: (params.get("busca") ?? "").slice(0, 100),
        record: record && /^[a-f0-9]{24}$/.test(record) ? record : null,
        item: item && /^[0-9a-f-]{36}$/.test(item) ? item : null,
        entity: entity && /^[a-f0-9]{24}$/.test(entity) ? entity : null,
        view: (TIMELINE_VIEWS as readonly string[]).includes(view ?? "") ? (view as TimelineViewMode) : null,
        compare: params.get("comparar") === "sim",
        divergence: divergence && divergence.length <= 400 ? divergence : null,
        adjust: adjust && /^(?:sim|[0-9a-f-]{36})$/.test(adjust) ? adjust : null,
        material: opened,
        version: opened && /^[1-9]\d{0,4}$/.test(version ?? "") ? Number(version) : null,
        place: opened && place ? formatPlace(place) : null,
        term: (params.get("termo") ?? "").slice(0, 100),
        section: !preparing && !past && (STRUCTURE_SECTIONS as readonly string[]).includes(section ?? "") ? (section as StructureSection) : null,
        // Fichas usam o id da entrada que vão virar; o que é do plano, o id do item do plano.
        proposal: proposal && /^(?:[a-f0-9]{24}|[0-9a-f-]{36})$/.test(proposal) ? proposal : null,
        history: past && (HISTORY_SECTIONS as readonly string[]).includes(section ?? "") ? (section as HistorySection) : null,
        prep: preparing,
        // `aba` é a da tela aberta: os nomes das duas podem coincidir.
        tab: preparing && !past && (CHAPTER_TABS as readonly string[]).includes(section ?? "") ? (section as ChapterTab) : null,
        script: written,
        // Sem sessão no endereço, a central da one-shot abre a que vem a seguir.
        cast: ["mesa", "cenas"].includes(params.get("elenco") ?? ""),
        castScenes: params.get("elenco") === "cenas",
        ready: params.get("conferencia") === "sim",
        part: (SESSION_PARTS as readonly string[]).includes(part ?? "") ? (part as SessionPart) : null,
        routes: routeNamed(params.get("caminhos")),
        encounter: written && encounter && /^[0-9a-f-]{36}$/.test(encounter) ? encounter : null,
        arcs: at === "arcos-e-tempo" && (ARCS_SECTIONS as readonly string[]).includes(section ?? "") ? (section as ArcsSection) : null,
        arc: arc && /^[0-9a-f-]{36}$/.test(arc) ? arc : null,
        simulate: simulate && /^(?:sim|[a-f0-9]{24}|[0-9a-f-]{36})$/.test(simulate) ? simulate : null,
        mark: isMark(params.get("marca")) ? params.get("marca") : null,
        atlas: id("lugar"),
        spot: id("ponto"),
        network: parseNetwork(params),
        fromNetwork: at === "linha-do-tempo" && params.get("volta") === "rede",
        fromProposal: !!opened && params.get("volta") === "proposta",
        fromHistory: !!opened && params.get("volta") === "historico",
    }
}

export function preparationQuery(location: PreparationLocation): string {
    const params = new URLSearchParams()
    // Registro sem área abre o Mundo: com um registro guardado, a área padrão precisa ir escrita.
    if (location.area !== PREPARATION_DEFAULT_AREA || location.record || location.material) params.set("area", location.area)
    if (location.kind) params.set("tipo", location.kind)
    if (location.status) params.set("situacao", location.status)
    if (location.audience) params.set("quem", location.audience)
    if (location.q) params.set("busca", location.q)
    if (location.record) params.set("registro", location.record)
    if (location.item) params.set("item", location.item)
    if (location.entity) params.set("entidade", location.entity)
    if (location.view) params.set("visao", location.view)
    if (location.compare) params.set("comparar", "sim")
    if (location.divergence) params.set("desvio", location.divergence)
    if (location.adjust) params.set("ajustes", location.adjust)
    if (location.material) params.set("material", location.material)
    if (location.version) params.set("versao", String(location.version))
    if (location.place) params.set("local", location.place)
    if (location.term) params.set("termo", location.term)
    if (location.prep) params.set("preparo", location.prep)
    // Com uma fonte aberta a partir do histórico, a aba dele fica guardada para a volta.
    const past = location.area === "historico" || (location.area === "materiais" && location.fromHistory && !location.fromProposal && location.material !== null)
    const tab = past ? location.history : location.area === "arcos-e-tempo" ? location.arcs : location.prep ? location.tab : location.section
    if (tab) params.set("aba", tab)
    if (location.proposal) params.set("proposta", location.proposal)
    if (location.script) params.set("roteiro", location.script)
    if (location.cast) params.set("elenco", location.castScenes ? "cenas" : "mesa")
    if (location.ready) params.set("conferencia", "sim")
    if (location.part) params.set("parte", location.part)
    if (location.routes) params.set("caminhos", ROUTE_NAMES[location.routes])
    if (location.script && location.encounter) params.set("encontro", location.encounter)
    if (location.arc) params.set("arco", location.arc)
    if (location.simulate) params.set("simular", location.simulate)
    if (location.mark) params.set("marca", location.mark)
    if (location.atlas) params.set("lugar", location.atlas)
    if (location.spot) params.set("ponto", location.spot)
    writeNetwork(params, location.network)
    if (location.fromNetwork && location.area === "linha-do-tempo") params.set("volta", "rede")
    else if (location.fromProposal && location.material) params.set("volta", "proposta")
    else if (location.fromHistory && location.material) params.set("volta", "historico")
    return params.toString()
}

export function preparationHref(campaignId: string, location: Partial<PreparationLocation> = {}): string {
    const query = preparationQuery({ ...PREPARATION_START, ...location })
    return `${campaignRoutes.preparation(campaignId)}${query ? `?${query}` : ""}`
}
