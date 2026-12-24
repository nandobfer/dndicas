"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { networkReturn } from "../../network/links"
import { campaignRoutes } from "../../routes"

/** Volta da página de uma sessão: à rede, se a pessoa veio dela, no mesmo lugar e com os mesmos filtros; senão, à campanha. */
export function SessionBackLink({ campaignId }: { campaignId: string }) {
    const params = useSearchParams()
    const network = networkReturn(campaignId, new URLSearchParams(params?.toString() ?? ""))
    return (
        <Link className="text-primary" href={network ?? campaignRoutes.detail(campaignId)}>
            {network ? "← Voltar à rede" : "← Voltar à campanha"}
        </Link>
    )
}
