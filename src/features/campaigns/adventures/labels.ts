import { CAMPAIGN_FORMAT_LABELS, type CampaignFormat } from "../format/constants"
import { JOURNAL_ENTRY_KIND_LABELS } from "../journal/constants"
import { MATERIAL_KIND_LABELS } from "../materials/constants"
import type { PlanLevels } from "../plan/schema"
import { PLAN_KIND_LABELS } from "../plan/constants"
import { WORLD_KIND_PLURALS } from "../world/constants"
import { MISSING_FILES, type TextUse } from "./constants"
import type { TextDecision } from "./schema"
import type { CopyDto, CopySourceDto, CopyTextDto, MissingFileDto } from "./types"
import type { PickableType } from "./selection"

/** Textos da biblioteca de aventuras (DND-146). Módulo puro. */
export const ENTRY_GROUP_LABELS: Readonly<Record<string, string>> = { ...WORLD_KIND_PLURALS, chapter: "Capítulos do Diário", relation: "Relações", reference: "Referências" }

const TYPE_LABELS: Record<PickableType, string> = { node: "Item do plano", encounter: "Encontro", entry: "Registro", scene: "Cena da mesa", map: "Mapa", material: "Material", pregen: "Personagem preparado" }
export function itemKindLabel(type: PickableType, kind: string | null): string {
    const labels: Record<string, string> = type === "node" ? PLAN_KIND_LABELS : type === "entry" ? JOURNAL_ENTRY_KIND_LABELS : type === "material" ? MATERIAL_KIND_LABELS : {}
    return (kind && labels[kind]) || TYPE_LABELS[type]
}

const COUNTS: readonly (readonly [string, string, string])[] = [
    ["chapters", "capítulo", "capítulos"],
    ["sessions", "sessão", "sessões"],
    ["planScenes", "cena do plano", "cenas do plano"],
    ["planItems", "outro item do plano", "outros itens do plano"],
    ["encounters", "encontro", "encontros"],
    ["entries", "registro do Diário", "registros do Diário"],
    ["npcs", "ficha de NPC", "fichas de NPC"],
    ["scenes", "cena da mesa", "cenas da mesa"],
    ["maps", "mapa", "mapas"],
    ["materials", "material", "materiais"],
    ["media", "imagem", "imagens"],
    ["sounds", "som", "sons"],
    ["routes", "sessão com caminhos de duração", "sessões com caminhos de duração"],
    ["pregens", "personagem preparado", "personagens preparados"],
]
export const countTexts = (counts: Record<string, number>) => COUNTS.flatMap(([key, one, many]) => (counts[key] ? [`${counts[key].toLocaleString("pt-BR")} ${counts[key] === 1 ? one : many}`] : []))

export function sizeText(bytes: number): string {
    if (!bytes) return "Sem arquivos"
    const [value, unit] = bytes >= 1024 ** 3 ? [bytes / 1024 ** 3, "GB"] : bytes >= 1024 ** 2 ? [bytes / 1024 ** 2, "MB"] : [Math.max(1, bytes / 1024), "KB"]
    return `${value.toLocaleString("pt-BR", { maximumFractionDigits: value < 10 ? 1 : 0 })} ${unit}`
}
export const levelsText = ({ from, to }: PlanLevels) => (from === to ? `nível ${from}` : `níveis ${from} a ${to}`)
export const lostText = (lost: number) => `${lost === 1 ? "1 token ficou" : `${lost} tokens ficaram`} de fora: a posição de antes do jogo não foi guardada. Confira os mapas.`

/** As mesas que nasceram de uma aventura: de uma one-shot saem outras one-shots ou campanhas (DND-182). */
export const createdLabel = (format: CampaignFormat | null | undefined) => (format === "one_shot" ? "Mesas criadas" : "Campanhas criadas")
/** Como a origem aparece na lista de escolha. */
export const sourceLabel = ({ kind, format, status }: Pick<CopySourceDto, "kind" | "format" | "status">) => {
    const label = kind === "adventure" ? (format === "one_shot" ? "Aventura one-shot" : "Aventura") : CAMPAIGN_FORMAT_LABELS[format ?? "campaign"]
    return `${label}${status === "archived" ? " arquivada" : ""}`
}

export function copyTitle({ target, source }: CopyDto): string {
    if (target.kind === "adventure") return `Aventura “${target.name}”, a partir de “${source.name}”`
    if (target.kind === "campaign") return `${CAMPAIGN_FORMAT_LABELS[target.format ?? "campaign"]} “${target.name}”, a partir de “${source.name}”`
    return `De “${source.name}” para “${target.name}”`
}

export const missingText = ({ kind, title }: MissingFileDto) => (title ? `${MISSING_FILES[kind].label} “${title}”` : MISSING_FILES[kind].label)
export const unplacedText = (count: number) => (count === 1 ? "1 cena ou encontro ficou por preparar: perdeu o mapa ou a cena da mesa." : `${count} cenas e encontros ficaram por preparar: perderam o mapa ou a cena da mesa.`)

/** O que estava na tela quando o mestre confirmou a conferência: se mudar, ele confere de novo. */
export const printsOf = (texts: readonly CopyTextDto[]) => JSON.stringify(texts.map(({ key, print }) => [key, print]))
/** Sem outra decisão, o texto vai como está. */
export const decisionsOf = (texts: readonly CopyTextDto[], uses: ReadonlyMap<string, TextUse>): TextDecision[] => texts.map(({ key, print }) => ({ key, print, use: uses.get(key) ?? "keep" }))
