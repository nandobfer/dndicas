"use client"

import { useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import Script from "next/script"
import { isCampaignTable } from "@/features/campaign-shared/layout"
import type { AnalyticsScriptConfig } from "@/lib/integrations/analytics"
import { enableAnalytics, trackPage } from "./umami"

export function Analytics({ scriptUrl, websiteId }: AnalyticsScriptConfig) {
    const pathname = usePathname()
    const table = isCampaignTable(pathname, useSearchParams().get("mesa"))
    const [ready, setReady] = useState(false)
    const previous = useRef<string | null>(null)

    useEffect(() => {
        if (ready) return enableAnalytics(websiteId)
    }, [ready, websiteId])
    useEffect(() => {
        if (!ready) return
        const key = `${pathname}:${table}`
        if (key === previous.current) return
        previous.current = key
        trackPage(pathname, table)
    }, [ready, pathname, table])

    return (
        <Script
            id="umami-analytics"
            src={scriptUrl}
            data-website-id={websiteId}
            data-domains="dndicas.com.br"
            data-auto-track="false"
            data-exclude-search="true"
            data-exclude-hash="true"
            data-do-not-track="true"
            referrerPolicy="no-referrer"
            strategy="afterInteractive"
            onReady={() => setReady(true)}
        />
    )
}
