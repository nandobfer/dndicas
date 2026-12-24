import { z } from "zod"
import { COHERENCE_LIMITS as L } from "./constants"

/** O que a tela envia para a verificação e a simulação (DND-143). */
const uuid = z.uuid()
const objectId = z.string().regex(/^[a-f0-9]{24}$/)
const stamp = z.string().min(1).max(40)
const key = z.string().min(1).max(200)
const note = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
const revision = z.number().int().min(0)

export const hypothesisSchema = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("being"), entryId: objectId, status: z.enum(["alive", "dead", "missing"]) }),
    z.strictObject({ type: z.literal("item"), entryId: objectId, holderId: objectId.nullable() }),
    z.strictObject({ type: z.literal("scene"), nodeId: uuid, outcome: z.enum(["happened", "skipped"]) }),
    z.strictObject({ type: z.literal("path"), from: uuid, to: uuid }),
    z.strictObject({ type: z.literal("bond"), entryId: objectId, relation: z.string().min(1).max(120) }),
    z.strictObject({ type: z.literal("time"), hours: z.number().int().min(1, "Diga quanto tempo passa.").max(L.hours, "Use até 10 anos.") }),
])

/** Ignorar guarda o porquê: a decisão vale para as evidências que a tela mostrava. `ignore: false` reabre. */
export const decisionSchema = z.discriminatedUnion("ignore", [
    z.strictObject({ ignore: z.literal(true), key, stamp, revision, reason: note(L.reason).min(3, "Conte por que isto não é um problema.") }),
    z.strictObject({ ignore: z.literal(false), key, revision }),
])
export type DecisionInput = z.infer<typeof decisionSchema>

/** Sem `key`, verifica tudo. Com ele, só o achado e os que têm a mesma causa ou os mesmos itens. */
export const checkSchema = z.strictObject({ key: key.optional() })
export type CheckInput = z.infer<typeof checkSchema>

/** `stamp`: a versão que o mestre leu ao abrir o pedido. `text`: o ajuste que o mestre confirma. Vindo da simulação, é só ele que segue; a hipótese, nunca. */
export const forwardSchema = z.strictObject({
    id: uuid,
    from: z.discriminatedUnion("type", [z.strictObject({ type: z.literal("finding"), key, stamp }), z.strictObject({ type: z.literal("impact"), id: key, stamp, revision })]),
    targets: z.array(uuid).min(1, "Escolha o que ajustar.").max(L.targets),
    text: note(L.text).min(3, "Diga o que deve mudar."),
})
export type ForwardInput = z.infer<typeof forwardSchema>

export const simulationSchema = z.strictObject({ hypothesis: hypothesisSchema, context: note(L.context).default("") })
export type SimulationInput = z.infer<typeof simulationSchema>
