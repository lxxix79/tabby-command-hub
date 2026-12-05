import { I18nKey, Language } from './i18n'

export type SendTarget = 'current' | 'current-tab' | 'all'

export interface CommandItem {
  id: string
  name: string
  command: string
  appendNewline: boolean
  confirm: boolean
  color: string
  lineDelayMs?: number
  description?: string
}

export interface CommandGroup {
  id: string
  name: string
  matchPattern?: string
  commands: CommandItem[]
}

export interface CommandHubConfig {
  language: Language
  enabled: boolean
  collapsed: boolean
  showInputBar: boolean
  inputBarHeight: number
  sendTarget: 'current' | 'current-tab'
  compactMode: boolean
  autoSwitchGroup: boolean
  confirmOnBroadcast: boolean
  defaultLineDelayMs: number
  maxHistorySize: number
  commandHistory: string[]
  activeGroupId: string
  groups: CommandGroup[]
}

export interface VariableDef {
  name: string
  defaultValue: string
}

export type ExecutionStep =
  | { type: 'text'; value: string }
  | { type: 'delay'; ms: number }

export type ImportFormat =
  | 'auto'
  | 'xshell'
  | 'mobaxterm'
  | 'securecrt'
  | 'quick-cmds'
  | 'json'
  | 'csv'

export interface ImportedCommand {
  name: string
  command: string
  appendNewline: boolean
  confirm?: boolean
  color?: string
  description?: string
  selected?: boolean
}

export interface ImportedGroup {
  name: string
  commands: ImportedCommand[]
  selected?: boolean
}

export interface ColorPreset {
  labelKey: I18nKey
  value: string
  bg: string
  border: string
  text: string
  glow: string
}

export const COLOR_PRESETS: ColorPreset[] = [
  {
    labelKey: 'colorDefault',
    value: '',
    bg: 'linear-gradient(180deg, rgba(255, 255, 255, 0.11) 0%, rgba(255, 255, 255, 0.05) 100%)',
    border: 'rgba(255, 255, 255, 0.16)',
    text: 'rgba(255, 255, 255, 0.9)',
    glow: 'inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 1px 3px rgba(0, 0, 0, 0.28)',
  },
  {
    labelKey: 'colorGreen',
    value: '#30d158',
    bg: 'linear-gradient(180deg, rgba(48, 209, 88, 0.24) 0%, rgba(48, 209, 88, 0.11) 100%)',
    border: 'rgba(48, 209, 88, 0.42)',
    text: '#6be585',
    glow: 'inset 0 1px 0 rgba(167, 243, 184, 0.34), 0 2px 6px rgba(48, 209, 88, 0.14)',
  },
  {
    labelKey: 'colorBlue',
    value: '#0a84ff',
    bg: 'linear-gradient(180deg, rgba(10, 132, 255, 0.28) 0%, rgba(10, 132, 255, 0.13) 100%)',
    border: 'rgba(10, 132, 255, 0.48)',
    text: '#64b5ff',
    glow: 'inset 0 1px 0 rgba(147, 197, 253, 0.38), 0 2px 6px rgba(10, 132, 255, 0.18)',
  },
  {
    labelKey: 'colorYellow',
    value: '#ffd60a',
    bg: 'linear-gradient(180deg, rgba(255, 214, 10, 0.22) 0%, rgba(255, 214, 10, 0.09) 100%)',
    border: 'rgba(255, 214, 10, 0.4)',
    text: '#ffe14d',
    glow: 'inset 0 1px 0 rgba(254, 240, 138, 0.32), 0 2px 6px rgba(255, 214, 10, 0.12)',
  },
  {
    labelKey: 'colorRed',
    value: '#ff453a',
    bg: 'linear-gradient(180deg, rgba(255, 69, 58, 0.25) 0%, rgba(255, 69, 58, 0.11) 100%)',
    border: 'rgba(255, 69, 58, 0.46)',
    text: '#ff7970',
    glow: 'inset 0 1px 0 rgba(254, 180, 174, 0.34), 0 2px 6px rgba(255, 69, 58, 0.16)',
  },
  {
    labelKey: 'colorPurple',
    value: '#bf5af2',
    bg: 'linear-gradient(180deg, rgba(191, 90, 242, 0.25) 0%, rgba(191, 90, 242, 0.11) 100%)',
    border: 'rgba(191, 90, 242, 0.46)',
    text: '#d896ff',
    glow: 'inset 0 1px 0 rgba(233, 213, 255, 0.34), 0 2px 6px rgba(191, 90, 242, 0.16)',
  },
]

const LEGACY_COLOR_MAP: Record<string, string> = {
  '#22c55e': '#30d158',
  '#3b82f6': '#0a84ff',
  '#eab308': '#ffd60a',
  '#ef4444': '#ff453a',
  '#a855f7': '#bf5af2',
}

export function getCommandTileStyle(colorValue: string): {
  background: string
  borderColor: string
  color: string
  boxShadow: string
} {
  const normalized = LEGACY_COLOR_MAP[(colorValue || '').toLowerCase()] ?? colorValue
  const preset = COLOR_PRESETS.find(c => c.value === normalized)
  if (preset) {
    return {
      background: preset.bg,
      borderColor: preset.border,
      color: preset.text,
      boxShadow: preset.glow,
    }
  }
  const hex = /^#([0-9a-fA-F]{6})$/.exec(normalized || '')
  if (hex) {
    const r = parseInt(hex[1].slice(0, 2), 16)
    const g = parseInt(hex[1].slice(2, 4), 16)
    const b = parseInt(hex[1].slice(4, 6), 16)
    return {
      background: `linear-gradient(180deg, rgba(${r}, ${g}, ${b}, 0.25) 0%, rgba(${r}, ${g}, ${b}, 0.11) 100%)`,
      borderColor: `rgba(${r}, ${g}, ${b}, 0.45)`,
      color: normalized,
      boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.26), 0 2px 6px rgba(0, 0, 0, 0.22)',
    }
  }
  const def = COLOR_PRESETS[0]
  return {
    background: def.bg,
    borderColor: def.border,
    color: def.text,
    boxShadow: def.glow,
  }
}

