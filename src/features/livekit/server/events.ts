import { logger } from "@/lib/logger"
export function scheduleReview(campaign?: string) {
    void import("./recovery").then((m) => m.review(campaign)).catch(() => logger.warn("Revalidação de chamadas pendente."))
}
export function scheduleRecordings(campaign: string) {
    void import("@/features/campaigns/server/recordings/recovery")
        .then((m) => m.refreshCampaign(campaign))
        .catch(() => logger.warn("Revisão de gravação pendente."))
}
