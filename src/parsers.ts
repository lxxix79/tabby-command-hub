import * as zlib from 'zlib'
import { CommandGroup, ImportFormat, ImportedCommand, ImportedGroup } from './models'

declare const require: any
declare const Buffer: any
declare const process: any

interface ZipEntry {
  path: string
  data: Uint8Array
}

interface RawZipEntry {
  path: string
  method: number
  flags: number
  compSlice: Uint8Array
}

interface ZipExtractReport {
  entries: ZipEntry[]
  hasEncrypted: boolean
}

function getNodeModule(name: string): any {
  try {
    const gReq = (globalThis as any)?.require
    if (typeof gReq === 'function') {
      return gReq(name)
    }
  } catch {
    // ignore
  }
  try {
    // Avoid static webpack bundling for optional Node runtime modules
    const evalReq = eval('require')
    if (typeof evalReq === 'function') {
      return evalReq(name)
    }
  } catch {
    // ignore
  }
  return null
}

function getNodeZlib(): any {
  if (zlib && typeof (zlib as any).inflateRawSync === 'function') {
    return zlib
  }
  return getNodeModule('zlib')
}

function toNodeBuffer(bytes: Uint8Array): any {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  return bytes
}

function inflateRawSyncSafe(compSlice: Uint8Array): Uint8Array | null {
  const z = getNodeZlib()
  if (!z) return null
  const input = toNodeBuffer(compSlice)
  if (typeof z.inflateRawSync === 'function') {
    try {
      const raw = z.inflateRawSync(input, { maxOutputLength: 20 * 1024 * 1024 })
      return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    } catch {
      try {
        const raw = z.inflateRawSync(input)
        return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
      } catch {
        // fall through to zlib-wrapped inflate
      }
    }
  }
  if (typeof z.inflateSync === 'function') {
    try {
      const raw = z.inflateSync(input)
      return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    } catch {
      // ignore
    }
  }
  return null
}

async function decompressWebStream(
  data: Uint8Array,
  format: 'deflate-raw' | 'deflate' | 'gzip',
): Promise<Uint8Array | null> {
  const DS = (globalThis as any)?.DecompressionStream
  if (typeof DS !== 'function') return null
  try {
    const ds = new DS(format)
    const writer = ds.writable.getWriter()
    const writePromise = writer.write(data).then(() => writer.close())
    const reader = ds.readable.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
        chunks.push(chunk)
        total += chunk.byteLength
        if (total > 20 * 1024 * 1024) {
          await reader.cancel()
          return null
        }
      }
    }
    await writePromise.catch(() => {})
    const out = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      out.set(c, offset)
      offset += c.byteLength
    }
    return out
  } catch {
    return null
  }
}

async function inflateRawAsyncSafe(compSlice: Uint8Array): Promise<Uint8Array | null> {
  const syncRes = inflateRawSyncSafe(compSlice)
  if (syncRes) return syncRes
  const rawWeb = await decompressWebStream(compSlice, 'deflate-raw')
  if (rawWeb) return rawWeb
  return decompressWebStream(compSlice, 'deflate')
}

function isGzipBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 10 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

function isZlibStreamBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false
  const cmf = bytes[0]
  const flg = bytes[1]
  return (cmf & 0x0f) === 8 && (cmf >> 4) <= 7 && ((cmf * 256 + flg) % 31) === 0
}

function isTarBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false
  const magic = String.fromCharCode(bytes[257], bytes[258], bytes[259], bytes[260], bytes[261])
  return magic === 'ustar'
}

function isOtherKnownArchive(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false
  // 7z: 37 7A BC AF 27 1C
  if (bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf && bytes[4] === 0x27 && bytes[5] === 0x1c) {
    return true
  }
  // RAR: Rar!
  if (bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21) {
    return true
  }
  // MS-CAB: MSCF
  if (bytes[0] === 0x4d && bytes[1] === 0x53 && bytes[2] === 0x43 && bytes[3] === 0x46) {
    return true
  }
  // BZip2: BZh
  if (bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68) {
    return true
  }
  // XZ: FD 37 7A 58 5A 00
  if (bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a && bytes[3] === 0x58 && bytes[4] === 0x5a && bytes[5] === 0x00) {
    return true
  }
  return false
}

