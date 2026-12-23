import { z } from "zod"
import { NOTE_KINDS, PLAY_LIMITS as L, SCENE_MARKS } from "./constants"

/** Corpo dos comandos da partida (DND-131). A revisão do item vai em `If-Match` e a operação, em `X-Operation`. */
const text = z.string().trim().min(1, "Escreva alguma coisa antes de registrar.").max(L.note, `O texto pode ter até ${L.note} caracteres.`)

export const playStartSchema = z.strictObject({ sessionId: z.uuid() })
export const currentSchema = z.strictObject({ sceneId: z.uuid().nullable() })
export const sceneMarkSchema = z.strictObject({ mark: z.enum(SCENE_MARKS).nullable() })
export const clueSchema = z.strictObject({ found: z.boolean(), sceneId: z.uuid().nullable() })
export const noteAddSchema = z.strictObject({ id: z.uuid(), kind: z.enum(NOTE_KINDS), text, sceneId: z.uuid().nullable() })
export const noteEditSchema = z.strictObject({ kind: z.enum(NOTE_KINDS), text })
