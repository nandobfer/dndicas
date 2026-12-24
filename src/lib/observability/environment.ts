import { deployment } from "@/lib/integrations/deployment"

/** Nome do ambiente nos registros de uso. Sem identificação do deploy, o registro sai como "Desconhecido". */
export function environmentLabel() {
    try {
        return deployment("livekit").label
    } catch {
        return "Desconhecido"
    }
}
