import { statusesOf, type JournalEntryStatus } from "../journal/constants"
import { formatPlace, isMaterialId, parsePlace } from "../materials/references"
import { campaignRoutes } from "../routes"
import { isWorldKind, PREPARATION_AREAS, PREPARATION_DEFAULT_AREA, WORLD_PUBLICATIONS, type PreparationArea, type WorldKind, type WorldPublication } from "./constants"

/** Onde o mestre está na preparação: vira a URL da página e a posição guardada para retomar. */
export interface PreparationLocation {
    area: PreparationArea
    kind: WorldKind | null
    status: JournalEntryStatus | null
    publication: WorldPublication | null
    q: string
    /** Registro aberto. */
    record: string | null
    /** Linha do tempo: item do plano aberto, entidade do filtro e o modo escolhido (sem escolha, vale a área disponível). */
    item: string | null
    entity: string | null
    view: TimelineViewMode | null
    /** Materiais: o aberto, a versão citada (sem ela, a atual), o lugar (`formatPlace`) e o termo pesquisado. */
    material: string | null
    version: number | null
    place: string | null
    term: string
}

export const TIMELINE_VIEWS = ["mapa", "linha", "lista"] as const
export type TimelineViewMode = (typeof TIMELINE_VIEWS)[number]

export const PREPARATION_START: PreparationLocation = { area: PREPARATION_DEFAULT_AREA, kind: null, status: null, publication: null, q: "", record: null, item: null, entity: null, view: null, material: null, version: null, place: null, term: "" }

/** Lê `?area=&tipo=&situacao=&publicacao=&busca=&registro=&item=&entidade=&visao=&material=&versao=&local=&termo=`; valores desconhecidos são ignorados. */
export function parsePreparation(params: URLSearchParams): PreparationLocation {
    const area = params.get("area")
    const kind = params.get("tipo")
    const status = params.get("situacao")
    const publication = params.get("publicacao")
    const record = params.get("registro")
    const item = params.get("item")
    const entity = params.get("entidade")
    const view = params.get("visao")
    const known = isWorldKind(kind) ? kind : null
    const material = params.get("material")
    const version = params.get("versao")
    const place = parsePlace(params.get("local"))
    const opened = isMaterialId(material) ? material : null
    return {
        area: (PREPARATION_AREAS as readonly string[]).includes(area ?? "") ? (area as PreparationArea) : record ? "mundo" : opened ? "materiais" : PREPARATION_DEFAULT_AREA,
        kind: known,
        status: known && (statusesOf(known) as readonly string[]).includes(status ?? "") ? (status as JournalEntryStatus) : null,
        publication: (WORLD_PUBLICATIONS as readonly string[]).includes(publication ?? "") ? (publication as WorldPublication) : null,
        q: (params.get("busca") ?? "").slice(0, 100),
        record: record && /^[a-f0-9]{24}$/.test(record) ? record : null,
        item: item && /^[0-9a-f-]{36}$/.test(item) ? item : null,
        entity: entity && /^[a-f0-9]{24}$/.test(entity) ? entity : null,
        view: (TIMELINE_VIEWS as readonly string[]).includes(view ?? "") ? (view as TimelineViewMode) : null,
        material: opened,
        version: opened && /^[1-9]\d{0,4}$/.test(version ?? "") ? Number(version) : null,
        place: opened && place ? formatPlace(place) : null,
        term: (params.get("termo") ?? "").slice(0, 100),
    }
}

export function preparationQuery(location: PreparationLocation): string {
    const params = new URLSearchParams()
    // Registro sem área abre o Mundo: com um registro guardado, a área padrão precisa ir escrita.
    if (location.area !== PREPARATION_DEFAULT_AREA || location.record || location.material) params.set("area", location.area)
    if (location.kind) params.set("tipo", location.kind)
    if (location.status) params.set("situacao", location.status)
    if (location.publication) params.set("publicacao", location.publication)
    if (location.q) params.set("busca", location.q)
    if (location.record) params.set("registro", location.record)
    if (location.item) params.set("item", location.item)
    if (location.entity) params.set("entidade", location.entity)
    if (location.view) params.set("visao", location.view)
    if (location.material) params.set("material", location.material)
    if (location.version) params.set("versao", String(location.version))
    if (location.place) params.set("local", location.place)
    if (location.term) params.set("termo", location.term)
    return params.toString()
}

export function preparationHref(campaignId: string, location: Partial<PreparationLocation> = {}): string {
    const query = preparationQuery({ ...PREPARATION_START, ...location })
    return `${campaignRoutes.preparation(campaignId)}${query ? `?${query}` : ""}`
}
