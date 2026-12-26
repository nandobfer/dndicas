import { preparationRoute } from "@/features/campaigns/server/preparation"
import { pregens } from "@/features/campaigns/server/pregens"
export const dynamic = "force-dynamic"
export const GET = preparationRoute("pregens", pregens)
export const POST = GET,
    PATCH = GET,
    DELETE = GET
