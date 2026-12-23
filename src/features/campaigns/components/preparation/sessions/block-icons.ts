import { BookOpenText, Clock, DoorOpen, Flag, Gift, KeyRound, Lightbulb, Lock, MapPin, Megaphone, RotateCcw, ScrollText, Shuffle, Swords, UserRound, type LucideIcon } from "lucide-react"
import type { PrepBlockKind } from "../../../session-prep/constants"

export const BLOCK_ICONS: Record<PrepBlockKind, LucideIcon> = {
    recap: RotateCcw,
    resume: MapPin,
    opening: DoorOpen,
    aloud: Megaphone,
    development: BookOpenText,
    notes: Lock,
    pace: Clock,
    alternative: Shuffle,
    spotlight: Lightbulb,
    ending: Flag,
    hook: ScrollText,
    npc: UserRound,
    clue: KeyRound,
    encounter: Swords,
    reward: Gift,
}
