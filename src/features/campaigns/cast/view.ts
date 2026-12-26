import type { CastMemberDto, CastSpentDto } from "./dto"

/** Como a tela lê um participante. Módulo puro. */
export type CastStatus = "choice" | "working" | "failed" | "todo" | "decide" | "ready" | "gone"
export const CAST_STATUS_LABELS: Record<CastStatus, string> = { choice: "Precisa de escolha", working: "Preparando", failed: "Falhou", todo: "A preparar", decide: "Precisa de decisão", ready: "Pronto", gone: "Fora do roteiro" }

export function castStatus(member: Pick<CastMemberDto, "listed" | "busy" | "sheet" | "image" | "sheets" | "issues">): CastStatus {
    if (member.busy) return "working"
    if (!member.listed) return "gone"
    if (!member.sheet.choice) return "choice"
    if (member.sheet.state === "failed" || member.image.state === "failed") return "failed"
    if (member.sheets.some((sheet) => sheet.state === "pending")) return "todo"
    return member.issues.length ? "decide" : "ready"
}
/** Do que mais pede atenção ao que já está pronto. */
export const CAST_ATTENTION: readonly CastStatus[] = ["choice", "decide", "failed", "working", "todo", "ready"]
/** Está pronta e pode ser usada; conferir é escolha do mestre. */
export const optionalReview = (member: Pick<CastMemberDto, "review" | "warnings" | "suggestion">) => member.review || member.warnings.length > 0 || member.suggestion.length > 0
/** Quem uma ação em lote pode preparar. */
export const canPrepare = (member: CastMemberDto) => member.listed && !member.busy && member.sheet.choice !== null
export const canPlace = (member: CastMemberDto) => !member.busy && member.sheets.some((sheet) => sheet.state === "ready")
export const isLinked = (member: CastMemberDto) => member.sheet.choice?.kind === "linked"
export const hasOwnSheets = (member: CastMemberDto) => !isLinked(member) && member.sheets.some((sheet) => sheet.state === "ready")

/** Soma das tentativas de cada etapa. O que não tem custo conhecido fica contado à parte. */
export const spentByStage = (spent: readonly CastSpentDto[]) =>
    (["sheet", "image"] as const).flatMap((stage) => {
        const tries = spent.filter((row) => row.stage === stage)
        if (!tries.length) return []
        const known = tries.flatMap((row) => row.usd ?? [])
        return [{ stage, tries, usd: known.length ? known.reduce((sum, usd) => sum + usd, 0) : null, unknown: tries.reduce((sum, row) => sum + row.unknown, 0) }]
    })

const FIELDS: Record<string, string> = {
    description: "Descrição", type: "Tipo", size: "Tamanho", alignment: "Tendência", armorClass: "Classe de armadura", initiative: "Iniciativa", hitPointsFormula: "Fórmula de PV", speed: "Deslocamento", flySpeed: "Voo", swimSpeed: "Natação", climbSpeed: "Escalada",
    attributes: "Atributos", savingThrows: "Salvaguardas", skills: "Perícias", senses: "Sentidos", languages: "Idiomas", challengeRating: "Nível de desafio", damageVulnerabilities: "Vulnerabilidades", damageResistances: "Resistências", damageImmunities: "Imunidades a dano", conditionImmunities: "Imunidades a condições",
    traits: "Habilidade", actions: "Ação", bonusActions: "Ação bônus", reactions: "Reação", legendaryActions: "Ação lendária", lairActions: "Ação de covil", regionalEffects: "Efeito regional", sensesAndLanguages: "Sentidos e idiomas",
}
export const fieldLabel = (field: string) => FIELDS[field] ?? "Outros dados"
