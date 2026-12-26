import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export type HighLevelStageKey =
  | 'newLead'
  | 'estimateQuoted'
  | 'inspection'
  | 'jobBooked'
  | 'jobCompleted'
  | 'paid'
  | 'reviewAsked'

export type HighLevelCalendarKey =
  | 'airDuct'
  | 'dryerVent'
  | 'chimney'
  | 'inspection'
  | 'misterBrush'
  | 'default'

export type HighLevelConfig = {
  pipeline: { id: string; name: string }
  stages: Record<HighLevelStageKey, { id: string; name: string }>
  calendars: Record<HighLevelCalendarKey, { id: string; name: string; type?: string }>
  blockedCalendarIds: string[]
}

const configPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'highlevel.json')

export function loadHighLevelConfig(file = configPath): HighLevelConfig {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as HighLevelConfig
  if (!parsed.pipeline?.id || !parsed.stages?.jobBooked?.id || !parsed.calendars?.default?.id) {
    throw new Error('HighLevel config is missing the pipeline, a stage, or the default calendar.')
  }
  return parsed
}

export function calendarIdFor(config: HighLevelConfig, key: HighLevelCalendarKey): string {
  const id = config.calendars[key]?.id || config.calendars.default.id
  if (config.blockedCalendarIds.includes(id)) {
    throw new Error('That calendar is blocked and cannot receive jobs.')
  }
  return id
}
