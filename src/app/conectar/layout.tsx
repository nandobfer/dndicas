import type { ReactNode } from "react"
import { ViewAsBanner } from "@/features/perfix/components/view-as/ViewAsBanner"

/**
 * A página de conexão de apps externos fica fora do layout `(dashboard)`, como a bridge do Owlbear: a faixa da
 * simulação "Visualizar como" entra aqui, para ninguém conectar um app com outra identidade sem o aviso à vista.
 */
export default function ConnectLayout({ children }: { children: ReactNode }) {
    return (
        <>
            <ViewAsBanner />
            {children}
        </>
    )
}
