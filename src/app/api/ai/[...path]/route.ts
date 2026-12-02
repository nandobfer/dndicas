import { aiHandlers } from "@/lib/integrations/ai-handlers"

/** Central de integrações (`@nandobfer/integracoes`, DND-79): rotas do ponto de montagem `ai`. */
export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const { GET, POST, PUT, PATCH, DELETE } = aiHandlers
