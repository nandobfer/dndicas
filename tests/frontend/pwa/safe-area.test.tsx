/** @vitest-environment happy-dom */
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { GlassSheet, GlassSheetContent, GlassSheetTitle } from '@/components/ui/glass-sheet'
import { GlassModal, GlassModalContent, GlassModalTitle } from '@/components/ui/glass-modal'

it('mantém o recuo do modal dentro do portal com padding personalizado', () => {
    render(<GlassModal open>
        <GlassModalContent className="p-0" aria-describedby={undefined}>
            <GlassModalTitle>Ficha</GlassModalTitle>
        </GlassModalContent>
    </GlassModal>)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('p-0', 'safe-dialog')
    expect(dialog.closest('.safe-frame')).toBeTruthy()
})

it.each(['left', 'right', 'top', 'bottom'] as const)('limita a folha na borda %s mesmo com p-0', side => {
    render(<GlassSheet open>
        <GlassSheetContent side={side} className="p-0" aria-describedby={undefined}>
            <GlassSheetTitle>Catálogo</GlassSheetTitle>
        </GlassSheetContent>
    </GlassSheet>)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('p-0', 'safe-sheet')
    expect(dialog).toHaveAttribute('data-side', side)
})
