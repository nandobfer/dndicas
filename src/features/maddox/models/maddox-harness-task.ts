import mongoose, { Schema, type Model, type Types } from "mongoose"
import { MADDOX_HARNESS_TASK_KINDS, MADDOX_HARNESS_TASK_STATUSES, MADDOX_HARNESS_TASK_TTL_S, type MaddoxHarnessTaskKind, type MaddoxHarnessTaskStatus } from "../constants"

/**
 * Tarefa do mestre entregue ao terminal (DND-28) — `maddox_harness_tasks`. Numa campanha com `masterEngine: "harness"`, cada
 * geração do mestre (narração, resposta, avaliações auxiliares) vira uma tarefa: o harness do dono a arrenda
 * (`get_master_task`, lease curto), usa as ferramentas do narrador e envia o resultado. O job da fila que a criou espera o
 * resultado; sem sinal do terminal por `MADDOX_HARNESS_IDLE_MS`, a campanha volta ao Maddox do servidor.
 */
export interface IMaddoxHarnessTask {
    _id: Types.ObjectId
    /**
     * Lease entregue ao terminal (`taskId`): só quem arrendou o recebe. `null` = tarefa livre; um lease novo gera outro
     * valor (o antigo passa a receber `TASK_EXPIRED`).
     */
    taskId: string | null
    campaignId: Types.ObjectId
    assigneeUserId: string
    kind: MaddoxHarnessTaskKind
    /** Job da fila que espera o resultado (`null` = gerada fora da fila). */
    jobId: string | null
    turnNumber: number
    title: string
    /** Instruções completas (mesmo builder do Maddox do servidor). */
    instructions: string
    /** Texto da tarefa (transcrição, declarações, dicas, resultados). */
    prompt: string
    output: "markdown" | "json"
    /** Formato esperado do JSON (texto para o harness). */
    jsonHint: string | null
    /**
     * Identidade estável da narração na mesa (turno, rodada e início do turno): a retomada de uma narração aceita e não
     * gravada a encontra por ela, mesmo com as instruções recompostas. Uma volta de turno ou um reinício abre outro
     * início de turno e, portanto, outra identidade. `null` nas demais tarefas.
     */
    slot: string | null
    /**
     * Rascunhos do job no momento do envio (testes pedidos, combate, sugestões…): a retomada de um resultado aceito e não
     * gravado os devolve ao job novo, para a narração sair com os mesmos cards.
     */
    drafts: Record<string, unknown> | null
    /** Ferramentas do narrador habilitadas nesta tarefa (flags do `buildMaddoxAiTools`) e o registro de leituras do catálogo. */
    tools: { flags: Record<string, unknown>; catalogRunId: string | null; narrator: boolean }
    status: MaddoxHarnessTaskStatus
    leasedAt: Date | null
    leaseUntil: Date | null
    result: string | null
    error: string | null
    createdAt: Date
    updatedAt: Date
    finishedAt: Date | null
}

const MaddoxHarnessTaskSchema = new Schema<IMaddoxHarnessTask>(
    {
        taskId: { type: String, default: null },
        campaignId: { type: Schema.Types.ObjectId, required: true },
        assigneeUserId: { type: String, required: true },
        kind: { type: String, enum: MADDOX_HARNESS_TASK_KINDS, required: true },
        jobId: { type: String, default: null },
        turnNumber: { type: Number, default: 0 },
        title: { type: String, default: "" },
        instructions: { type: String, default: "" },
        prompt: { type: String, default: "" },
        output: { type: String, enum: ["markdown", "json"], default: "markdown" },
        jsonHint: { type: String, default: null },
        slot: { type: String, default: null },
        drafts: { type: Schema.Types.Mixed, default: null },
        tools: { type: Schema.Types.Mixed, default: () => ({ flags: {}, catalogRunId: null, narrator: false }) },
        status: { type: String, enum: MADDOX_HARNESS_TASK_STATUSES, default: "pending" },
        leasedAt: { type: Date, default: null },
        leaseUntil: { type: Date, default: null },
        result: { type: String, default: null },
        error: { type: String, default: null },
        finishedAt: { type: Date, default: null },
    },
    { collection: "maddox_harness_tasks", timestamps: true, versionKey: false },
)

MaddoxHarnessTaskSchema.index({ taskId: 1 }, { unique: true, partialFilterExpression: { taskId: { $type: "string" } } })
MaddoxHarnessTaskSchema.index({ campaignId: 1, status: 1, createdAt: 1 })
MaddoxHarnessTaskSchema.index({ finishedAt: 1 }, { expireAfterSeconds: MADDOX_HARNESS_TASK_TTL_S })

export const MaddoxHarnessTaskModel: Model<IMaddoxHarnessTask> = (mongoose.models.MaddoxHarnessTask as Model<IMaddoxHarnessTask>) || mongoose.model<IMaddoxHarnessTask>("MaddoxHarnessTask", MaddoxHarnessTaskSchema)
