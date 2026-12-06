import { CommandGroup, ImportFormat, ImportedCommand, ImportedGroup } from './models'

declare const require: any

interface ZipEntry {
  path: string
  data: Uint8Array
}

function getNodeZlib(): any {
  try {
    return typeof require === 'function' ? require('zlib') : null
  } catch {
    return null
  }
}

export function isZipBuffer(buffer: ArrayBuffer | Uint8Array): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  )
}

function decodeZipEntryPath(nameBytes: Uint8Array, isUtf8Flag: boolean): string {
  if (isUtf8Flag) {
    return new TextDecoder('utf-8').decode(nameBytes)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(nameBytes)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(nameBytes)
    } catch {
      return new TextDecoder('utf-8').decode(nameBytes)
    }
  }
}

export function extractZipEntries(buffer: ArrayBuffer | Uint8Array): ZipEntry[] {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  if (bytes.length < 22) return []

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const minPos = Math.max(0, bytes.length - 65557)
  let eocdPos = -1
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i
      break
    }
  }
  if (eocdPos < 0) return []

  const totalEntries = view.getUint16(eocdPos + 10, true)
  let cursor = view.getUint32(eocdPos + 16, true)
  const zlib = getNodeZlib()
  const entries: ZipEntry[] = []

  for (let idx = 0; idx < totalEntries && cursor + 46 <= bytes.length; idx++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break

    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const compSize = view.getUint32(cursor + 20, true)
    const fnLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + fnLen)
    const entryPath = decodeZipEntryPath(nameBytes, (flags & 0x0800) !== 0)
    cursor += 46 + fnLen + extraLen + commentLen

    if (entryPath.endsWith('/') || (flags & 0x01) !== 0) continue
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      continue
    }

    const localFnLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localFnLen + localExtraLen
    if (dataStart + compSize > bytes.length) continue

    const compSlice = bytes.subarray(dataStart, dataStart + compSize)
    try {
      if (method === 0) {
        entries.push({ path: entryPath, data: compSlice })
      } else if (method === 8 && zlib?.inflateRawSync) {
        const raw = zlib.inflateRawSync(compSlice, { maxOutputLength: 10 * 1024 * 1024 })
        entries.push({
          path: entryPath,
          data: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
        })
      }
    } catch {
      // skip corrupted entry
    }
  }

  return entries
}

export function decodeFileBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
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

function extractGroupNameFromArchivePath(entryPath: string, fallbackName: string): string {
  const parts = entryPath.replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length === 0) return fallbackName
  const fileName = parts[parts.length - 1]
  const fileBase = fileName.replace(/\.[^.]+$/, '')
  const dirs = parts.slice(0, -1)

  if (dirs.length === 0) {
    return fileBase || fallbackName
  }

  const lowerBase = fileBase.toLowerCase()
  const lastDirLower = dirs[dirs.length - 1].toLowerCase()
  if (
    !fileBase ||
    lowerBase === 'commands' ||
    lowerBase === 'quickbutton' ||
    lowerBase === 'quickcommands' ||
    lowerBase === 'default' ||
    lowerBase === lastDirLower
  ) {
    return dirs.join(' / ')
  }
  return [...dirs, fileBase].join(' / ')
}

export function parseImportBuffer(
  buffer: ArrayBuffer,
  format: ImportFormat,
  fileName = '',
): ImportedGroup[] {
  const bytes = new Uint8Array(buffer)
  if (isZipBuffer(bytes)) {
    const entries = extractZipEntries(bytes)
    const baseName = fileName.replace(/\.[^.]+$/, '') || 'Xshell'
    const groups: ImportedGroup[] = []

    const qblEntries = entries.filter(e => /\.(qbl|ini|txt)$/i.test(e.path))
    const targetEntries = qblEntries.length > 0 ? qblEntries : entries

    for (const entry of targetEntries) {
      const text = decodeFileBuffer(entry.data)
      if (!text.trim()) continue
      const groupName = extractGroupNameFromArchivePath(entry.path, baseName)
      const parsed =
        format === 'auto' || format === 'xshell'
          ? parseXshell(text, groupName)
          : parseImportContent(text, format, groupName)
      for (const g of parsed) {
        if (g.commands.length > 0) {
          groups.push({
            ...g,
            name: g.name || groupName,
          })
        }
      }
    }

    groups.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    return groups.map(g => ({
      ...g,
      selected: true,
      commands: g.commands.map(c => ({ ...c, selected: true })),
    }))
  }

  const text = decodeFileBuffer(bytes)
  return parseImportContent(text, format, fileName)
}

