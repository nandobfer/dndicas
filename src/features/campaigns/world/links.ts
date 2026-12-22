import { statusesOf, type JournalEntryStatus } from "../journal/constants"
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
}

export const PREPARATION_START: PreparationLocation = { area: PREPARATION_DEFAULT_AREA, kind: null, status: null, publication: null, q: "", record: null }

/** Lê `?area=&tipo=&situacao=&publicacao=&busca=&registro=`; valores desconhecidos são ignorados. */
export function parsePreparation(params: URLSearchParams): PreparationLocation {
    const area = params.get("area")
    const kind = params.get("tipo")
    const status = params.get("situacao")
    const publication = params.get("publicacao")
    const record = params.get("registro")
    const known = isWorldKind(kind) ? kind : null
    return {
        area: (PREPARATION_AREAS as readonly string[]).includes(area ?? "") ? (area as PreparationArea) : record ? "mundo" : PREPARATION_DEFAULT_AREA,
        kind: known,
        status: known && (statusesOf(known) as readonly string[]).includes(status ?? "") ? (status as JournalEntryStatus) : null,
        publication: (WORLD_PUBLICATIONS as readonly string[]).includes(publication ?? "") ? (publication as WorldPublication) : null,
        q: (params.get("busca") ?? "").slice(0, 100),
        record: record && /^[a-f0-9]{24}$/.test(record) ? record : null,
    }
}

export function preparationQuery(location: PreparationLocation): string {
    const params = new URLSearchParams()
    // Registro sem área abre o Mundo: com um registro guardado, a área padrão precisa ir escrita.
    if (location.area !== PREPARATION_DEFAULT_AREA || location.record) params.set("area", location.area)
    if (location.kind) params.set("tipo", location.kind)
    if (location.status) params.set("situacao", location.status)
    if (location.publication) params.set("publicacao", location.publication)
    if (location.q) params.set("busca", location.q)
    if (location.record) params.set("registro", location.record)
    return params.toString()
}

export function preparationHref(campaignId: string, location: Partial<PreparationLocation> = {}): string {
    const query = preparationQuery({ ...PREPARATION_START, ...location })
    return `${campaignRoutes.preparation(campaignId)}${query ? `?${query}` : ""}`
}
