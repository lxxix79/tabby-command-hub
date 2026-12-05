import { CommandGroup, ImportFormat, ImportedCommand, ImportedGroup } from './models'

export function decodeFileBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2))
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2))
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }

  const sampleLen = Math.min(bytes.length, 200)
  let zeroOdd = 0
  for (let i = 1; i < sampleLen; i += 2) {
    if (bytes[i] === 0) zeroOdd++
  }
  if (sampleLen > 10 && zeroOdd / (sampleLen / 2) > 0.35) {
    return new TextDecoder('utf-16le').decode(bytes)
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes)
    } catch {
      return new TextDecoder('utf-8').decode(bytes)
    }
  }
}

export function detectFormat(content: string, fileName = ''): ImportFormat {
  const lower = fileName.toLowerCase()
  const trimmed = content.trim()

  if (lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'json'
  }
  if (lower.endsWith('.qcs') || lower.endsWith('.xqc')) {
    return 'xshell'
  }
  if (lower.endsWith('.mxtmacros') || /\[Macros\]/i.test(content) || /\d+:\d+:\d+:(RETURN|SLEEPEQUAL)/i.test(content)) {
    return 'mobaxterm'
  }
  if (/^Z:"[^"]+"\s*=\s*[0-9a-fA-F]+/m.test(content) || /^\s+SEND,/m.test(content)) {
    return 'securecrt'
  }
  if (/\[QuickCommand/i.test(content) || /Command_\d+_(Label|Text)/i.test(content)) {
    return 'xshell'
  }
  if (lower.endsWith('.csv') || /^(?:group|name|command)\s*,/i.test(trimmed)) {
    return 'csv'
  }
  return 'xshell'
}

export function parseImportContent(
  content: string,
  format: ImportFormat,
  fileName = '',
): ImportedGroup[] {
  const resolved = format === 'auto' ? detectFormat(content, fileName) : format
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Imported'

  let groups: ImportedGroup[] = []
  switch (resolved) {
    case 'xshell':
      groups = parseXshell(content, baseName)
      break
    case 'mobaxterm':
      groups = parseMobaXterm(content, baseName)
      break
    case 'securecrt':
      groups = parseSecureCRT(content)
      break
    case 'json':
      groups = parseJson(content, baseName)
      break
    case 'csv':
      groups = parseCsv(content, baseName)
      break
    default:
      groups = []
  }

  return groups
    .filter(g => g.commands.length > 0)
    .map(g => ({
      ...g,
      selected: true,
      commands: g.commands.map(c => ({ ...c, selected: true })),
    }))
}

export function parseXshell(content: string, fallbackGroupName = 'Xshell'): ImportedGroup[] {
  const sections: Record<string, Record<string, string>> = {}
  let currentSection = '__root__'
  sections[currentSection] = {}

  for (const rawLine of content.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue
    const secMatch = line.match(/^\[(.+)\]$/)
    if (secMatch) {
      currentSection = secMatch[1].trim()
      if (!sections[currentSection]) sections[currentSection] = {}
      continue
    }
    const eqIdx = line.indexOf('=')
    if (eqIdx > 0) {
      const key = line.slice(0, eqIdx).trim()
      const val = line.slice(eqIdx + 1)
      sections[currentSection][key] = val
    }
  }

  const groupName =
    sections['Info']?.['Name'] ||
    sections['Common']?.['Name'] ||
    sections['QuickCommand']?.['Name'] ||
    fallbackGroupName

  const commands: ImportedCommand[] = []

  const flatBuckets: Record<string, Record<string, string>> = {}
  for (const [secName, kv] of Object.entries(sections)) {
    if (/^(quickcommand|command|item|entry)[_\s-]?\d+$/i.test(secName)) continue
    for (const [k, v] of Object.entries(kv)) {
      let m = k.match(/^(?:Command|Item|QuickCommand)[_]?(\d+)[_]?(Label|Name|Text|Command|String|SendEnter|AddCR|Type)$/i)
      if (!m) {
        m = k.match(/^(Label|Name|Text|Command|String|SendEnter|AddCR|Type)[_]?(\d+)$/i)
        if (m) {
          const idx = m[2]
          const field = m[1].toLowerCase()
          flatBuckets[idx] = flatBuckets[idx] || {}
          flatBuckets[idx][field] = v
          continue
        }
      } else {
        const idx = m[1]
        const field = m[2].toLowerCase()
        flatBuckets[idx] = flatBuckets[idx] || {}
        flatBuckets[idx][field] = v
      }
    }
  }

  const sortedFlatIndices = Object.keys(flatBuckets).sort((a, b) => Number(a) - Number(b))
  for (const idx of sortedFlatIndices) {
    const item = flatBuckets[idx]
    const rawText = item.text ?? item.command ?? item.string ?? ''
    const label = item.label ?? item.name ?? ''
    if (!rawText && !label) continue
    commands.push(normalizeImportedCommand(label, rawText, item.sendenter ?? item.addcr))
  }

  if (commands.length === 0) {
    const itemSections = Object.entries(sections)
      .filter(([secName, kv]) => {
        if (/^(info|common|version|__root__|global)$/i.test(secName)) return false
        const keys = Object.keys(kv).map(k => k.toLowerCase())
        return keys.includes('text') || keys.includes('command') || keys.includes('string')
      })
      .sort(([a], [b]) => {
        const na = parseInt(a.replace(/\D+/g, ''), 10)
        const nb = parseInt(b.replace(/\D+/g, ''), 10)
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
        return a.localeCompare(b)
      })

    for (const [secName, kv] of itemSections) {
      const lowerKv: Record<string, string> = {}
      for (const [k, v] of Object.entries(kv)) lowerKv[k.toLowerCase()] = v
      const rawText = lowerKv.text ?? lowerKv.command ?? lowerKv.string ?? ''
      const label = lowerKv.label ?? lowerKv.name ?? secName
      if (!rawText) continue
      commands.push(normalizeImportedCommand(label, rawText, lowerKv.sendenter ?? lowerKv.addcr))
    }
  }

  return [{ name: groupName, commands }]
}