function isValidJsonObjectOrArray(trimmed: string): boolean {
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false
  try {
    const parsed = JSON.parse(trimmed)
    return typeof parsed === 'object' && parsed !== null
  } catch {
    return false
  }
}

export function detectFormat(content: string, fileName = ''): ImportFormat {
  const lower = fileName.toLowerCase()
  const trimmed = content.trim()

  if (lower.endsWith('.json') || isValidJsonObjectOrArray(trimmed)) {
    return 'json'
  }
  if (lower.endsWith('.qbl') || lower.endsWith('.qblx') || lower.endsWith('.qcs') || lower.endsWith('.xqc')) {
    return 'xshell'
  }
  if (
    lower.endsWith('.mxtmacros') ||
    lower.endsWith('.mobaconf') ||
    /^\[Macros(?:_[^\]]+)?\]/im.test(content) ||
    /\d+:\d+:\d+:(RETURN|SLEEPEQUAL)/i.test(content) ||
    /__PIPE__(?:TEXT|KEY|SLEEP|WAIT|12:|258:)/i.test(content)
  ) {
    return 'mobaxterm'
  }
  if (
    /^Z:"[^"]+"\s*=\s*[0-9a-fA-F]+/m.test(content) ||
    /^\s*(?:SEND|SEND_STRING),/m.test(content) ||
    /<key\s+name="ButtonBarV\d+"/i.test(content)
  ) {
    return 'securecrt'
  }
  if (
    /\[QuickButton\]/i.test(content) ||
    /^Button_\d+\s*=/im.test(content) ||
    /\[QuickCommand/i.test(content) ||
    /Command_\d+_(Label|Text)/i.test(content)
  ) {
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

  // 1. Standard Xshell .qbl format: [QuickButton] Button_N=Label\n[1,5]command\r
  const quickButtonEntries: Array<{ idx: number; val: string }> = []
  for (const [secName, kv] of Object.entries(sections)) {
    const isQuickBtnSec = /^quickbutton$/i.test(secName)
    for (const [k, v] of Object.entries(kv)) {
      const btnMatch = k.match(/^Button_(\d+)$/i)
      if (btnMatch && (isQuickBtnSec || /^__root__$/i.test(secName) || /\\n\[\d+/.test(v))) {
        quickButtonEntries.push({ idx: Number(btnMatch[1]), val: v })
      }
    }
  }

  if (quickButtonEntries.length > 0) {
    quickButtonEntries.sort((a, b) => a.idx - b.idx)
    for (const entry of quickButtonEntries) {
      const parsed = parseXshellQuickButtonValue(entry.val)
      if (parsed) commands.push(parsed)
    }
    if (commands.length > 0) {
      return [{ name: groupName, commands }]
    }
  }

  // 2. Fallback: Flat indexed keys like Command_0_Label / Label_0 + Command_0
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

  // 3. Fallback: Section-per-command like [Command_0] Label=... Text=...
  if (commands.length === 0) {
    const itemSections = Object.entries(sections)
      .filter(([secName, kv]) => {
        if (/^(info|common|version|__root__|global|quickbutton)$/i.test(secName)) return false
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

function parseXshellQuickButtonValue(rawValue: string): ImportedCommand | null {
  if (!rawValue) return null

  let label = ''
  let body = rawValue

  const nlIdx = rawValue.indexOf('\\n')
  if (nlIdx >= 0) {
    label = rawValue.slice(0, nlIdx).trim()
    body = rawValue.slice(nlIdx + 2)
  }

  // Strip Xshell action header like [1], [1,5], [1,0]
  const headerMatch = body.match(/^\[(\d+)(?:,([^\]]*))?\]/)
  if (headerMatch) {
    body = body.slice(headerMatch[0].length)
  }

  if (!body && !label) return null

  // Normalize double-escaped Xshell control sequences (e.g. \\r, \\n, \\t, \\p, \\x03)
  let text = body
    .replace(/\\\\r\\\\n/g, '\\r\\n')
    .replace(/\\\\r/g, '\\r')
    .replace(/\\\\n/g, '\\n')
    .replace(/\\\\t/g, '\\t')
    .replace(/\\\\p/g, '\\p')
    .replace(/\\\\e/g, '\\e')
    .replace(/\\\\x([0-9a-fA-F]{2})/g, '\\x$1')

  // Determine trailing newline/CR in Xshell command text
  let appendNewline = false

  if (text.endsWith('\\r\\n')) {
    text = text.slice(0, -4)
    appendNewline = true
  } else if (text.endsWith('\\r') || text.endsWith('\\n')) {
    text = text.slice(0, -2)
    appendNewline = true
  } else if (text.endsWith('\r\n') || text.endsWith('\r') || text.endsWith('\n')) {
    text = text.replace(/[\r\n]+$/, '')
    appendNewline = true
  }

  // Convert internal escaped line breaks to real newlines for multiline execution
  text = text.replace(/\\r\\n/g, '\n').replace(/\\r/g, '\n').replace(/\\n/g, '\n')

  if (!text) return null

  return {
    name: (label || text.split('\n')[0]).trim().slice(0, 32) || 'Unnamed',
    command: text,
    appendNewline,
  }
}

function normalizeImportedCommand(label: string, rawText: string, explicitEnter?: string): ImportedCommand {
  let text = rawText
  let appendNewline = false

  if (explicitEnter !== undefined) {
    appendNewline = explicitEnter !== '0' && explicitEnter.toLowerCase() !== 'false'
  } else if (text.endsWith('\\r\\n')) {
    text = text.slice(0, -4)
    appendNewline = true
  } else if (text.endsWith('\\r') || text.endsWith('\\n')) {
    text = text.slice(0, -2)
    appendNewline = true
  } else if (text.endsWith('\r') || text.endsWith('\n')) {
    text = text.replace(/[\r\n]+$/, '')
    appendNewline = true
  } else {
    appendNewline = true
  }

  text = text.replace(/\\r\\n/g, '\n').replace(/\\r/g, '\n')

  return {
    name: (label || text.split('\n')[0]).trim().slice(0, 32) || 'Unnamed',
    command: text,
    appendNewline,
  }
}

export function parseMobaXterm(content: string, fallbackGroupName = 'MobaXterm'): ImportedGroup[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const hasMacroSection = lines.some(l => /^\[Macros(?:_[^\]]+)?\]$/i.test(l.trim()))
  let currentGroupName: string | null = hasMacroSection ? null : fallbackGroupName

  const groupMap = new Map<string, ImportedCommand[]>()

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue

    const secMatch = line.match(/^\[(.+)\]$/)
    if (secMatch) {
      const sec = secMatch[1].trim()
      if (/^macros$/i.test(sec)) {
        currentGroupName = fallbackGroupName
      } else {
        const subMatch = sec.match(/^macros[_:\s-]+(.+)$/i)
        currentGroupName = subMatch ? `${fallbackGroupName} / ${subMatch[1].trim()}` : null
      }
      continue
    }
    if (!currentGroupName) continue

    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue

    const name = line.slice(0, eqIdx).trim()
    const body = line.slice(eqIdx + 1).trim()
    if (!body) continue

    const converted = decodeMobaMacroBody(body)
    if (!converted.command) continue

    if (!groupMap.has(currentGroupName)) groupMap.set(currentGroupName, [])
    groupMap.get(currentGroupName)!.push({
      name: name || converted.command.slice(0, 24),
      command: converted.command,
      appendNewline: converted.appendNewline,
    })
  }

  return Array.from(groupMap.entries()).map(([name, commands]) => ({ name, commands }))
}

function decodeMobaMacroBody(body: string): { command: string; appendNewline: boolean } {
  const normalized = body.replace(/\s*__PIPE__\s*/g, '|')
  const tokens = normalized.split('|').filter(Boolean)
  let output = ''
  let endedWithReturn = false

  const isTrailingNonInput = (rest: string[]) =>
    rest.every(t => /SLEEPEQUAL|^SLEEP:|^WAIT:/i.test(t.trim()))

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].trim()
    if (!token) continue

    const parts = token.split(':')
    if (parts.length >= 4 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
      const eventType = parts[0]
      const keyCode = parseInt(parts[1], 10)
      const payload = parts.slice(3).join(':')

      if (eventType === '12') {
        const upper = payload.trim().toUpperCase()
        if (upper === 'RETURN' || upper === 'ENTER') {
          if (i === tokens.length - 1 || isTrailingNonInput(tokens.slice(i + 1))) {
            endedWithReturn = true
          } else {
            output += '\n'
            endedWithReturn = false
          }
        } else {
          output += payload
          endedWithReturn = false
        }
      } else if (eventType === '0' && /^SLEEPEQUAL(\d+)$/i.test(payload)) {
        const ms = payload.match(/^SLEEPEQUAL(\d+)$/i)![1]
        output += `\\p(${ms})`
        endedWithReturn = false
      } else if (eventType === '258') {
        const upper = payload.toUpperCase()
        if (upper === 'RETURN' || upper === 'ENTER' || keyCode === 13) {
          if (i === tokens.length - 1 || isTrailingNonInput(tokens.slice(i + 1))) {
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
    } else if (/^(?:KEY|KEYPRESS):/i.test(token)) {
      const keyName = token.replace(/^(?:KEY|KEYPRESS):/i, '').trim().toUpperCase()
      if (keyName === 'RETURN' || keyName === 'ENTER' || keyName === 'C-M') {
        if (i === tokens.length - 1 || isTrailingNonInput(tokens.slice(i + 1))) {
          endedWithReturn = true
        } else {
          output += '\n'
          endedWithReturn = false
        }
      } else if (keyName === 'TAB') {
        output += '\\t'
        endedWithReturn = false
      } else if (keyName === 'ESC' || keyName === 'ESCAPE') {
        output += '\\x1b'
        endedWithReturn = false
      } else if (keyName === 'SPACE') {
        output += ' '
        endedWithReturn = false
      }
    } else if (/^SLEEP:(\d+)$/i.test(token)) {
      const ms = token.match(/^SLEEP:(\d+)$/i)![1]
      output += `\\p(${ms})`
      endedWithReturn = false
    } else if (/^WAIT(?:FOR)?:/i.test(token)) {
      // Wait-for-pattern prompt is not a command payload; skip cleanly
      continue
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
  if (/<key\s+name="ButtonBarV\d+"/i.test(content)) {
    const xmlGroups = parseSecureCRTXml(content)
    if (xmlGroups.length > 0) return xmlGroups
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const groups: ImportedGroup[] = []
  let currentGroup: ImportedGroup | null = null

  for (const rawLine of lines) {
    const headerMatch = rawLine.match(/^Z:"([^"]+)"\s*=\s*[0-9a-fA-F]+(.*)$/)
    if (headerMatch) {
      currentGroup = {
        name: headerMatch[1].trim() || 'SecureCRT',
        commands: [],
      }
      groups.push(currentGroup)
      const trailing = headerMatch[2]?.trim()
      if (trailing && /^(SEND|SEND_STRING),/i.test(trailing)) {
        const inlineCmd = parseSecureCRTSendLine(trailing)
        if (inlineCmd) currentGroup.commands.push(inlineCmd)
      }
      continue
    }

    const trimmed = rawLine.trim()
    if (!trimmed) continue

    if (/^(SEND|SEND_STRING),/i.test(trimmed)) {
      if (!currentGroup) {
        currentGroup = { name: 'SecureCRT Button Bar', commands: [] }
        groups.push(currentGroup)
      }
      const cmd = parseSecureCRTSendLine(trimmed)
      if (cmd) currentGroup.commands.push(cmd)
    }
  }

  return groups
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function parseSecureCRTXml(content: string): ImportedGroup[] {
  const groups: ImportedGroup[] = []
  const keyRegex = /<key\s+name="ButtonBarV\d+"[^>]*>([\s\S]*?)<\/key>/gi
  let keyMatch: RegExpExecArray | null

  while ((keyMatch = keyRegex.exec(content)) !== null) {
    const keyBody = keyMatch[1]
    const arrayRegex = /<array\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/array>/gi
    let arrMatch: RegExpExecArray | null

    while ((arrMatch = arrayRegex.exec(keyBody)) !== null) {
      const barName = unescapeXmlEntities(arrMatch[1]).trim() || 'SecureCRT'
      const arrBody = arrMatch[2]
      const strRegex = /<string[^>]*>([\s\S]*?)<\/string>/gi
      let strMatch: RegExpExecArray | null
      const commands: ImportedCommand[] = []

      while ((strMatch = strRegex.exec(arrBody)) !== null) {
        const line = unescapeXmlEntities(strMatch[1]).trim()
        if (/^(SEND|SEND_STRING),/i.test(line)) {
          const cmd = parseSecureCRTSendLine(line)
          if (cmd) commands.push(cmd)
        }
      }

      if (commands.length > 0) {
        groups.push({ name: barName, commands })
      }
    }
  }

  return groups
}

function parseSecureCRTSendLine(line: string): ImportedCommand | null {
  const fields = splitEscapedCsv(line)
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
  if (cmd.endsWith('\\r\\n')) {
    cmd = cmd.slice(0, -4)
    appendNewline = true
  } else if (cmd.endsWith('\\r') || cmd.endsWith('\\n')) {
    cmd = cmd.slice(0, -2)
    appendNewline = true
  }

  cmd = cmd.replace(/\\r\\n/g, '\n').replace(/\\r/g, '\n')
  if (!cmd && !label) return null

  return {
    name: label || cmd.split('\n')[0].slice(0, 24) || 'Unnamed',
    command: cmd,
    appendNewline,
    description: desc || undefined,
  }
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
