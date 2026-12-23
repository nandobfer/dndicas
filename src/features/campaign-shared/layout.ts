/** Mesa de jogo (`/campanhas/[id]?mesa=1` e `/campanhas-maddox/[id]/mesa`), a única tela sem a navegação do site. */
export function isCampaignTable(pathname: string | null | undefined, table: string | null | undefined): boolean {
    const [root, section, id, page, ...rest] = pathname?.replace(/\/$/, "").split("/") ?? []
    if (root !== "" || !id || id === "convite" || rest.length) return false
    return section === "campanhas" ? !page && table === "1" : section === "campanhas-maddox" && page === "mesa"
}

/** Id da campanha com mestre humano aberta na tela (lobby, mesa, diário e demais telas internas). */
export function campaignIdOfPath(pathname: string | null | undefined): string | null {
    return /^\/campanhas\/([a-f0-9]{24})(?:\/|$)/i.exec(pathname ?? "")?.[1]?.toLowerCase() ?? null
}

// Desconta o cabeçalho do site (publicado pelo layout quando aparece), o padding vertical do main (p-4 / lg:p-6) e as faixas visíveis.
export const campaignDesktopHeight = "lg:h-[calc(var(--safe-height)_-_var(--site-header-height,0px)_-_3rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))]"
export const campaignHeight = `h-[calc(var(--safe-height)_-_var(--site-header-height,0px)_-_2rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))] ${campaignDesktopHeight}`
