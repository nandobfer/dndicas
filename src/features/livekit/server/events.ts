import { logger } from "@/lib/logger"
export function scheduleReview(campaign?: string) {
    void import("./recovery").then((m) => m.review(campaign)).catch(() => logger.warn("Revalidação de chamadas pendente."))
}
