import { briefPatchSchema, holderBriefSchema, masterBriefSchema, publicBriefSchema } from "../pregens/schema"
import type { PregenBrief } from "../pregens/types"
import { type Context, forbidden, invalid } from "./preparation"
import type { SheetDoc } from "./sheet-aggregate"

/** Os três blocos que acompanham a ficha (DND-170), montados campo a campo para quem lê. */
export function briefFor(brief: PregenBrief | null | undefined, reader: "public" | "holder" | "master"): PregenBrief | null {
    if (!brief) return null
    const out: PregenBrief = {}
    if (brief.public) out.public = publicBriefSchema.parse(brief.public)
    if (reader !== "public" && brief.holder) out.holder = holderBriefSchema.parse(brief.holder)
    if (reader === "master" && brief.master) out.master = masterBriefSchema.parse(brief.master)
    return Object.keys(out).length ? out : null
}

/** O que a cópia de quem escolheu leva. O bloco do mestre fica no banco. */
export const copyBrief = (brief: PregenBrief | null | undefined) => briefFor(brief, "holder") ?? undefined

/** Só o mestre edita. A cópia em jogo não tem bloco do mestre para receber. */
export function editBrief(doc: SheetDoc, ctx: Context, withMaster: boolean) {
    if (!ctx.owner) throw forbidden()
    if (ctx.req.method !== "PATCH") throw invalid()
    const patch = briefPatchSchema.parse(ctx.body)
    if (patch.master && !withMaster) throw invalid()
    doc.brief = { ...doc.brief, ...patch }
    doc.markModified("brief")
    return { data: undefined, source: "set" as const, recordId: undefined, previous: undefined }
}
