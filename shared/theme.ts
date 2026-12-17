export type ThemeName = 'light' | 'dark'

export type ThemeMemory = {
  active: ThemeName
  guest: ThemeName
  people: Record<string, ThemeName>
}

export function emptyTheme(): ThemeMemory {
  return { active: 'light', guest: 'light', people: {} }
}

function asTheme(value: unknown, fallback: ThemeName = 'light'): ThemeName {
  return value === 'dark' || value === 'light' ? value : fallback
}

export function parseTheme(raw: string | null): ThemeMemory {
  if (!raw) return emptyTheme()
  try {
    const parsed = JSON.parse(raw) as Partial<ThemeMemory>
    const people: Record<string, ThemeName> = {}
    if (parsed.people && typeof parsed.people === 'object') {
      for (const [key, value] of Object.entries(parsed.people)) {
        if (value === 'dark' || value === 'light') people[key] = value
      }
    }
    const guest = asTheme(parsed.guest)
    return { active: asTheme(parsed.active, guest), guest, people }
  } catch {
    return emptyTheme()
  }
}

export function personKey(session: { role: string; techId?: string; name: string } | null): string | null {
  if (!session) return null
  if (session.role === 'owner') return `owner:${session.name}`
  return `tech:${session.techId || session.name}`
}

export function themeFor(memory: ThemeMemory, person: string | null): ThemeName {
  if (person && memory.people[person]) return memory.people[person]
  return memory.guest
}

export function withTheme(memory: ThemeMemory, person: string | null, theme: ThemeName): ThemeMemory {
  const people = { ...memory.people }
  if (person) people[person] = theme
  return {
    active: theme,
    guest: person ? memory.guest : theme,
    people,
  }
}
