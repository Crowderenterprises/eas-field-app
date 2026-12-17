import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { parseTheme, personKey, themeFor, withTheme, type ThemeMemory, type ThemeName } from '../shared/theme.ts'
import { useSession } from './session.tsx'

export const THEME_KEY = 'eas-theme-v1'

type ThemeValue = {
  theme: ThemeName
  setTheme: (theme: ThemeName) => void
}

const Ctx = createContext<ThemeValue | null>(null)

function readMemory(): ThemeMemory {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY))
  } catch {
    return parseTheme(null)
  }
}

export function applyTheme(theme: ThemeName) {
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0e1922' : '#1B354B')
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { session } = useSession()
  const person = personKey(session)
  const [theme, setThemeState] = useState<ThemeName>('light')

  useEffect(() => {
    const next = themeFor(readMemory(), person)
    applyTheme(next)
    setThemeState(next)
  }, [person])

  const value = useMemo<ThemeValue>(() => ({
    theme,
    setTheme: (next) => {
      const memory = withTheme(readMemory(), person, next)
      try {
        localStorage.setItem(THEME_KEY, JSON.stringify(memory))
      } catch {
        /* The choice still applies for this visit. */
      }
      applyTheme(next)
      setThemeState(next)
    },
  }), [person, theme])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTheme(): ThemeValue {
  const value = useContext(Ctx)
  if (!value) throw new Error('Theme missing')
  return value
}

export function ThemeSwitch() {
  const { theme, setTheme } = useTheme()
  return (
    <div className="theme-switch" role="group" aria-label="Color mode">
      <button type="button" data-testid="theme-light" aria-pressed={theme === 'light'} className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')}>
        Light
      </button>
      <button type="button" data-testid="theme-dark" aria-pressed={theme === 'dark'} className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')}>
        Dark
      </button>
    </div>
  )
}