function findFirstLocalHeaderOffset(bytes: Uint8Array, maxScan = 65536): number {
  const limit = Math.min(bytes.length - 4, maxScan)
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      return i
    }
  }
  return -1
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  if (bytes.length < 22) return -1
  const minPos = Math.max(0, bytes.length - 65557)
  let fallbackPos = -1
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true)
      if (i + 22 + commentLen === bytes.length) {
        return i
      }
      if (fallbackPos < 0 && i + 22 + commentLen <= bytes.length) {
        fallbackPos = i
      }
    }
  }
  return fallbackPos
}

export function isZipBuffer(buffer: ArrayBuffer | Uint8Array): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  if (bytes.length < 4) return false
  if (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (
      (bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08) ||
      (bytes[2] === 0x30 && bytes[3] === 0x30) // PK00 split-single-segment ZIP
    )
  ) {
    return true
  }
  // Support ZIP archives with a custom preamble/header before PK\x03\x04
  if (bytes.length >= 22) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const eocd = findEocdOffset(bytes, view)
    if (eocd >= 0 && findFirstLocalHeaderOffset(bytes) >= 0) {
      return true
    }
  }
  return false
}

function decodeZipEntryPath(nameBytes: Uint8Array, isUtf8Flag: boolean): string {
  const clean = (s: string) => s.replace(/\0+$/, '').replace(/\\/g, '/')
  if (isUtf8Flag) {
    return clean(new TextDecoder('utf-8').decode(nameBytes))
  }
  try {
    return clean(new TextDecoder('utf-8', { fatal: true }).decode(nameBytes))
  } catch {
    try {
      return clean(new TextDecoder('gb18030').decode(nameBytes))
    } catch {
      return clean(new TextDecoder('utf-8').decode(nameBytes))
    }
  }
}

function readUint64LEAsNumber(view: DataView, offset: number): number {
  const low = view.getUint32(offset, true)
  const high = view.getUint32(offset + 4, true)
  return high * 0x100000000 + low
}

function parseZipExtraFields(
  bytes: Uint8Array,
  view: DataView,
  extraStart: number,
  extraLen: number,
  needUncompSize: boolean,
  needCompSize: boolean,
  needLocalOffset: boolean,
): { unicodePath?: string; compSize?: number; localOffset?: number } {
  const result: { unicodePath?: string; compSize?: number; localOffset?: number } = {}
  const end = Math.min(bytes.length, extraStart + extraLen)
  let pos = extraStart
  while (pos + 4 <= end) {
    const headerId = view.getUint16(pos, true)
    const dataSize = view.getUint16(pos + 2, true)
    const dataPos = pos + 4
    if (dataPos + dataSize > end) break

    if (headerId === 0x0001) {
      // ZIP64 Extended Information Extra Field
      let p = dataPos
      if (needUncompSize && p + 8 <= dataPos + dataSize) {
        p += 8
      }
      if (needCompSize && p + 8 <= dataPos + dataSize) {
        result.compSize = readUint64LEAsNumber(view, p)
        p += 8
      }
      if (needLocalOffset && p + 8 <= dataPos + dataSize) {
        result.localOffset = readUint64LEAsNumber(view, p)
      }
    } else if (headerId === 0x7075 && dataSize > 5) {
      // Info-ZIP Unicode Path Extra Field: version (1) + nameCRC32 (4) + utf8 name
      const version = bytes[dataPos]
      if (version === 1) {
        const utf8Name = new TextDecoder('utf-8').decode(bytes.subarray(dataPos + 5, dataPos + dataSize))
        const cleaned = utf8Name.replace(/\0+$/, '').replace(/\\/g, '/')
        if (cleaned) result.unicodePath = cleaned
      }
    }

    pos = dataPos + dataSize
  }
  return result
}

