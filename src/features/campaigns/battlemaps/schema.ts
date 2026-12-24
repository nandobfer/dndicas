import { z } from "zod"
import { graph, type Graph, type Segment } from "../barriers/schema"
import { objectId } from "../scenes/schema"
import type { Grid, Dimensions } from "../maps/schema"
import { DEFAULT_ENVIRONMENT, environment } from "./environment"
import type { Plan } from "./plan-v2"
import type { Problem } from "./problems"

const label = z.string().trim().min(1).max(120),
    side = z.int().min(2).max(120)
export const setup = z.strictObject({
    name: label,
    description: z.string().trim().min(1).max(4000),
    style: z.string().max(800),
    /** Ausente em rascunhos anteriores ao DND-154: valem as regras de interior. */
    environment: environment.optional(),
    controlled: z.boolean().optional(),
    columns: side,
    rows: side,
    distance: z.number().positive().max(1e6),
    unit: z.enum(["m", "ft"]),
})
export type Setup = z.infer<typeof setup>
export const BLANK_SETUP = { name: "", description: "", style: "", environment: DEFAULT_ENVIRONMENT, columns: 40, rows: 30, unit: "m", distance: 1.5 } satisfies Setup
/** O que o mestre ainda pode ajustar no pedido depois de criar o rascunho; as dimensões já definiram a grade. */
export const brief = setup.pick({ description: true, style: true, environment: true }).required({ environment: true })
export type Brief = z.infer<typeof brief>
export const source = z.strictObject({ mapId: objectId, versionId: objectId, sceneId: objectId.optional() })
const coord = z.int().min(0).max(120)
export const light = z.strictObject({ x: z.number(), y: z.number(), range: z.number().positive().max(10000), description: label })
const place = z.number().min(0).max(120),
    extent = z.number().positive().max(120)
