import { COPY_LIMITS } from "../adventures/constants"
import { IMAGE_FAILURES, type ImageFailure } from "../cast/constants"
import { STRUCTURE_FAILURES, type StructureFailure } from "../structure/constants"

/** Personagens preparados escritos pela IA (DND-170). */

export const PREGEN_LIMITS = {
    /** Personagens por pedido: o mesmo teto do grupo previsto. */
    count: COPY_LIMITS.party,
    level: 20,
    idea: 2000,
    memberIdea: 500,
    guidance: 1000,
    /** Cada campo do guia. */
    text: 4000,
    /** Vezes que uma ficha recusada volta à IA com os motivos. */
    corrections: 2,
    /** Lotes do mesmo mestre andando juntos nesta campanha. */
    running: 3,
} as const

/** O que é feito para cada personagem, nesta ordem. */
export const PREGEN_PARTS = ["sheet", "story", "guide", "portrait"] as const
export type PregenPart = (typeof PREGEN_PARTS)[number]
export const PREGEN_PART_LABELS: Record<PregenPart, string> = { sheet: "Ficha", story: "História", guide: "Guia", portrait: "Retrato" }
/** De que parte cada uma depende. */
export const PREGEN_NEEDS: Record<PregenPart, PregenPart | null> = { sheet: null, story: "sheet", guide: "sheet", portrait: "story" }

/** `waiting`: espera outra parte. `skipped`: o mestre não pediu. `stopped`: ele mandou parar. */
export const PREGEN_STATES = ["waiting", "queued", "running", "ready", "failed", "stopped", "skipped"] as const
export type PregenState = (typeof PREGEN_STATES)[number]
export const PREGEN_STATE_LABELS: Record<PregenState, string> = { waiting: "Aguardando", queued: "Na fila", running: "Criando", ready: "Pronto", failed: "Com pendência", stopped: "Parado", skipped: "Não pedido" }
export const isPending = (state: PregenState) => state === "waiting" || state === "queued" || state === "running"

/** `choices`: a IA não chegou a escolhas válidas no catálogo. `changed`: o mestre mexeu nesta parte enquanto a IA escrevia. */
export type PregenFailure = StructureFailure | ImageFailure | "choices" | "changed"
export const pregenFailureText = (part: PregenPart, code: PregenFailure | null): string => {
    if (!code) return ""
    if (code === "choices") return "As escolhas da IA não passaram pelas regras do catálogo. Refaça a ficha e, se quiser, diga o que mudar."
    if (code === "changed") return "Você mudou esta parte enquanto a IA escrevia. O seu texto ficou; refaça só se quiser trocá-lo."
    if (code === "access") return "A criação parou porque a campanha foi arquivada ou o acesso mudou."
    if (part === "portrait" && code in IMAGE_FAILURES) return IMAGE_FAILURES[code as ImageFailure]
    return STRUCTURE_FAILURES[code as StructureFailure] ?? "Não foi possível concluir. Tente de novo."
}

export const PREGEN_ROLES = ["defender", "striker", "support", "controller", "explorer", "face"] as const
export type PregenRole = (typeof PREGEN_ROLES)[number]
export const PREGEN_ROLE_LABELS: Record<PregenRole, string> = { defender: "Defesa", striker: "Dano", support: "Suporte", controller: "Controle", explorer: "Exploração", face: "Interação" }
