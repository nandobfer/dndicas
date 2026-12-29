import { z } from "zod"

/** Versão do contrato com a instalação. Independente da versão do aplicativo e do ABI do Meridiano. */
export const DESKTOP_CONTRACT = 1
export const DESKTOP_CAPABILITIES = ["desktop.info", "desktop.externalAuth", "desktop.externalLinks", "desktop.diagnostics", "desktop.updates"] as const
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
})
export type DesktopReport = z.infer<typeof reportSchema>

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
