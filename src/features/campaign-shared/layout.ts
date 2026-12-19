/** Lobby e telas internas de uma campanha. Listas e convites mantêm a navegação do site. */
export function isCampaignPath(pathname: string | null | undefined): boolean {
    const [root, section, id] = pathname?.split("/", 3) ?? []
    return root === "" && (section === "campanhas" || section === "campanhas-maddox") && !!id && id !== "convite"
}

// Desconta o padding vertical do main (p-4 / lg:p-6) e as faixas que estiverem visíveis.
export const campaignDesktopHeight = "lg:h-[calc(100dvh_-_3rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))]"
export const campaignHeight = `h-[calc(100dvh_-_2rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))] ${campaignDesktopHeight}`
