"use client"

import { createContext, useContext, type ReactNode } from "react"

/**
 * Links internos do Markdown (ex.: `#diario:npc:<id>` dos diários de campanha). Um provedor resolve o `href` em um
 * componente de navegação próprio (troca de aba na janela da mesa, link da página); `null` = link comum. Sem provedor,
 * o Markdown se comporta como sempre.
 */
export interface MarkdownLinkResolver {
    render: (href: string, children: ReactNode) => ReactNode | null
}

export const MarkdownLinkContext = createContext<MarkdownLinkResolver | null>(null)

export const useMarkdownLinkResolver = () => useContext(MarkdownLinkContext)
