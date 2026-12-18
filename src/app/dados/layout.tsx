import type { ReactNode } from "react"
import { ViewAsBanner } from "@/features/perfix/components/view-as/ViewAsBanner"

/**
 * O laboratório de dados 3D fica fora do layout `(dashboard)`, como a bridge do Owlbear: a faixa da simulação
 * "Visualizar como" entra aqui, para quem simula outro perfil ou usuário nunca rolar sem o aviso à vista.
 */
export default function DiceLabLayout({ children }: { children: ReactNode }) {
    return (
        <>
            <ViewAsBanner />
            {children}
        </>
    )
}
