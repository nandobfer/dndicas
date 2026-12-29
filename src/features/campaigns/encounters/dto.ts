import type { GroupExperience } from "../format/constants"
import type { PlannedParty } from "../format/view"
import type { Dimensions, Grid } from "../maps/schema"
import type { PrepContentOf } from "../session-prep/schema"
import type { OutcomeKind } from "./constants"
import type { FightClock, Range } from "./duration"
import type { Issue } from "./placement"
import type { Alternative, EncounterPlan, EnteredLine, Hero, RunResult, Unit, UsedAlternative, Wave } from "./types"

/** O que a tela do mestre recebe do encontro (DND-137). Jogador nunca lê isto. */
export interface EncounterSceneDto extends Dimensions {
    id: string
    name: string
    grid: Grid
    image: string
    thumbnail?: string
    /** Está na mesa agora. */
    live: boolean
    /** O mapa mudou depois que as posições foram marcadas. */
    stale: boolean
}
export interface EncounterDto extends Pick<EncounterPlan, "target" | "terrain" | "initiative" | "areas"> {
    campaignId: string
    sessionId: string
    blockId: string
    revision: number
    canEdit: boolean
    /** Cena do roteiro em que o encontro está. */
    place: { id: string; title: string } | null
    /** Como o roteiro escreveu: só leitura aqui. */
    script: PrepContentOf<"encounter">
    units: Unit[]
    heroes: Hero[]
    /** Grupo previsto pelo mestre: vale para a dificuldade enquanto não há personagens (DND-146). */
    expected?: PlannedParty | null
    waves: (Omit<Wave, "appliedAt"> & { appliedAt: string | null })[]
    scene: EncounterSceneDto | null
    /** A cena escolhida foi excluída. */
    lost: boolean
    scenes: { id: string; name: string; linked: boolean; open: boolean }[]
    issues: Issue[]
    /** Problemas de posição que cada pedido vai encontrar; o mestre pode seguir assim mesmo. */
    problems: { start: Issue[]; waves: Record<string, Issue[]> }
    /** O que cada confirmação mostra, em uma impressão: o pedido a devolve, e o servidor recusa se algo mudou. */
    stamps: { start: string; waves: Record<string, string> }
    /** `mine`: este encontro está no combate aberto. `ends`: foi ele que o abriu e está sozinho nele, então pode encerrá-lo. */
    combat: { status: "preparing" | "running" | "ended"; mine: boolean; ends: boolean; round: number; /** Quem deste encontro está na iniciativa agora (`npc:<id>` ou `character:<id>`). */ fighters: string[]; /** Por qual linha do roteiro cada ficha entrou nela; sem quem o mestre pôs à mão. */ lines: EnteredLine[] }
    started: string | null
    /** Duração estimada no início, em minutos. Nula: não havia como estimar ou o encontro não começou. */
    estimate: Range | null
    outcome: { kind: OutcomeKind; note: string; at: string; alternative: UsedAlternative | null } | null
    /** Saídas preparadas (DND-177). */
    alternatives: Alternative[]
    /** Experiência do grupo prevista na campanha. */
    experience: GroupExperience | null
    /** As horas da luta em andamento. Nulo: ela não está correndo ou não é deste encontro. */
    clock: FightClock | null
    /** A preparação das saídas com IA. */
    draft: { generating: boolean; /** Para parar só a que a tela mostra. */ operation: string | null; failure: string | null }
}
export type EncounterRunDto = { result: RunResult; encounter: EncounterDto }