function parseCentralDirectoryRawEntries(bytes: Uint8Array): { rawEntries: RawZipEntry[]; hasEncrypted: boolean } {
  const rawEntries: RawZipEntry[] = []
  let hasEncrypted = false
  if (bytes.length < 22) return { rawEntries, hasEncrypted }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocdPos = findEocdOffset(bytes, view)
  if (eocdPos < 0) return { rawEntries, hasEncrypted }

  let totalEntries = view.getUint16(eocdPos + 10, true) || view.getUint16(eocdPos + 8, true)
  let cdSize = view.getUint32(eocdPos + 12, true)
  let cdOffset = view.getUint32(eocdPos + 16, true)

  // Support ZIP64 EOCD Locator (0x07064b50) & ZIP64 EOCD (0x06064b50)
  if (
    (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) &&
    eocdPos >= 20 &&
    view.getUint32(eocdPos - 20, true) === 0x07064b50
  ) {
    const zip64EocdOffset = readUint64LEAsNumber(view, eocdPos - 12)
    if (
      zip64EocdOffset >= 0 &&
      zip64EocdOffset + 56 <= bytes.length &&
      view.getUint32(zip64EocdOffset, true) === 0x06064b50
    ) {
      totalEntries = readUint64LEAsNumber(view, zip64EocdOffset + 32)
      cdSize = readUint64LEAsNumber(view, zip64EocdOffset + 40)
      cdOffset = readUint64LEAsNumber(view, zip64EocdOffset + 48)
    }
  }

  // Handle archives with a leading preamble before the ZIP payload
  let baseOffset = 0
  if (
    cdOffset + 4 > bytes.length ||
    view.getUint32(cdOffset, true) !== 0x02014b50
  ) {
    const candidateCd = eocdPos - cdSize
    if (
      candidateCd >= 0 &&
      candidateCd + 4 <= bytes.length &&
      view.getUint32(candidateCd, true) === 0x02014b50
    ) {
      baseOffset = candidateCd - cdOffset
      cdOffset = candidateCd
    }
  }

  let cursor = cdOffset
  for (let idx = 0; idx < totalEntries && cursor + 46 <= bytes.length; idx++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break

    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    let compSize = view.getUint32(cursor + 20, true)
    const uncompSize = view.getUint32(cursor + 24, true)
    const fnLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const externalAttr = view.getUint32(cursor + 38, true)
    let localOffset = view.getUint32(cursor + 42, true)

    const nameStart = cursor + 46
    const extraStart = nameStart + fnLen
    const nameBytes = bytes.subarray(nameStart, Math.min(bytes.length, extraStart))
    let entryPath = decodeZipEntryPath(nameBytes, (flags & 0x0800) !== 0)

    if (extraLen > 0 && extraStart + extraLen <= bytes.length) {
      const extraInfo = parseZipExtraFields(
        bytes,
        view,
        extraStart,
        extraLen,
        uncompSize === 0xffffffff,
        compSize === 0xffffffff,
        localOffset === 0xffffffff,
      )
      if (extraInfo.unicodePath) entryPath = extraInfo.unicodePath
      if (extraInfo.compSize !== undefined) compSize = extraInfo.compSize
      if (extraInfo.localOffset !== undefined) localOffset = extraInfo.localOffset
    }

    cursor += 46 + fnLen + extraLen + commentLen

    const isDosDir = (externalAttr & 0x10) !== 0 && compSize === 0 && uncompSize === 0
    if (!entryPath || entryPath.endsWith('/') || isDosDir) continue
    if ((flags & 0x01) !== 0) {
      hasEncrypted = true
      continue
    }

    let resolvedLocal = localOffset + baseOffset
    if (
      resolvedLocal < 0 ||
      resolvedLocal + 30 > bytes.length ||
      view.getUint32(resolvedLocal, true) !== 0x04034b50
    ) {
      if (localOffset + 30 <= bytes.length && view.getUint32(localOffset, true) === 0x04034b50) {
        resolvedLocal = localOffset
      } else {
        continue
      }
    }

    const localFnLen = view.getUint16(resolvedLocal + 26, true)
    const localExtraLen = view.getUint16(resolvedLocal + 28, true)
    const dataStart = resolvedLocal + 30 + localFnLen + localExtraLen
    if (dataStart < 0 || dataStart + compSize > bytes.length) continue

    rawEntries.push({
      path: entryPath,
      method,
      flags,
      compSlice: bytes.subarray(dataStart, dataStart + compSize),
    })
  }

  return { rawEntries, hasEncrypted }
}

