import { z } from "zod"
import { ARC_LIMITS } from "../arcs/constants"
import { CLOSING_LIMITS as L } from "./closing"

/** Corpo dos comandos do encerramento (DND-132). A revisão do encerramento vai em `If-Match` e a operação, em `X-Operation`. */
const ids = (id: z.ZodType<string>, max: number) => z.array(id).max(max).transform((list) => [...new Set(list)])

const fields = z.strictObject({
    summary: z.string().trim().max(L.summary, `O resumo pode ter até ${L.summary} caracteres.`),
    notes: ids(z.uuid(), L.notes),
    without: ids(z.uuid(), L.notes),
    shared: ids(z.string().regex(/^[a-f0-9]{24}$/i, "Nota inválida.").toLowerCase(), L.shared),
    finished: z.boolean().nullable(),
    /** Quanto tempo passou na história, em horas (DND-141). Nulo: não se sabe. Ausente: fica como está. */
    elapsed: z.number().int().min(1).max(ARC_LIMITS.hours).nullable().optional(),
    /** A revisão do tempo que o mestre via (`ClosingDto.elapsedRevision`): vai sempre com `elapsed`. */
    elapsedRevision: z.number().int().min(1).nullable().optional(),
})
export const closingSchema = fields.refine((value) => value.elapsed === undefined || value.elapsedRevision !== undefined, { path: ["elapsedRevision"], message: "Recarregue a página para informar quanto tempo passou." })
export type ClosingInput = z.infer<typeof closingSchema>

/** Sessão jogada sem o Escudo, ou em outro dia. `sessionId` nulo: não estava no plano. */
export const manualPlaySchema = z
    .strictObject({
        sessionId: z.uuid().nullable(),
        title: z.string().trim().max(L.title, `Use até ${L.title} caracteres no título.`).default(""),
        startedAt: z.number().int().positive(),
        endedAt: z.number().int().positive(),
        recordings: ids(z.uuid(), 20).default([]),
        summary: fields.shape.summary.default(""),
        finished: fields.shape.finished.default(null),
        elapsed: fields.shape.elapsed,
    })
    .refine((value) => value.sessionId !== null || value.title.length > 0, { path: ["title"], message: "Dê um título à sessão." })
    .refine((value) => value.endedAt >= value.startedAt, { path: ["endedAt"], message: "O fim da sessão precisa ser depois do começo." })
export type ManualPlayInput = z.infer<typeof manualPlaySchema>

export const planLinkSchema = z.strictObject({ sessionId: z.uuid().nullable() })
/** Encerrar sem preencher nada também vale: o mestre completa depois. */
export const playEndSchema = z.strictObject({ closing: closingSchema.optional() })
