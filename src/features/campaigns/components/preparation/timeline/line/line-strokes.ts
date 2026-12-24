import type { SVGProps } from "react"
import type { PlanStage } from "../../../../plan/view"

/** Contínuo é o que a mesa viveu; tracejado e pontilhado, o que o mestre planeja. A legenda usa os mesmos traços. */
export const LINE_STROKES: Record<PlanStage | "back" | "original", Pick<SVGProps<SVGPathElement>, "stroke" | "strokeWidth" | "strokeDasharray">> = {
    lived: { stroke: "rgb(110 231 183)", strokeWidth: 4 },
    prepared: { stroke: "rgb(255 255 255 / 0.7)", strokeWidth: 2.5, strokeDasharray: "11 7" },
    suggested: { stroke: "rgb(255 255 255 / 0.5)", strokeWidth: 2.5, strokeDasharray: "1 7" },
    original: { stroke: "rgb(196 181 253 / 0.9)", strokeWidth: 3, strokeDasharray: "0.5 7" },
    back: { stroke: "rgb(251 191 36 / 0.75)", strokeWidth: 2, strokeDasharray: "6 5" },
}