function findNextZipRecordOffset(bytes: Uint8Array, start: number): number {
  for (let i = start; i + 4 <= bytes.length; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b) {
      const b2 = bytes[i + 2]
      const b3 = bytes[i + 3]
      if (
        (b2 === 0x03 && b3 === 0x04) || // Local file header
        (b2 === 0x01 && b3 === 0x02) || // Central directory header
        (b2 === 0x05 && b3 === 0x06) || // EOCD
        (b2 === 0x07 && b3 === 0x08)    // Data descriptor signature
      ) {
        return i
      }
    }
  }
  return bytes.length
}

function parseLocalHeadersRawEntries(bytes: Uint8Array): { rawEntries: RawZipEntry[]; hasEncrypted: boolean } {
  const rawEntries: RawZipEntry[] = []
  let hasEncrypted = false
  const firstLocal = findFirstLocalHeaderOffset(bytes)
  if (firstLocal < 0) return { rawEntries, hasEncrypted }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pos = firstLocal

  while (pos + 30 <= bytes.length) {
    if (view.getUint32(pos, true) !== 0x04034b50) {
      const nextSig = findNextZipRecordOffset(bytes, pos + 1)
      if (nextSig >= bytes.length || view.getUint32(nextSig, true) !== 0x04034b50) break
      pos = nextSig
    }

    const flags = view.getUint16(pos + 6, true)
    const method = view.getUint16(pos + 8, true)
    let compSize = view.getUint32(pos + 18, true)
    const uncompSize = view.getUint32(pos + 22, true)
    const fnLen = view.getUint16(pos + 26, true)
    const extraLen = view.getUint16(pos + 28, true)

    const nameStart = pos + 30
    const extraStart = nameStart + fnLen
    const dataStart = extraStart + extraLen
    if (dataStart > bytes.length) break

    let entryPath = decodeZipEntryPath(bytes.subarray(nameStart, extraStart), (flags & 0x0800) !== 0)
    if (extraLen > 0) {
      const extraInfo = parseZipExtraFields(
        bytes,
        view,
        extraStart,
        extraLen,
        uncompSize === 0xffffffff,
        compSize === 0xffffffff,
        false,
      )
      if (extraInfo.unicodePath) entryPath = extraInfo.unicodePath
      if (extraInfo.compSize !== undefined) compSize = extraInfo.compSize
    }

    let dataEnd: number
    let nextPos: number
    if ((flags & 0x08) !== 0 && compSize === 0) {
      const nextSig = findNextZipRecordOffset(bytes, dataStart)
      dataEnd = nextSig
      if (nextSig + 16 <= bytes.length && view.getUint32(nextSig, true) === 0x08074b50) {
        nextPos = nextSig + 16
      } else {
        nextPos = nextSig
      }
    } else {
      dataEnd = dataStart + compSize
      if (dataEnd > bytes.length) break
      nextPos = dataEnd
    }

    if ((flags & 0x01) !== 0) {
      hasEncrypted = true
    } else if (entryPath && !entryPath.endsWith('/')) {
      rawEntries.push({
        path: entryPath,
        method,
        flags,
        compSlice: bytes.subarray(dataStart, dataEnd),
      })
    }

    pos = nextPos > pos ? nextPos : pos + 30
  }

  return { rawEntries, hasEncrypted }
}

function collectRawZipEntries(bytes: Uint8Array): { rawEntries: RawZipEntry[]; hasEncrypted: boolean } {
  const cd = parseCentralDirectoryRawEntries(bytes)
  if (cd.rawEntries.length > 0 || cd.hasEncrypted) {
    return cd
  }
  return parseLocalHeadersRawEntries(bytes)
}

