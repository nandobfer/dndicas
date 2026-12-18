import { preparationRoute } from "@/features/campaigns/server/preparation"
import { npcs } from "@/features/campaigns/server/npcs"
export const dynamic = "force-dynamic"
export const GET = preparationRoute("npcs", npcs)
export const POST = GET,
    PATCH = GET,
    DELETE = GET,
    PUT = GET
