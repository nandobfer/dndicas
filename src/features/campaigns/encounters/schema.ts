import { z } from "zod"
import { objectId } from "../scenes/schema"
import { point } from "../tokens/schema"
import { ALTERNATIVE_KINDS, AREA_KINDS, DIFFICULTIES, ENCOUNTER_LIMITS as L, INITIATIVES, OUTCOMES, SIDES, TERRAINS } from "./constants"

/** Contratos do plano do encontro (DND-137): o que a tela envia. */
const text = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
/** `<participante do Elenco>:<vaga>`: a vaga continua a mesma se a ficha for trocada. */
export const unitKey = z.string().regex(/^[a-f0-9-]{36}:\d{1,3}$/)
const extent = z.number().positive().max(1e8)

export const areaSchema = z.strictObject({
    id: z.uuid(),
    kind: z.enum(AREA_KINDS),
    name: text(L.name),
    note: text(L.text),
    /** Canto superior esquerdo, no espaço do mapa. */
    at: point,
    width: extent,
    height: extent,
})
export type Area = z.infer<typeof areaSchema>

export const waveSchema = z.strictObject({
    id: z.uuid(),
    name: text(L.name).min(1, "Dê um nome ao reforço."),
    /** O que faz o mestre chamar o reforço. É só um lembrete. */
    trigger: text(L.text),
    round: z.number().int().min(1).max(L.rounds).nullable(),
    entryId: z.uuid().nullable(),
})
export type WaveInput = z.infer<typeof waveSchema>

/** Só o nome é obrigatório: o que falta aparece na própria saída e não impede usá-la. */
export const alternativeSchema = z.strictObject({
    id: z.uuid(),
    kind: z.enum(ALTERNATIVE_KINDS),
    title: text(L.name).min(1, "Dê um nome à saída."),
    /** Quando oferecer. */
    condition: text(L.text),
    /** Como conduzir. */
    how: text(L.text),
    /** O que muda depois. */
    consequences: text(L.text),
    minutes: z.number().int().min(1).max(L.minutes).nullable(),
    /** Só no reforço opcional. */
    waveId: z.uuid().nullable(),
})
export type AlternativeInput = z.infer<typeof alternativeSchema>

const keys = z
    .array(unitKey)
    .min(1, "Escolha uma criatura.")
    .max(L.units)
    .refine((rows) => new Set(rows).size === rows.length, "A mesma criatura veio duas vezes.")
const unitPatch = z
    .strictObject({ out: z.boolean(), waveId: z.uuid().nullable(), side: z.enum(SIDES), hidden: z.boolean() })
    .partial()
    .refine((value) => Object.keys(value).length > 0, "Nada mudou.")

export const encounterCommandSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("settings"), target: z.enum(DIFFICULTIES).optional(), terrain: z.enum(TERRAINS).optional(), initiative: z.enum(INITIATIVES).optional() }),
    /** Troca a cena: as posições continuam guardadas e pedem nova conferência. */
    z.strictObject({ type: z.literal("scene"), sceneId: objectId.nullable() }),
    z.strictObject({ type: z.literal("party"), characterId: objectId, out: z.boolean() }),
    z.strictObject({ type: z.literal("units"), keys, patch: unitPatch }),
    /** A sugestão aceita: a dificuldade para a qual ela aponta e as criaturas que saem ou voltam, juntas. */
    z.strictObject({ type: z.literal("adjust"), target: z.enum(DIFFICULTIES), keys, out: z.boolean() }),
    z.strictObject({
        type: z.literal("positions"),
        items: z
            .array(z.strictObject({ key: z.union([unitKey, objectId]), position: point.nullable() }))
            .min(1)
            .max(L.units),
    }),
    /** O mestre olhou as posições depois que o mapa mudou. */
    z.strictObject({ type: z.literal("checked") }),
    z.strictObject({ type: z.literal("area"), area: areaSchema }),
    z.strictObject({ type: z.literal("area-remove"), id: z.uuid() }),
    z.strictObject({ type: z.literal("wave"), wave: waveSchema }),
    z.strictObject({ type: z.literal("wave-remove"), id: z.uuid() }),
    z.strictObject({ type: z.literal("alternative"), alternative: alternativeSchema }),
    /** Só o campo que mudou: dois campos salvos em seguida, ou em duas janelas, não se desfazem. */
    z.strictObject({ type: z.literal("alternative-edit"), id: z.uuid(), patch: alternativeSchema.omit({ id: true }).partial() }),
    z.strictObject({ type: z.literal("alternative-remove"), id: z.uuid() }),
])
export type EncounterCommand = z.infer<typeof encounterCommandSchema>

const operation = z.uuid()
/** Impressão do que a janela mostrou (`stamps`): o combate, a cena, quem entra, onde e os problemas. A confirmação só vale para isso. */
const seen = z.string().regex(/^[a-f0-9]{64}$/)
export const startSchema = z.strictObject({
    operation,
    seen,
    /** Com outro combate em curso, só entra nele se o mestre disser. */
    join: z.boolean(),
    /** O mestre viu os problemas de posição e quer iniciar assim mesmo. */
    accept: z.boolean(),
    /** Fichas que ficam fora do combate desta vez, embora entrem na cena. */
    benched: z.array(z.string().regex(/^(npc|character):[a-f0-9]{24}$/)).max(L.units + L.party),
})
export type StartInput = z.infer<typeof startSchema>
export const waveRunSchema = z.strictObject({ operation, seen, waveId: z.uuid(), accept: z.boolean(), /** A saída que levou a este pedido. */ alternativeId: z.uuid().optional() })
export type WaveRunInput = z.infer<typeof waveRunSchema>
export const revealSchema = z.strictObject({ operation, keys })
export type RevealInput = z.infer<typeof revealSchema>
export const outcomeSchema = z.strictObject({ outcome: z.strictObject({ kind: z.enum(OUTCOMES), note: text(L.text) }).nullable(), endCombat: z.boolean(), alternativeId: z.uuid().optional(), operation: operation.optional() }).refine((value) => value.outcome || !value.alternativeId, "Reabrir não usa uma saída.")
export type OutcomeInput = z.infer<typeof outcomeSchema>
/** Pedir ou parar a preparação com IA. Ao parar, a operação é a que a tela mostrava. */
export const draftSchema = z.strictObject({ operation })