export function extractZipEntries(buffer: ArrayBuffer | Uint8Array): ZipEntry[] {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const { rawEntries } = collectRawZipEntries(bytes)
  const entries: ZipEntry[] = []

  for (const raw of rawEntries) {
    try {
      if (raw.method === 0) {
        entries.push({ path: raw.path, data: raw.compSlice })
      } else if (raw.method === 8) {
        const inflated = inflateRawSyncSafe(raw.compSlice)
        if (inflated) {
          entries.push({ path: raw.path, data: inflated })
        }
      }
    } catch {
      // skip corrupted entry
    }
  }

  return entries
}

async function extractZipEntriesAsync(bytes: Uint8Array): Promise<ZipExtractReport> {
  const { rawEntries, hasEncrypted } = collectRawZipEntries(bytes)
  const entries: ZipEntry[] = []

  for (const raw of rawEntries) {
    try {
      if (raw.method === 0) {
        entries.push({ path: raw.path, data: raw.compSlice })
      } else if (raw.method === 8) {
        const inflated = await inflateRawAsyncSafe(raw.compSlice)
        if (inflated) {
          entries.push({ path: raw.path, data: inflated })
        }
      }
    } catch {
      // skip corrupted entry
    }
  }

  return { entries, hasEncrypted }
}

function extractTarEntries(bytes: Uint8Array): ZipEntry[] {
  const entries: ZipEntry[] = []
  let offset = 0
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512)
    let allZero = true
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) break

    const nameRaw = decodeZipEntryPath(header.subarray(0, 100), false)
    const prefixRaw = decodeZipEntryPath(header.subarray(345, 500), false)
    const fullPath = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw
    const typeFlag = header[156]
    const sizeStr = String.fromCharCode(...header.subarray(124, 136))
      .replace(/\0.*$/, '')
      .trim()
    const size = parseInt(sizeStr, 8) || 0

    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > bytes.length) break

    if (
      fullPath &&
      !fullPath.endsWith('/') &&
      (typeFlag === 0 || typeFlag === 48) // normal file ('\0' or '0')
    ) {
      entries.push({
        path: fullPath,
        data: bytes.subarray(dataStart, dataEnd),
      })
    }

    const blocks = Math.ceil(size / 512)
    offset = dataStart + blocks * 512
  }
  return entries
}

async function gunzipBufferAsync(bytes: Uint8Array): Promise<Uint8Array | null> {
  const z = getNodeZlib()
  if (z && typeof z.gunzipSync === 'function') {
    try {
      const raw = z.gunzipSync(toNodeBuffer(bytes))
      return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    } catch {
      // fallback to web stream
    }
  }
  return decompressWebStream(bytes, 'gzip')
}

