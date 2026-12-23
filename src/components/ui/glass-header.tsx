"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useAuth } from "@/core/hooks/useAuth"
import { HOME_HREF, getVisibleNavigation, resolveActiveNav } from "@/lib/config/navigation"
import { APP_HEADER_EVENT } from "./glass-window-bounds"
import { HeaderCategoryMenu } from "./header-category-menu"
import { HeaderMobileMenu } from "./header-mobile-menu"
import { HeaderUserMenu } from "./header-user-menu"

/** Altura do header fixo (o conteúdo do layout compensa com `pt-16`). */
export const GLASS_HEADER_HEIGHT = 64

/**
 * Header translúcido fixo do app (desktop e mobile), no lugar do antigo sidebar. `actions` entra à direita, antes do
 * usuário (ex.: "Visualizar como" do administrador).
 * Desktop (a partir de `lg`): logo, "Início" + categorias ao centro e o usuário à direita.
 * Mobile: logo, avatar e o hambúrguer com o painel de categorias.
 */
export function GlassHeader({ actions }: { actions?: React.ReactNode } = {}) {
    const pathname = usePathname() ?? HOME_HREF
    const { isSignedIn, can } = useAuth()
    const categories = getVisibleNavigation({ isSignedIn, can })
    const active = resolveActiveNav(pathname, categories)

    // As janelas glass medem o fim do header: ao entrar ou sair (ex.: abrir a mesa), elas refazem os limites.
    React.useEffect(() => {
        window.dispatchEvent(new Event(APP_HEADER_EVENT))
        return () => void window.dispatchEvent(new Event(APP_HEADER_EVENT))
    }, [])

    // Com o painel de categorias aberto (ele vive dentro do header, sem portal), o header sobe acima da camada das
    // janelas glass (z-[48]) para o painel não ficar coberto por uma janela logo abaixo do header.
    return (
        <header data-app-header className="fixed inset-x-0 top-[var(--safe-top)] pl-[var(--safe-left)] pr-[var(--safe-right)] z-40 has-[#header-category-panel]:z-[49] h-16 border-b border-white/10 bg-black/40 backdrop-blur-sm">
            {/* 10px iguais nos quatro lados: 10 + logo de 44 + 10 = 64 de altura. */}
            <div className="flex h-full items-center gap-2.5 p-2.5" data-testid="glass-header-bar">
                <div className="flex min-w-0 items-center gap-2.5" data-testid="header-start">
                    <Link href={HOME_HREF} className="flex flex-shrink-0 items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30" aria-label="Dungeons & Dicas: Início">
                        <Image src="/dndicas-logo.webp" alt="Dungeons & Dicas" width={44} height={44} className="h-11 w-11 object-contain" priority />
                    </Link>

                    <nav aria-label="Navegação principal" className="hidden lg:flex" data-testid="header-desktop-nav">
                        <HeaderCategoryMenu categories={categories} active={active} pathname={pathname} />
                    </nav>
                </div>

                <div className="ml-auto flex flex-shrink-0 items-center gap-1">
                    {actions}
                    <HeaderUserMenu />
                    <div className="lg:hidden" data-testid="header-mobile-nav">
                        <HeaderMobileMenu categories={categories} active={active} pathname={pathname} />
                    </div>
                </div>
            </div>
        </header>
    )
}
