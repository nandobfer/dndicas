import { requestOpexCompose } from "@/features/opex-agent/compose"
import { saveTimeRequest, type PendingTimeRequest } from "./requests"
import { requestText } from "./time"

/** Guarda o pedido antes de enviar: se o agente não atender, a cena oferece pedir de novo. `true` = o chat abriu com ele. */
export function askTime(campaignId: string, row: PendingTimeRequest): boolean {
    saveTimeRequest(campaignId, { ...row, chat: null })
    return requestOpexCompose({ text: requestText(row.request), campaignId, focus: row.focus, time: row.request })
}