async function extractViaSystemArchiveTool(bytes: Uint8Array, fileName: string): Promise<ZipEntry[]> {
  const fs = getNodeModule('fs')
  const os = getNodeModule('os')
  const path = getNodeModule('path')
  const cp = getNodeModule('child_process')
  if (!fs || !os || !path || !cp || typeof cp.execFile !== 'function') {
    return []
  }

  let tmpDir = ''
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabby-ch-arch-'))
    const safeExt = path.extname(fileName || '').replace(/[^.a-zA-Z0-9]/g, '') || '.zip'
    const archivePath = path.join(tmpDir, `archive${safeExt}`)
    const outDir = path.join(tmpDir, 'out')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(archivePath, toNodeBuffer(bytes))

    const runExec = (cmd: string, args: string[]): Promise<boolean> =>
      new Promise(resolve => {
        try {
          cp.execFile(
            cmd,
            args,
            { timeout: 10000, windowsHide: true },
            (err: any) => resolve(!err),
          )
        } catch {
          resolve(false)
        }
      })

    const collectExtracted = (): ZipEntry[] => {
      const results: ZipEntry[] = []
      const walk = (dir: string, relPrefix: string) => {
        if (results.length >= 500) return
        let items: any[] = []
        try {
          items = fs.readdirSync(dir, { withFileTypes: true })
        } catch {
          return
        }
        for (const item of items) {
          if (results.length >= 500) break
          const full = path.join(dir, item.name)
          const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name
          if (item.isDirectory()) {
            walk(full, rel)
          } else if (item.isFile()) {
            try {
              const stat = fs.statSync(full)
              if (stat.size > 0 && stat.size <= 10 * 1024 * 1024) {
                const buf = fs.readFileSync(full)
                results.push({
                  path: rel.replace(/\\/g, '/'),
                  data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
                })
              }
            } catch {
              // ignore unreadable file
            }
          }
        }
      }
      walk(outDir, '')
      return results
    }

    // 1. Try system `tar` (Windows 10/11 built-in bsdtar/libarchive supports zip, deflate64, 7z, cab, tar, gz, rar!)
    await runExec('tar', ['-xf', archivePath, '-C', outDir])
    let extracted = collectExtracted()
    if (extracted.length > 0) return extracted

    const isWin = typeof process !== 'undefined' && process.platform === 'win32'
    if (isWin) {
      // 2. Windows PowerShell Expand-Archive requires a .zip extension
      const zipCopy = safeExt.toLowerCase() === '.zip' ? archivePath : path.join(tmpDir, 'archive.zip')
      if (zipCopy !== archivePath) {
        fs.copyFileSync(archivePath, zipCopy)
      }
      await runExec('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zipCopy.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`,
      ])
      extracted = collectExtracted()
      if (extracted.length > 0) return extracted
    } else {
      // 3. macOS / Linux `unzip`
      await runExec('unzip', ['-o', '-qq', archivePath, '-d', outDir])
      extracted = collectExtracted()
      if (extracted.length > 0) return extracted
    }

    return []
  } catch {
    return []
  } finally {
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // ignore cleanup errors
      }
    }
  }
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

function isSkippableArchiveEntry(entryPath: string): boolean {
  const norm = entryPath.replace(/\\/g, '/')
  if (!norm || norm.endsWith('/')) return true
  if (norm.startsWith('__MACOSX/') || norm.includes('/__MACOSX/')) return true
  const base = norm.split('/').pop()?.toLowerCase() || ''
  if (base === '.ds_store' || base === 'thumbs.db') return true
  if (/\.(png|jpe?g|gif|ico|bmp|webp|svg|exe|dll|so|dylib|pdf|woff2?|ttf|otf|mp3|mp4|bin)$/i.test(base)) {
    return true
  }
  return false
}

function extractGroupNameFromArchivePath(entryPath: string, fallbackName: string): string {
  const parts = entryPath.replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length === 0) return fallbackName
  const fileName = parts[parts.length - 1]
  const fileBase = fileName.replace(/\.[^.]+$/, '')
  const dirs = parts.slice(0, -1)

  // Strip redundant top-level Xshell quick command wrapper directory names
  while (
    dirs.length > 0 &&
    /^(quickbuttonfiles|quickbuttons|quickcommands|quickcommand|xshell)$/i.test(dirs[0])
  ) {
    dirs.shift()
  }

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

function finalizeArchiveGroups(groups: ImportedGroup[]): ImportedGroup[] {
  groups.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
  return groups.map(g => ({
    ...g,
    selected: true,
    commands: g.commands.map(c => ({ ...c, selected: true })),
  }))
}

