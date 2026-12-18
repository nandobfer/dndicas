import { preparationRoute } from "@/features/campaigns/server/preparation"
import { characters } from "@/features/campaigns/server/characters"
export const dynamic = "force-dynamic"
export const GET = preparationRoute("characters", characters)
export const POST = GET,
    PATCH = GET,
    DELETE = GET
