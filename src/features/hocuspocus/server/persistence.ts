import type { IntegrationsPersistence } from "@nandobfer/integracoes/server"
import { scopedService } from "@/lib/integrations/scoped"
import { settings } from "./environment"
import { invalidateRooms } from "./lifecycle"
export function scopedPersistence(base: () => Promise<IntegrationsPersistence>) {
    return scopedService(base, "hocuspocus", settings, invalidateRooms)
}