function parseArchiveEntriesSync(
  entries: ZipEntry[],
  format: ImportFormat,
  baseName: string,
  depth = 0,
): ImportedGroup[] {
  const groups: ImportedGroup[] = []
  const candidates = entries.filter(e => !isSkippableArchiveEntry(e.path))

  for (const entry of candidates) {
    if (depth < 2 && isZipBuffer(entry.data)) {
      const nested = extractZipEntries(entry.data)
      if (nested.length > 0) {
        groups.push(...parseArchiveEntriesSync(nested, format, extractGroupNameFromArchivePath(entry.path, baseName), depth + 1))
        continue
      }
    }

    const text = decodeFileBuffer(entry.data)
    if (!text.trim()) continue
    const groupName = extractGroupNameFromArchivePath(entry.path, baseName)
    let parsed: ImportedGroup[]
    if (format === 'xshell') {
      parsed = parseXshell(text, groupName)
    } else if (format === 'auto') {
      const xs = parseXshell(text, groupName)
      parsed = xs.some(g => g.commands.length > 0) ? xs : parseImportContent(text, 'auto', entry.path)
    } else {
      parsed = parseImportContent(text, format, entry.path)
    }

    for (const g of parsed) {
      if (g.commands.length > 0) {
        groups.push({
          ...g,
          name: g.name || groupName,
        })
      }
    }
  }

  return groups
}

async function parseArchiveEntriesAsync(
  entries: ZipEntry[],
  format: ImportFormat,
  baseName: string,
  depth = 0,
): Promise<ImportedGroup[]> {
  const groups: ImportedGroup[] = []
  const candidates = entries.filter(e => !isSkippableArchiveEntry(e.path))

  for (const entry of candidates) {
    if (depth < 2 && (isZipBuffer(entry.data) || isGzipBuffer(entry.data) || isTarBuffer(entry.data))) {
      const nestedGroups = await parseImportBufferAsync(
        entry.data.buffer.slice(entry.data.byteOffset, entry.data.byteOffset + entry.data.byteLength) as ArrayBuffer,
        format,
        entry.path,
        depth + 1,
      )
      if (nestedGroups.length > 0) {
        groups.push(...nestedGroups)
        continue
      }
    }

    const text = decodeFileBuffer(entry.data)
    if (!text.trim()) continue
    const groupName = extractGroupNameFromArchivePath(entry.path, baseName)
    let parsed: ImportedGroup[]
    if (format === 'xshell') {
      parsed = parseXshell(text, groupName)
    } else if (format === 'auto') {
      const xs = parseXshell(text, groupName)
      parsed = xs.some(g => g.commands.length > 0) ? xs : parseImportContent(text, 'auto', entry.path)
    } else {
      parsed = parseImportContent(text, format, entry.path)
    }

    for (const g of parsed) {
      if (g.commands.length > 0) {
        groups.push({
          ...g,
          name: g.name || groupName,
        })
      }
    }
  }

  return groups
}

export function parseImportBuffer(
  buffer: ArrayBuffer,
  format: ImportFormat,
  fileName = '',
): ImportedGroup[] {
  const bytes = new Uint8Array(buffer)
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Xshell'

  if (isZipBuffer(bytes)) {
    const entries = extractZipEntries(bytes)
    return finalizeArchiveGroups(parseArchiveEntriesSync(entries, format, baseName))
  }

  if (isTarBuffer(bytes)) {
    const entries = extractTarEntries(bytes)
    return finalizeArchiveGroups(parseArchiveEntriesSync(entries, format, baseName))
  }

  if (isGzipBuffer(bytes)) {
    const z = getNodeZlib()
    if (z && typeof z.gunzipSync === 'function') {
      try {
        const raw = z.gunzipSync(toNodeBuffer(bytes))
        const inner = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
        return parseImportBuffer(
          inner.buffer.slice(inner.byteOffset, inner.byteOffset + inner.byteLength) as ArrayBuffer,
          format,
          baseName,
        )
      } catch {
        // fall through
      }
    }
  }

  const text = decodeFileBuffer(bytes)
  return parseImportContent(text, format, fileName)
}

