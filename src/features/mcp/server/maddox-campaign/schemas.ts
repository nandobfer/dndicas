import { z } from "zod"
import { MADDOX_MCP_WAIT_MAX_S } from "@/features/maddox/constants"

/** Campos comuns das ferramentas do MCP das campanhas (DND-28). */

export const campaignIdField = z.string().trim().min(1).max(64).describe("Id da campanha (de list_campaigns ou create_campaign)")
export const taskIdField = z.string().trim().min(1).max(64).describe("Id da tarefa do mestre recebido em get_master_task (é o lease: renove chamando qualquer ferramenta com ele)")
export const waitSecondsField = z
    .number()
    .int()
    .min(0)
    .max(MADDOX_MCP_WAIT_MAX_S)
    .optional()
    .describe(`Espera até ${MADDOX_MCP_WAIT_MAX_S} s por uma mudança (nova narração, sua vez, teste pedido, tarefa do mestre) antes de responder. 0/omitido = responde na hora.`)
export const interviewKindField = z.enum(["scenario", "character"]).describe("`scenario` = entrevista de cenário (dono, antes de iniciar); `character` = a do seu personagem")
export const idField = (what: string) => z.string().trim().min(1).max(64).describe(what)