function normalizeImportedCommand(label: string, rawText: string, explicitEnter?: string): ImportedCommand {
  let text = rawText.replace(/\\r\\n/g, '\n')
  let appendNewline = true

  if (explicitEnter !== undefined) {
    appendNewline = explicitEnter !== '0' && explicitEnter.toLowerCase() !== 'false'
  } else if (text.endsWith('\\r') || text.endsWith('\\n')) {
    text = text.slice(0, -2)
    appendNewline = true
  } else if (text.endsWith('\r') || text.endsWith('\n')) {
    text = text.replace(/[\r\n]+$/, '')
    appendNewline = true
  }

  return {
    name: (label || text.split('\n')[0]).trim().slice(0, 32) || 'Unnamed',
    command: text,
    appendNewline,
  }
}

export function parseMobaXterm(content: string, fallbackGroupName = 'MobaXterm'): ImportedGroup[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const hasMacroSection = lines.some(l => /^\[Macros\]$/i.test(l.trim()))
  let inMacros = !hasMacroSection

  const commands: ImportedCommand[] = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue

    const secMatch = line.match(/^\[(.+)\]$/)
    if (secMatch) {
      inMacros = secMatch[1].trim().toLowerCase() === 'macros'
      continue
    }
    if (!inMacros) continue

    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue

    const name = line.slice(0, eqIdx).trim()
    const body = line.slice(eqIdx + 1).trim()
    if (!body) continue

    const converted = decodeMobaMacroBody(body)
    if (!converted.command) continue

    commands.push({
      name: name || converted.command.slice(0, 24),
      command: converted.command,
      appendNewline: converted.appendNewline,
    })
  }

  return [{ name: fallbackGroupName, commands }]
}

