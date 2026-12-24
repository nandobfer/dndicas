import { z } from "zod"
import { objectId } from "../scenes/schema"
import { NOTE_KINDS, PLAY_LIMITS as L, SCENE_MARKS } from "./constants"

/** Corpo dos comandos da partida (DND-131). A revisão do item vai em `If-Match`, a do outro item que ele muda junto, no corpo, e a operação, em `X-Operation`. */
const revision = z.number().int().min(0).nullable()
const text = z.string().trim().min(1, "Escreva alguma coisa antes de registrar.").max(L.note, `O texto pode ter até ${L.note} caracteres.`)

export const playStartSchema = z.strictObject({ sessionId: z.uuid() })
/** Levar junto o mapa ligado à cena (DND-159): a cena da mesa, a versão e a seleção que a tela mostrava e, com um mapa “Só mestre”, o que o mestre confirmou. */
const activateSchema = z.strictObject({ scene: z.strictObject({ id: objectId, revision: z.number().int().min(1) }), tableVersion: z.number().int().min(0), tableSelection: z.number().int().min(0), confirmed: z.boolean().optional(), publication: z.string().max(5000).optional() })
export type PlayActivation = z.infer<typeof activateSchema>
export const currentSchema = z
    .strictObject({ sceneId: z.uuid().nullable(), sceneRevision: revision, activate: activateSchema.optional() })
    .refine((input) => !input.activate || input.sceneId !== null, "Escolha a cena que vai para a mesa.")
export const sceneMarkSchema = z.strictObject({ mark: z.enum(SCENE_MARKS).nullable(), currentRevision: revision })
export const clueSchema = z.strictObject({ found: z.boolean(), sceneId: z.uuid().nullable() })
export const noteAddSchema = z.strictObject({ id: z.uuid(), kind: z.enum(NOTE_KINDS), text, sceneId: z.uuid().nullable() })
export const noteEditSchema = z.strictObject({ kind: z.enum(NOTE_KINDS), text })
