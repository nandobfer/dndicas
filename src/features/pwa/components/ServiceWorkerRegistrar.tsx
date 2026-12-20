'use client'

import { useEffect } from 'react'
import { registerPwa } from '../registrations'

export function ServiceWorkerRegistrar() {
    useEffect(registerPwa, [])
    return null
}
