import { z } from "zod"
import { journalObjectId, relationFields, relationIdSchema } from "../journal/schema"

/** Escritas da rede (DND-139). A sessão vai pelo id que a leitura entregou; o servidor a troca pela origem gravada. */
const session = z.string().min(1).max(80)
const { since: _since, until: _until, ...fields } = relationFields

export const linkInputSchema = z.strictObject({ id: relationIdSchema, from: journalObjectId, to: journalObjectId, ...fields, since: session.nullish(), until: session.nullish() }).refine((value) => value.from !== value.to, { message: "Escolha duas entradas diferentes." })
export type LinkInput = z.input<typeof linkInputSchema>

/** Só o que vier muda. `since` e `until`: `null` apaga; ausente mantém. */
export const linkChangesSchema = z.strictObject({ ...fields, label: relationFields.label.unwrap().optional(), since: session.nullish(), until: session.nullish() }).refine((value) => Object.keys(value).length > 0, { message: "Nada para mudar." })
export type LinkChanges = z.input<typeof linkChangesSchema>

/** "Registrar mudança": o vínculo atual termina e outro começa na mesma sessão. `to` ausente: com a mesma entrada. */
export const linkTurnSchema = z.strictObject({ id: relationIdSchema, session, to: journalObjectId.optional(), ...fields })
export type LinkTurn = z.input<typeof linkTurnSchema>
