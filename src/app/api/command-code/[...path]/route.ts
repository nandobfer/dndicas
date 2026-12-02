import { integrations } from "@/lib/integrations/runtime"

/** Central de integrações (`@nandobfer/integracoes`, DND-79): rotas do ponto de montagem `command-code`. */
export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const { GET, POST, PUT, PATCH, DELETE } = integrations.nextHandlers("command-code")
