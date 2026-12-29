import type { ReactNode } from "react"
import { ViewAsBanner } from "@/features/perfix/components/view-as/ViewAsBanner"

/**
 * A autorização do Dndicas Desktop fica fora do layout `(dashboard)`, como a conexão de apps externos: a faixa da simulação
 * "Visualizar como" entra aqui, com o botão para encerrá-la, já que a página recusa identidade simulada.
 */
export default function DesktopLayout({ children }: { children: ReactNode }) {
    return (
        <>
            <ViewAsBanner />
            {children}
        </>
    )
}
