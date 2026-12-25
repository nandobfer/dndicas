"use client"

import { useCallback, useEffect, useState } from "react"
import { useSheetConfig } from "../api/character-sheet-client-config"
import { useRouter } from "next/navigation"
import { motion } from "framer-motion"
import { useAuth } from "@/core/hooks/useAuth"
import { motionConfig } from "@/lib/config/motion-configs"
import { SheetHeader, useSheetHeaderSections } from "./sheet-header"
import { SheetAttributesAndItems } from "./sheet-attributes-and-items"
import { SheetAttacksTraitsSpells } from "./sheet-attacks-traits-spells"
import { SheetNotes } from "./sheet-notes"
import { useSheetAttributesLeftSections } from "./sheet-attributes-left"
import { useSheetAttributesRightSections } from "./sheet-attributes-right"
import { useSheetAttacksAndTraitsSections } from "./sheet-attacks-and-traits"
import { ItemList } from "./item-list"
import { SpellList } from "./spell-list"
import { useSheetAutoSave } from "../hooks/use-sheet-auto-save"
import { useCharacterSheetRealtime } from "../hooks/use-character-sheet-realtime"
import { useSheetMentionSync } from "../hooks/use-sheet-mention-sync"
import { useItems } from "../api/character-sheets-queries"
import type { CharacterSheet, CharacterSheetFull } from "../types/character-sheet.types"
import { useMediaQuery } from "@/core/hooks/useMediaQuery"
import type { PatchSheetBody } from "../types/character-sheet.types"

interface SheetFormProps {
    sheet: CharacterSheetFull
    /** `desktop` não depende da largura da tela: quem usa cuida do espaço. */
    layoutMode?: "responsive" | "desktop"
    editMode?: "auto" | "editable" | "read-only"
    onSlugChange?: (newSlug: string) => void
    onFieldPatch?: (field: keyof PatchSheetBody, value: unknown, updated?: CharacterSheet) => void
    navigateOnSlugChange?: boolean
    runtimeContext?: "default" | "owlbear"
    isOwlbear?: boolean
}

export function SheetForm({
    sheet,
    layoutMode = "responsive",
    editMode = "auto",
    onSlugChange,
    onFieldPatch,
    navigateOnSlugChange = true,
    runtimeContext = "default",
    isOwlbear,
}: SheetFormProps) {
    const router = useRouter()
    const { userId, isSignedIn, isLoaded } = useAuth()
    const isDesktop = useMediaQuery("(min-width: 1024px)")
    const [hasHydrated, setHasHydrated] = useState(false)
    const canEdit = editMode === "editable"
        ? true
        : editMode === "read-only"
            ? false
            : isLoaded && isSignedIn && userId === sheet.userId
    const isReadOnly = !canEdit

    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            setHasHydrated(true)
        })
        return () => cancelAnimationFrame(frame)
    }, [])

    const handleSlugChange = useCallback((newSlug: string) => {
        onSlugChange?.(newSlug)
        if (!navigateOnSlugChange) return
        router.replace(`/sheets/${newSlug}`)
    }, [navigateOnSlugChange, onSlugChange, router])

    const form = useSheetAutoSave(sheet, { onSlugChange: handleSlugChange, disabled: isReadOnly, onFieldPatch })
    const { data: items = [] } = useItems(sheet._id)
    const headerSections = useSheetHeaderSections({ sheet, form, items, isReadOnly })
    const leftSections = useSheetAttributesLeftSections({ sheet, form, isReadOnly })
    const rightAttributeCards = useSheetAttributesRightSections({ sheet, form, isReadOnly })
    const attacksSections = useSheetAttacksAndTraitsSections({ sheet, form, isReadOnly })

    useSheetMentionSync({ sheet, form, isReadOnly })
    const config = useSheetConfig()
    useCharacterSheetRealtime({ sheetId: config.transport ? "" : sheet._id, currentSlug: sheet.slug, navigateOnSlugChange })

    const shouldRenderDesktop = layoutMode === "desktop" || !hasHydrated || isDesktop
    const forceDesktopLayout = layoutMode === "desktop"
    const shouldUseOwlbearLayout = isOwlbear ?? runtimeContext === "owlbear"
    // O Owlbear já força o desktop e tem o próprio cabeçalho: lá, cabeçalho e notas seguem como estavam.
    const forceDesktopSections = forceDesktopLayout && !shouldUseOwlbearLayout

    return (
        <motion.div variants={motionConfig.variants.fadeInUp} initial="initial" animate="animate" className="space-y-4">
            {shouldRenderDesktop ? (
                <div className="space-y-4">
                    <SheetHeader sheet={sheet} form={form} items={items} isReadOnly={isReadOnly} isOwlbear={shouldUseOwlbearLayout} forceDesktopLayout={forceDesktopSections} />

                    <div className={forceDesktopLayout ? "grid grid-cols-2 gap-4 items-start" : "grid grid-cols-1 gap-4 items-start lg:grid-cols-2"}>
                        <SheetAttributesAndItems sheet={sheet} form={form} isReadOnly={isReadOnly} forceDesktopLayout={forceDesktopLayout} />
                        <SheetAttacksTraitsSpells sheet={sheet} form={form} isReadOnly={isReadOnly} forceDesktopLayout={forceDesktopLayout} />
                    </div>

                    <SheetNotes sheet={sheet} form={form} isReadOnly={isReadOnly} forceDesktopLayout={forceDesktopSections} />
                </div>
            ) : (
                <div className="space-y-4">
                    {headerSections.levelUpBanner}
                    {headerSections.identityCard}

                    <div className="grid grid-cols-2 gap-4 items-stretch">
                        {headerSections.levelCard}
                        {headerSections.armorClassCard}
                    </div>

                    {headerSections.hitPointsCard}
                    {headerSections.hitDiceAndDeathSavesCard}
                    {attacksSections.combatStatsCard}
                    {leftSections.inspirationCard}
                    {leftSections.proficiencyBonusCard}
                    {leftSections.attributeCards}
                    {rightAttributeCards}
                    {attacksSections.attacksCard}
                    {attacksSections.resourceChargesCard}
                    {attacksSections.classFeaturesCard}
                    {attacksSections.speciesTraitsCard}
                    {attacksSections.featsCard}
                    {leftSections.trainingCard}
                    <ItemList sheet={sheet} form={form} isReadOnly={isReadOnly} />
                    <SpellList sheet={sheet} form={form} isReadOnly={isReadOnly} />
                    <SheetNotes sheet={sheet} form={form} isReadOnly={isReadOnly} />
                    {headerSections.levelUpModal}
                </div>
            )}
        </motion.div>
    )
}