export async function parseImportBufferAsync(
  buffer: ArrayBuffer,
  format: ImportFormat,
  fileName = '',
  depth = 0,
): Promise<ImportedGroup[]> {
  const bytes = new Uint8Array(buffer)
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Xshell'
  const lowerName = fileName.toLowerCase()
  const looksLikeArchiveExt = /\.(qblx|zip|7z|rar|tar|gz|tgz|cab|xts)$/i.test(lowerName)

  let hasEncrypted = false

  // 1. ZIP (including PK00, preamble ZIP, ZIP64, local-header fallback, Node zlib + Web DecompressionStream)
  if (isZipBuffer(bytes)) {
    const report = await extractZipEntriesAsync(bytes)
    hasEncrypted = hasEncrypted || report.hasEncrypted
    if (report.entries.length > 0) {
      const groups = await parseArchiveEntriesAsync(report.entries, format, baseName, depth)
      if (groups.length > 0) return finalizeArchiveGroups(groups)
    }
  }

  // 2. GZIP (including .tar.gz or gzipped .qbl / .zip)
  if (isGzipBuffer(bytes) && depth < 3) {
    const inner = await gunzipBufferAsync(bytes)
    if (inner && inner.length > 0) {
      const innerGroups = await parseImportBufferAsync(
        inner.buffer.slice(inner.byteOffset, inner.byteOffset + inner.byteLength) as ArrayBuffer,
        format,
        baseName,
        depth + 1,
      )
      if (innerGroups.length > 0) return finalizeArchiveGroups(innerGroups)
    }
  }

  // 3. Raw TAR
  if (isTarBuffer(bytes)) {
    const entries = extractTarEntries(bytes)
    if (entries.length > 0) {
      const groups = await parseArchiveEntriesAsync(entries, format, baseName, depth)
      if (groups.length > 0) return finalizeArchiveGroups(groups)
    }
  }

  // 4. Raw Zlib stream (e.g. 78 9C / 78 DA)
  if (isZlibStreamBuffer(bytes) && depth < 3) {
    const inflated = await inflateRawAsyncSafe(bytes)
    if (inflated && inflated.length > 0) {
      const innerGroups = await parseImportBufferAsync(
        inflated.buffer.slice(inflated.byteOffset, inflated.byteOffset + inflated.byteLength) as ArrayBuffer,
        format,
        baseName,
        depth + 1,
      )
      if (innerGroups.length > 0) return finalizeArchiveGroups(innerGroups)
    }
  }

  // 5. System archive tool fallback (handles Deflate64, LZMA, BZip2, 7z, CAB, RAR, or proprietary ZIP edge cases)
  if (
    depth === 0 &&
    !hasEncrypted &&
    (isZipBuffer(bytes) || isOtherKnownArchive(bytes) || looksLikeArchiveExt)
  ) {
    const sysEntries = await extractViaSystemArchiveTool(bytes, fileName)
    if (sysEntries.length > 0) {
      const groups = await parseArchiveEntriesAsync(sysEntries, format, baseName, depth + 1)
      if (groups.length > 0) return finalizeArchiveGroups(groups)
    }
  }

  if (hasEncrypted) {
    const err: any = new Error('ARCHIVE_ENCRYPTED')
    err.code = 'ARCHIVE_ENCRYPTED'
    throw err
  }

  // 6. Plain text fallback (e.g. single .qbl, .ini, .json, .csv, or uncompressed .qblx)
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

  // 2. Fallback: Flat indexed keys like Command_0_Label / Button_0_Name / Label_0 + Command_0
  const flatBuckets: Record<string, Record<string, string>> = {}
  for (const [secName, kv] of Object.entries(sections)) {
    if (/^(quickcommand|command|item|entry)[_\s-]?\d+$/i.test(secName)) continue
    for (const [k, v] of Object.entries(kv)) {
      let m = k.match(/^(?:Command|Button|Item|QuickCommand)[_]?(\d+)[_]?(Label|Name|Text|Command|Action|String|SendEnter|AddCR|CR|Type)$/i)
      if (!m) {
        m = k.match(/^(Label|Name|Text|Command|Action|String|SendEnter|AddCR|CR|Type)[_]?(\d+)$/i)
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
    const rawText = item.text ?? item.command ?? item.action ?? item.string ?? ''
    const label = item.label ?? item.name ?? ''
    if (!rawText && !label) continue
    commands.push(normalizeImportedCommand(label, rawText, item.sendenter ?? item.addcr ?? item.cr))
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
