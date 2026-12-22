import { journalAgentRoute } from "@/features/campaigns/server/journal/agent-route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export { journalAgentRoute as GET, journalAgentRoute as POST, journalAgentRoute as PATCH, journalAgentRoute as DELETE }
