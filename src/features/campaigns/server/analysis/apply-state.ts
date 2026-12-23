import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { ItemDoc } from "../../models/session-analysis"
import type { JournalStateFields } from "../../models/journal"
import { setStateField, stateChanged, stateRevision } from "../journal/state"
import type { JournalViewer } from "../journal/visibility"
import { effective } from "./dto"
import type { Done } from "./entry-fields"
import type { ApplyContext } from "./proposals"

/** Situação atual (DND-132): cada campo aprovado vale na hora para o grupo. O rascunho dos outros campos continua só do mestre. */
export type StateContext = ApplyContext & { state?: number }

export async function applyState(viewer: JournalViewer, session: ClientSession, item: ItemDoc, context: StateContext, seen: number): Promise<{ set: Partial<ItemDoc>; done: Done }> {
    // A primeira do pedido confere o que o mestre viu; as seguintes partem dela.
    if (context.state === undefined && (context.state = await stateRevision(viewer.campaignId, session)) !== seen) throw new DomainError(409, "A situação atual mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")
    if (context.later.states.has(item.section)) throw new DomainError(409, "Uma sessão posterior já mudou este campo. Edite a situação atual no diário, se for o caso.", "LATER_SESSION")
    const after = String(effective(item).text ?? "")
    const before = await setStateField(viewer, session, item.section as keyof JournalStateFields, () => ({ draft: after, published: after }))
    return { set: { stated: { before: item.stated?.before ?? before.draft, after, published: item.stated ? item.stated.published : before.published } }, done: () => stateChanged(viewer) }
}

/** Volta o campo ao que era, só onde ele ainda diz o que esta revisão escreveu. */
export async function withdrawState(viewer: JournalViewer, session: ClientSession, { stated, section }: ItemDoc): Promise<Done[]> {
    if (!stated) return []
    await setStateField(viewer, session, section as keyof JournalStateFields, (now) => ({ draft: now.draft === stated.after ? stated.before : now.draft, published: now.published === stated.after ? (stated.published ?? "") : (now.published ?? "") }))
    return [() => stateChanged(viewer)]
}
