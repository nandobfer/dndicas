"use client"

import { createContext, useContext, type ComponentType, type MouseEvent, type ReactNode } from "react"
import Link from "next/link"
import { useJournalHash } from "./use-journal-hash-target"

/**
 * Navegação de um diário de campanha. A página guarda tudo na URL (`?aba=`, filtros e `#âncora`); a janela da mesa guarda
 * em estado local (`local`), para não mexer na URL da mesa: os links internos trocam a aba e destacam o item na própria
 * janela. Cada diário (Maddox, campanhas com mestre humano) define o próprio estado e o próprio "locator" (o módulo de
 * links, fonte única do destino de cada alvo).
 */
export interface JournalNavigationCore<Target> {
    local: boolean
    /** Âncora do item aberto na janela (na página, a âncora vem do `#` da URL). */
    anchor: string
    /** Abre um item (resultado da busca, link interno, citação do agente). */
    go: (target: Target) => void
}

export interface JournalTargetLinkProps<Target> {
    campaignId: string
    target: Target
    onClick?: () => void
    className?: string
    children: ReactNode
    "data-testid"?: string
}

export interface JournalNavigationKit<Nav extends JournalNavigationCore<Target>, Target> {
    Provider: ComponentType<{ value: Nav; children: ReactNode }>
    /** Navegação atual; fora de um provedor é `null` e os links levam à página do diário. */
    useNavigation: () => Nav | null
    /** Âncora do item aberto: o `#` da URL na página, o estado local na janela da mesa. */
    useAnchor: (key?: unknown) => string
    /**
     * Link para um item do diário. Na página e fora do diário é um link comum; na janela da mesa mantém o `href` (abrir
     * em nova aba continua levando à página), mas o clique troca a aba e destaca o item na própria janela.
     */
    TargetLink: ComponentType<JournalTargetLinkProps<Target>>
}

export function createJournalNavigation<Nav extends JournalNavigationCore<Target>, Target>(href: (campaignId: string, target: Target) => string): JournalNavigationKit<Nav, Target> {
    const Context = createContext<Nav | null>(null)

    function Provider({ value, children }: { value: Nav; children: ReactNode }) {
        return <Context.Provider value={value}>{children}</Context.Provider>
    }

    const useNavigation = () => useContext(Context)

    function useAnchor(key: unknown = null): string {
        const navigation = useNavigation()
        const hash = useJournalHash(key)
        return navigation?.local ? navigation.anchor : hash
    }

    function TargetLink({ campaignId, target, onClick, className, children, "data-testid": testId }: JournalTargetLinkProps<Target>) {
        const navigation = useNavigation()
        const url = href(campaignId, target)
        if (navigation?.local) {
            const open = (event: MouseEvent<HTMLAnchorElement>) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                event.preventDefault()
                onClick?.()
                navigation.go(target)
            }
            return (
                <a href={url} onClick={open} className={className} data-testid={testId}>
                    {children}
                </a>
            )
        }
        return (
            <Link href={url} onClick={onClick} className={className} data-testid={testId}>
                {children}
            </Link>
        )
    }

    return { Provider, useNavigation, useAnchor, TargetLink }
}