function decodeMobaMacroBody(body: string): { command: string; appendNewline: boolean } {
  const tokens = body.split('|').filter(Boolean)
  let output = ''
  let endedWithReturn = false

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const parts = token.split(':')
    if (parts.length >= 4) {
      const eventType = parts[0]
      const keyCode = parseInt(parts[1], 10)
      const payload = parts.slice(3).join(':')

      if (eventType === '12') {
        output += payload
        endedWithReturn = false
      } else if (eventType === '0' && /^SLEEPEQUAL(\d+)$/i.test(payload)) {
        const ms = payload.match(/^SLEEPEQUAL(\d+)$/i)![1]
        output += `\\p(${ms})`
        endedWithReturn = false
      } else if (eventType === '258') {
        const upper = payload.toUpperCase()
        if (upper === 'RETURN' || keyCode === 13) {
          if (i === tokens.length - 1 || tokens.slice(i + 1).every(t => /SLEEPEQUAL/i.test(t))) {
            endedWithReturn = true
          } else {
            output += '\n'
            endedWithReturn = false
          }
        } else if (upper === 'TAB' || keyCode === 9) {
          output += '\\t'
          endedWithReturn = false
        } else if (upper === 'ESCAPE' || upper === 'ESC' || keyCode === 27) {
          output += '\\x1b'
          endedWithReturn = false
        } else if (upper === 'SPACE' || keyCode === 32) {
          output += ' '
          endedWithReturn = false
        } else if (payload.length === 1) {
          output += payload
          endedWithReturn = false
        } else if (keyCode >= 32 && keyCode <= 126) {
          output += String.fromCharCode(keyCode)
          endedWithReturn = false
        }
      } else if (payload) {
        output += payload
        endedWithReturn = false
      }
    } else if (/^TEXT:/i.test(token)) {
      output += token.slice(5)
      endedWithReturn = false
    } else {
      output += token
      endedWithReturn = false
    }
  }

  return {
    command: output.replace(/\n+$/, ''),
    appendNewline: endedWithReturn,
  }
}

export function parseSecureCRT(content: string): ImportedGroup[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const groups: ImportedGroup[] = []
  let currentGroup: ImportedGroup | null = null

  for (const rawLine of lines) {
    const headerMatch = rawLine.match(/^Z:"([^"]+)"\s*=\s*[0-9a-fA-F]+/)
    if (headerMatch) {
      currentGroup = {
        name: headerMatch[1].trim() || 'SecureCRT',
        commands: [],
      }
      groups.push(currentGroup)
      continue
    }

    const trimmed = rawLine.trim()
    if (!trimmed) continue

    if (/^(SEND|SEND_STRING),/i.test(trimmed)) {
      if (!currentGroup) {
        currentGroup = { name: 'SecureCRT Button Bar', commands: [] }
        groups.push(currentGroup)
      }
      const fields = splitEscapedCsv(trimmed)
      const rawCmd = fields[1] ?? ''
      const label = (fields[2] ?? '').trim()
      const desc = (fields[3] ?? '').trim()

      let cmd = rawCmd
        .replace(/\\\\r/g, '\\r')
        .replace(/\\\\n/g, '\\n')
        .replace(/\\\\t/g, '\\t')
        .replace(/\\\\p/g, '\\p')
        .replace(/\\\\e/g, '\\e')
        .replace(/\\\\033/g, '\\x1b')
        .replace(/\\\\v/g, '{{clipboard}}')

      let appendNewline = false
      if (cmd.endsWith('\\r') || cmd.endsWith('\\n')) {
        cmd = cmd.slice(0, -2)
        appendNewline = true
      }

      cmd = cmd.replace(/\\r/g, '\n')

      currentGroup.commands.push({
        name: label || cmd.split('\n')[0].slice(0, 24) || 'Unnamed',
        command: cmd,
        appendNewline,
        description: desc || undefined,
      })
    }
  }

  return groups
}

function splitEscapedCsv(line: string): string[] {
  const fields: string[] = []
  let cur = ''
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === ',') {
      cur += ','
      i++
    } else if (line[i] === ',') {
      fields.push(cur)
      cur = ''
    } else {
      cur += line[i]
    }
  }
  fields.push(cur)
  return fields
}

export function parseQuickCmdsFromConfig(configStore: any): ImportedGroup[] {
  const rawCmds = configStore?.qc?.cmds
  if (!Array.isArray(rawCmds) || rawCmds.length === 0) {
    return []
  }

  const map = new Map<string, ImportedCommand[]>()
  for (const item of rawCmds) {
    if (!item || (!item.text && !item.name)) continue
    const groupName = (item.group || 'Quick Cmds').trim()
    if (!map.has(groupName)) map.set(groupName, [])
    map.get(groupName)!.push({
      name: item.name || String(item.text).slice(0, 24),
      command: String(item.text ?? ''),
      appendNewline: item.appendCR !== false,
      selected: true,
    })
  }

  return Array.from(map.entries()).map(([name, commands]) => ({
    name,
    commands,
    selected: true,
  }))
}

