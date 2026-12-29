import { z } from "zod"

/** Versão do contrato com a instalação. Independente da versão do aplicativo e do ABI do Meridiano. */
export const DESKTOP_CONTRACT = 1
export const DESKTOP_CAPABILITIES = ["desktop.info", "desktop.externalAuth", "desktop.externalLinks", "desktop.diagnostics", "desktop.updates", "desktop.windows", "desktop.audio", "desktop.mapCache", "desktop.nativeEngine"] as const
export type DesktopCapability = (typeof DESKTOP_CAPABILITIES)[number]

/** Instalações mais novas podem anunciar capacidades que esta versão do site não conhece: elas são ignoradas. */
export const infoSchema = z.object({
    contract: z.number().int().positive(),
    version: z.string().regex(/^\d+\.\d+\.\d+[\w.-]*$/).max(40),
    platform: z.string().max(40),
    arch: z.string().max(40),
    channel: z.string().max(40),
    capabilities: z.array(z.string().max(80)).max(100),
})
export type DesktopInfo = z.infer<typeof infoSchema>

const count = z.number().int().nonnegative()
const usage = z.object({ current: count, peak: count }).nullable()
export const reportSchema = z.object({
    uptimeMs: count,
    launches: count,
    interfaceMs: count.nullable(),
    tableMs: count.nullable(),
    auth: z.object({ started: count, completed: count, cancelled: count, failedStart: count, failedApproval: count, failedExchange: count }),
    recovery: z.object({ lost: count, restored: count, failed: count, pageFailures: count }),
    mainMemory: usage,
    webviewMemory: usage,
    webviewProcesses: count.nullable(),
    samples: z.object({ taken: count, unavailable: count, dropped: count }),
    /** Ausente nas instalações anteriores às janelas destacáveis. */
    windows: z
        .object({
            detached: count,
            restored: count,
            failed: count,
            open: count,
            peak: count,
            lastOpenMs: count.nullable(),
            slowestOpenMs: count.nullable(),
            /** Com 0, 1, 2 e 3 ou mais auxiliares. */
            memory: z.array(usage).length(4),
        })
        .optional(),
    /** Recusas do atalho da fala. Ausente nas instalações sem `desktop.audio`. */
    audio: z.object({ conflicts: count, invalid: count, failed: count }).optional(),
})
export type DesktopReport = z.infer<typeof reportSchema>

export const DESKTOP_WINDOW_KINDS = ["sheet", "journal", "journal-item", "preparation", "shield"] as const
export type DesktopWindowKind = (typeof DESKTOP_WINDOW_KINDS)[number]
export const windowTicketSchema = z.object({ id: z.number().int().positive(), ticket: z.string().min(1).max(80) })
/** A posição fica só no aplicativo: a página não a lê nem a escolhe. */
export const savedWindowSchema = z.object({ key: z.string().max(160), kind: z.enum(DESKTOP_WINDOW_KINDS), detached: z.boolean(), zoom: z.number().nullish() })
export type SavedDesktopWindow = z.infer<typeof savedWindowSchema>
/** Avisos do aplicativo no evento `dndicas-desktop-window`. */
export const windowNoticeSchema = z.object({ type: z.enum(["close", "closed", "exit"]), id: z.number().int().positive().nullable() })

const registration = z.number().int().positive()
export const audioStatusSchema = z.object({ registration: z.object({ id: registration, held: z.boolean() }).nullable(), foreground: z.boolean() })
export type DesktopAudioStatus = z.infer<typeof audioStatusSchema>
export const audioRegistrationSchema = registration
/** Avisos do aplicativo no evento `dndicas-desktop-audio`. */
export const audioNoticeSchema = z.object({ id: registration, sequence: count, held: z.boolean() })

export type DesktopSignal =
    | "auth-started"
    | "auth-completed"
    | "auth-cancelled"
    | "auth-failed-start"
    | "auth-failed-approval"
    | "auth-failed-exchange"
    | "table-usable"
    | "connection-lost"
    | "connection-restored"
    | "connection-failed"
    | "window-refused"