export function generateId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export const DEFAULT_CONFIG: CommandHubConfig = {
  language: 'zh',
  enabled: true,
  collapsed: false,
  showInputBar: true,
  inputBarHeight: 38,
  sendTarget: 'current',
  compactMode: false,
  autoSwitchGroup: true,
  confirmOnBroadcast: false,
  defaultLineDelayMs: 120,
  maxHistorySize: 100,
  commandHistory: [],
  activeGroupId: 'grp_default',
  groups: [
    {
      id: 'grp_default',
      name: 'default',
      matchPattern: '',
      commands: [
        {
          id: 'cmd_cli',
          name: 'cli',
          command: 'ls -lah',
          appendNewline: true,
          confirm: false,
          color: '#30d158',
        },
        {
          id: 'cmd_stat',
          name: 'stat',
          command: 'df -h\nfree -h',
          appendNewline: true,
          confirm: false,
          color: '#0a84ff',
        },
        {
          id: 'cmd_tail',
          name: 'tail',
          command: 'tail -n {{lines:100}} -f {{file:/var/log/syslog}}',
          appendNewline: true,
          confirm: false,
          color: '#0a84ff',
        },
        {
          id: 'cmd_grep',
          name: 'grep',
          command: 'grep -rn "',
          appendNewline: false,
          confirm: false,
          color: '',
        },
        {
          id: 'cmd_ctrlc',
          name: 'Ctrl+C',
          command: '\\x03',
          appendNewline: false,
          confirm: false,
          color: '#ffd60a',
        },
        {
          id: 'cmd_reboot',
          name: 'reboot',
          command: 'sudo reboot',
          appendNewline: true,
          confirm: true,
          color: '#ff453a',
        },
      ],
    },
  ],
}

const VAR_REGEX = /\{\{([^}:]+?)(?::([^}]*))?\}\}/g

export function extractVariables(template: string): VariableDef[] {
  const seen = new Set<string>()
  const result: VariableDef[] = []
  let match: RegExpExecArray | null
  VAR_REGEX.lastIndex = 0
  while ((match = VAR_REGEX.exec(template)) !== null) {
    const name = match[1].trim()
    const defaultValue = match[2] ?? ''
    if (name && !seen.has(name)) {
      seen.add(name)
      result.push({ name, defaultValue })
    }
  }
  return result
}

export function substituteVariables(template: string, values: Record<string, string>): string {
  return template.replace(VAR_REGEX, (_, rawName: string, rawDef?: string) => {
    const name = rawName.trim()
    if (Object.prototype.hasOwnProperty.call(values, name)) {
      return values[name]
    }
    return rawDef ?? ''
  })
}

export function parseExecutionSteps(
  rawCommand: string,
  appendNewline: boolean,
  lineDelayMs: number,
  parseEscapes = true,
): ExecutionStep[] {
  const normalized = rawCommand.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const steps: ExecutionStep[] = []

  const pushSegmentWithEscapes = (segment: string) => {
    let buffer = ''
    let i = 0
    while (i < segment.length) {
      if (segment[i] === '\\' && i + 1 < segment.length) {
        const next = segment[i + 1]
        if (next === 'p') {
          if (buffer) {
            steps.push({ type: 'text', value: buffer })
            buffer = ''
          }
          const customMatch = segment.slice(i + 2).match(/^\((\d+)\)/)
          if (customMatch) {
            steps.push({ type: 'delay', ms: parseInt(customMatch[1], 10) })
            i += 2 + customMatch[0].length
          } else {
            steps.push({ type: 'delay', ms: 1000 })
            i += 2
          }
          continue
        }
        if (next === 'r') {
          buffer += '\r'
          i += 2
          continue
        }
        if (next === 'n') {
          buffer += '\n'
          i += 2
          continue
        }
        if (next === 't') {
          buffer += '\t'
          i += 2
          continue
        }
        if (next === 'e') {
          buffer += '\x1b'
          i += 2
          continue
        }
        if (next === '\\') {
          buffer += '\\'
          i += 2
          continue
        }
        if (next === 'x' && /^[0-9a-fA-F]{2}/.test(segment.slice(i + 2, i + 4))) {
          const code = parseInt(segment.slice(i + 2, i + 4), 16)
          buffer += String.fromCharCode(code)
          i += 4
          continue
        }
        if (next === '0' && /^[0-7]{2}/.test(segment.slice(i + 2, i + 4))) {
          const code = parseInt(segment.slice(i + 1, i + 4), 8)
          buffer += String.fromCharCode(code)
          i += 4
          continue
        }
      }
      buffer += segment[i]
      i++
    }
    if (buffer) {
      steps.push({ type: 'text', value: buffer })
    }
  }

  lines.forEach((line, idx) => {
    const isLast = idx === lines.length - 1
    if (parseEscapes) {
      pushSegmentWithEscapes(line)
    } else if (line) {
      steps.push({ type: 'text', value: line })
    }
    if (!isLast) {
      steps.push({ type: 'text', value: '\r' })
      if (lineDelayMs > 0) {
        steps.push({ type: 'delay', ms: lineDelayMs })
      }
    } else if (appendNewline) {
      steps.push({ type: 'text', value: '\r' })
    }
  })

  return steps
}