export function parseJson(content: string, fallbackGroupName = 'JSON'): ImportedGroup[] {
  const data = JSON.parse(content)
  if (Array.isArray(data)) {
    if (data.length > 0 && Array.isArray(data[0]?.commands)) {
      return data.map((g: any) => ({
        name: String(g.name || fallbackGroupName),
        commands: (g.commands || []).map((c: any) => ({
          name: String(c.name || 'Unnamed'),
          command: String(c.command ?? c.text ?? ''),
          appendNewline: c.appendNewline ?? c.appendCR ?? true,
          confirm: Boolean(c.confirm),
          color: c.color || '',
          description: c.description,
        })),
      }))
    }
    return [
      {
        name: fallbackGroupName,
        commands: data.map((c: any) => ({
          name: String(c.name || 'Unnamed'),
          command: String(c.command ?? c.text ?? ''),
          appendNewline: c.appendNewline ?? c.appendCR ?? true,
          confirm: Boolean(c.confirm),
          color: c.color || '',
          description: c.description,
        })),
      },
    ]
  }

  if (data && Array.isArray(data.groups)) {
    return parseJson(JSON.stringify(data.groups), fallbackGroupName)
  }

  return []
}

export function parseCsv(content: string, fallbackGroupName = 'CSV'): ImportedGroup[] {
  const rows = parseCsvRows(content)
  if (rows.length === 0) return []

  const first = rows[0].map(c => c.trim().toLowerCase())
  const hasHeader = first.includes('command') || first.includes('name') || first.includes('group')
  const startIdx = hasHeader ? 1 : 0

  const groupIdx = hasHeader ? first.indexOf('group') : rows[0].length >= 3 ? 0 : -1
  const nameIdx = hasHeader ? first.indexOf('name') : rows[0].length >= 3 ? 1 : 0
  const cmdIdx = hasHeader ? first.indexOf('command') : rows[0].length >= 3 ? 2 : 1
  const enterIdx = hasHeader ? first.indexOf('appendnewline') : rows[0].length >= 3 ? 3 : -1
  const confirmIdx = hasHeader ? first.indexOf('confirm') : rows[0].length >= 3 ? 4 : -1
  const colorIdx = hasHeader ? first.indexOf('color') : rows[0].length >= 3 ? 5 : -1

  const map = new Map<string, ImportedCommand[]>()
  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every(c => !c.trim())) continue
    const groupName = (groupIdx >= 0 ? r[groupIdx] : '')?.trim() || fallbackGroupName
    const cmdText = (cmdIdx >= 0 ? r[cmdIdx] : r[1] ?? '').trim()
    const name = (nameIdx >= 0 ? r[nameIdx] : cmdText.slice(0, 24))?.trim()
    if (!cmdText && !name) continue

    const enterVal = enterIdx >= 0 ? (r[enterIdx] ?? 'true').trim().toLowerCase() : 'true'
    const confirmVal = confirmIdx >= 0 ? (r[confirmIdx] ?? 'false').trim().toLowerCase() : 'false'
    const colorVal = colorIdx >= 0 ? (r[colorIdx] ?? '').trim() : ''

    if (!map.has(groupName)) map.set(groupName, [])
    map.get(groupName)!.push({
      name: name || cmdText.slice(0, 24),
      command: cmdText,
      appendNewline: enterVal !== 'false' && enterVal !== '0',
      confirm: confirmVal === 'true' || confirmVal === '1',
      color: colorVal,
    })
  }

  return Array.from(map.entries()).map(([name, commands]) => ({ name, commands }))
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  const src = text.replace(/\r\n/g, '\n')

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
    } else {
      if (ch === '"') {
        inQuotes = true
      } else if (ch === ',') {
        row.push(cell)
        cell = ''
      } else if (ch === '\n') {
        row.push(cell)
        rows.push(row)
        row = []
        cell = ''
      } else {
        cell += ch
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

export function exportToJson(groups: CommandGroup[]): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      groups,
    },
    null,
    2,
  )
}

export function exportToCsv(groups: CommandGroup[]): string {
  const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = ['group,name,command,appendNewline,confirm,color']
  for (const g of groups) {
    for (const c of g.commands) {
      lines.push(
        [
          esc(g.name),
          esc(c.name),
          esc(c.command),
          c.appendNewline ? 'true' : 'false',
          c.confirm ? 'true' : 'false',
          esc(c.color || ''),
        ].join(','),
      )
    }
  }
  return '\ufeff' + lines.join('\n')
}
