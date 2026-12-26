import mongoose from "mongoose"
import type { CopyFailure, CopyStage, CopyState, MissingKind } from "../adventures/constants"
import type { CopiedCollection } from "../adventures/registry"
import type { PlanContent, PlanNode } from "../plan/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { CastMemberDoc } from "./cast"
import type { CopyRequest } from "../adventures/schema"
import type { CopyTextDto } from "../adventures/types"

/**
 * Cópia de preparação entre campanhas (DND-146). A própria cópia é o item da fila: enquanto não conclui, tudo o que ela separou fica em
 * `campaign_copy_docs`, e nada aparece no destino.
 */
export type CopyDoc = {
    _id: string
    instance: string
    ownerId: string
    /** `X-Operation` do pedido: repetir devolve a mesma cópia. */
    operation: string
    sourceId: string
    targetId: string
    request: CopyRequest
    state: CopyState
    stage: CopyStage
    failure?: CopyFailure
    /** O que completa a mensagem da falha, com nomes de itens do plano: só para o mestre, nunca em log ou auditoria. */
    detail?: string
    progress: { done: number; total: number }
    /** Só contagens: nenhum nome da origem fica aqui. */
    counts: Record<string, number>
    bytes: number
    /** O que já estava no destino quando a origem foi separada: se mudar até a conclusão, a cópia separa de novo. */
    reused?: { collection: CopiedCollection; id: string }[]
    /** Quem do elenco do destino passa a aparecer também nos trechos trazidos. */
    joined?: { memberId: string; places: CastMemberDoc["places"] }[]
    /** Plano que entra no destino, já com os ids dele. `impossible`: do que entra ou é completado, o que já nunca acontecia no plano inteiro da origem; uma cópia separada antes de ele existir não o tem. */
    plan?: { content: PlanContent; pacing: unknown; houseRules: string; origins: PlanOrigin[]; fills: PlanFill[]; impossible?: string[] }
    /** Capa da campanha nova. */
    cover?: { key: string; url: string } | null
    /** Sobe quando a cópia manda apagar arquivos: o que for copiado depois ganha outra chave, e uma exclusão atrasada não o alcança. */
    fileRound?: number
    /** Arquivos que pararam a cópia, à espera do mestre (DND-179). Os nomes são só para ele, como em `detail`. */
    missing?: MissingFile[]
    /** Arquivos sem os quais o mestre mandou seguir: a separação os deixa de fora. */
    absent?: MissingFile[]
    /** Cenas do plano e encontros que entram sem a cena da mesa ou o mapa. */
    unplaced?: number
    /** O que ainda fala do primeiro grupo no que vai, com os ids do destino. */
    group?: GroupTrail
    /** Guardou no destino o que ainda fala do primeiro grupo. Ausente nas cópias de antes da DND-179: ali, isso é lido na origem (`past.ts`). */
    traced?: true
    /** Revisão do plano da origem e quando ela foi lida. */
    from?: { revision: number; at: number }
    /** Jogar novamente: quanto da versão escolhida vai, e se o desfecho já foi contado. Só para a coleta. */
    replay?: { taken: number; left: number }
    outcome?: true
    /** Tokens que ficaram de fora porque a posição de antes do jogo se perdeu. */
    lost?: number
    /** Terminou, e ainda há o que apagar: o que ela separou e, se não concluiu, o que já tinha gravado. */
    dirty?: boolean
    revision: number
    attempts: number
    next: number
    claim?: string
    until?: number
    createdAt: number
    updatedAt: number
    finishedAt?: number
    /** Só para a coleta (DND-147). Tentar de novo a apaga: é outra medição. */
    metered?: Metered
}

/** O que conferir antes de jogar de novo: nomes citados e textos que mudaram com o jogo, apontavam para alguém do grupo ou não têm como ser conferidos. `key`: a de `CopyTextDto`. */
export type GroupTrail = { names: string[]; marks: { key: string; reason: CopyTextDto["reason"] }[] }
/** `key`: a chave na origem. */
export type MissingFile = { key: string; kind: MissingKind; title: string }
/** `requires`: os pré-requisitos, com os ids do destino, que um item parcial trouxe. Os outros ainda faltam, e não foi o mestre quem os tirou. */
export type PlanOrigin = { itemId: string; identity: string; partial?: true; requires?: string[] }
/** Item do plano que só tinha vindo como lugar de outro e agora recebe o que falta. `whole`: a origem o tem por inteiro. */
export type PlanFill = { node: PlanNode; whole: boolean }

/** Documento já limpo e com os ids do destino, à espera da conclusão, ou arquivo a copiar. */
export type CopyPieceDoc = {
    /** `<cópia>:<coleção ou "file">:<id no destino>`. */
    _id: string
    copyId: string
    order: number
} & (
    /** `from`: o id na origem. `identity`: o do item na primeira campanha em que existiu. */
    | { type: "doc"; collection: CopiedCollection; doc: Record<string, unknown>; from: string; identity: string | null }
    | { type: "file"; from: string; to: string; done: boolean; /** O que ele é. Ausente numa cópia separada antes da DND-179. */ kind?: MissingKind; title?: string; /** Não existe mais na origem. */ gone?: true; /** Entregue à limpeza: esta chave não volta a ser usada. */ dropped?: true }
)

/** De onde veio cada item da campanha. Atravessa a aventura: trazer outro capítulo depois reaproveita quem já veio. */
export type CopyOriginDoc = {
    /** `<campanha>:<id de origem>`. */
    _id: string
    campaignId: string
    /** Id do item na primeira campanha em que ele existiu. */
    origin: string
    /** Id do item nesta campanha. */
    itemId: string
    collection: string
    copyId: string
    /** Item do plano que veio só para dar lugar a outro, sem o que está escrito nele: uma cópia dele inteiro ainda o completa. */
    partial?: true
    /** De quais itens ele já chegou dependendo, enquanto é parcial. */
    requires?: string[]
}

/**
 * O que a preparação de uma campanha ou aventura ainda guarda do grupo que a jogou (DND-179). As fichas e as partidas não vão na cópia: sem
 * isto, jogar de novo a partir dela não teria como apontar esses textos. Só o servidor lê.
 */
export type CopyGroupDoc = GroupTrail & { /** A própria campanha. */ _id: string; campaignId: string }

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const copies = () => collection<CopyDoc>("campaign_copies"),
    copyPieces = () => collection<CopyPieceDoc>("campaign_copy_docs"),
    copyOrigins = () => collection<CopyOriginDoc>("campaign_copy_origins"),
    copyGroups = () => collection<CopyGroupDoc>("campaign_copy_groups")

export async function adventureIndexes() {
    await Promise.all([
        copies().createIndex({ ownerId: 1, operation: 1 }, { unique: true }),
        copies().createIndex({ instance: 1, state: 1, next: 1 }),
        copies().createIndex({ ownerId: 1, updatedAt: -1 }),
        copies().createIndex({ targetId: 1, state: 1 }),
        copies().createIndex({ sourceId: 1, state: 1 }),
        copyPieces().createIndex({ copyId: 1, type: 1, order: 1 }),
        copyOrigins().createIndex({ campaignId: 1, origin: 1 }, { unique: true }),
        copyOrigins().createIndex({ campaignId: 1, itemId: 1 }),
    ])
}