/** Só estes viram parede em ambiente aberto: as paredes comuns da mesa bloqueiam movimento e visão juntos. */
export const solidKind = z.enum(["building", "rock", "wall"])
export const featureKind = z.enum(["object", "vegetation", "water", "slope"])
const path = z.strictObject({ name: label, width: z.number().min(1).max(120), points: z.array(z.strictObject({ x: place, y: place })).min(2).max(60) })
const feature = z.strictObject({ name: label, kind: featureKind, x: place, y: place, w: extent, h: extent })
const solid = z.strictObject({ name: label, kind: solidKind, x: coord, y: coord, w: z.int().min(1).max(120), h: z.int().min(1).max(120) })
export type Feature = z.infer<typeof feature>
// Salas e trechos de corredor retangulares. Um corredor em L usa dois trechos.
export const layout = z.strictObject({
    /** Ambiente para o qual a planta foi feita. Ausente nas anteriores ao DND-154. */
    environment: environment.optional(),
    rooms: z.array(z.strictObject({ name: label, x: coord, y: coord, w: side, h: side })).max(100),
    openings: z
        .array(
            z.strictObject({
                x: coord,
                y: coord,
                axis: z.enum(["x", "y"]),
                width: z.int().min(1).max(120),
                kind: z.enum(["passage", "door", "secret", "locked", "entry"]),
            }),
        )
        .max(500),
    lights: z.array(light).max(100),
    paths: z.array(path).max(40).optional(),
    features: z.array(feature).max(200).optional(),
    solids: z.array(solid).max(200).optional(),
})
export type Layout = z.infer<typeof layout>
const norm = z.number().min(0).max(1000)
export const analysis = z.strictObject({
    grid: z.boolean(),
    walls: z
        .array(
            z.strictObject({
                a: z.tuple([norm, norm]),
                b: z.tuple([norm, norm]),
                uncertain: z.boolean(),
                doors: z.array(z.tuple([norm, norm])).max(50),
            }),
        )
        .max(1000),
})
export type Issue = Segment & { message: string; key: string; doors?: [number, number][]; target?: string }
export const edits = z.strictObject({ graph, lights: z.array(light).max(100), resolved: z.array(z.string().max(200)).max(5000) })
export type Content = z.infer<typeof edits> & {
    /** Por retângulos (`Layout`) nas plantas anteriores ao DND-158; por contornos nas novas. */
    plan?: Plan
    asset?: string
    stale?: boolean
    /** Existe resultado de análise visual (detecção ou conferência). Não é a aprovação do mestre. */
    checked: boolean
    /** Aprovação da arte pelo mestre (DND-115): manual, ou depois de decidir as pendências de uma análise por IA. */
    approval?: Approval
    issues: Issue[]
    rejected: string[]
}
export type Approval = "manual" | "ai"
/** `timeout`: o nosso prazo venceu. `provider`: rede, provedor ou o prazo dele. `invalid`: só a geometria reprovada. */
export type FailureCode = "timeout" | "provider-limit" | "provider" | "unreadable" | "contract" | "invalid" | "unavailable" | "interrupted" | "failed"
/** `problems`: só em `contract` e `invalid`, o que ajustar na planta. `repaired`: a correção automática também falhou. */
export type Failure = { stage: Stage; code: FailureCode; problems?: Problem[]; repaired?: boolean }
export type Draft = Dimensions & {
    id: string
    revision: number
    settings: Setup
    /** O pedido que gerou a planta atual, guardado só quando o mestre muda o texto ou o estilo depois dela (DND-154). */
    planned?: Pick<Setup, "description" | "style">
    grid: Grid
    upload: boolean
    mapId?: string
    versionId?: string
    current: Content
    accepted?: Content
    saved?: number
    lastSaved?: Content
    /** Momento (ISO) do último Salvar mapa efetivo; segue nas revisões seguintes junto com `lastSaved` (DND-117). */
    savedAt?: string
    job?: string
    /** Etapa do trabalho em andamento, para mostrar o que está sendo gerado (DND-115). */
    running?: Stage
    /** A planta voltou com erro e a correção autorizada está em andamento (DND-158). */
    repairing?: boolean
    /** O processo caiu com a arte talvez guardada, e o armazenamento ainda não respondeu (DND-158). */
    verifying?: boolean
    error?: string
    failure?: Failure
    scene?: string
    stamp?: string
    sceneRevision?: number
    original?: Graph
}
export const apply = z.strictObject({
    name: label,
    sceneId: objectId.optional(),
    revision: z.int().positive().optional(),
    stamp: z.string().optional(),
    replace: z.boolean(),
    /** O mestre viu que a cena está na mesa e que o grupo recebe a mudança na hora (DND-159). */
    live: z.boolean().default(false),
    /** Confirmação para mostrar um mapa “Só mestre”, com o que a tela exibiu ao pedir (`publicationStamp`). */
    confirmed: z.boolean().default(false),
    publication: z.string().max(200).optional(),
})
export type Stage = "plan" | "image" | "detect" | "review"
export type UnavailableReason = "disabled" | "model" | "provider" | "references"
export type StageAvailability = { available: boolean; reason?: UnavailableReason }
/** Disponibilidade por etapa, sem saldo nem cota interna (DND-115). `configurable`: a pessoa pode abrir a configuração do agente. */
export type Availability = { image: StageAvailability; plan: StageAvailability; vision: StageAvailability; configurable: boolean }
/** Versão aprovada pelo mestre: `approval` ou, em rascunhos anteriores ao DND-115, `checked` com a arte aceita. */
export const isApproved = (c: Content) => !!c.asset && (!!c.approval || c.checked)
/** Chave da pendência criada quando o upload é editado sem análise visual. */
export const MANUAL_ISSUE = "manual"
/**
 * Existe resultado real de análise por IA. Antes do DND-115, editar um upload sem análise marcava `checked` e criava
 * só a pendência manual: esse caso legado continua sendo conferência manual.
 */
export const analyzed = (c: Content) => c.checked && !(c.issues.length > 0 && c.issues.every((i) => i.key === MANUAL_ISSUE))
/** Origem da aprovação exibida e auditada; rascunhos legados sem `approval` derivam da análise real. */
export const approvalOf = (c: Content): Approval => c.approval ?? (analyzed(c) ? "ai" : "manual")
