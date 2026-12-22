import { Box, Fingerprint, GraduationCap, Scroll, ShieldCheck, Skull, Sparkles, Sword, Wand, Zap, type LucideIcon } from "lucide-react"

/** Ícone de cada tipo do catálogo nas menções. */
export const entityIcons: Record<string, LucideIcon> = {
    Regra: Scroll,
    Habilidade: Sparkles,
    Talento: Zap,
    Magia: Wand,
    Classe: Sword,
    Subclasse: GraduationCap,
    Origem: ShieldCheck,
    Item: Box,
    Raça: Fingerprint,
    Monstro: Skull,
}
