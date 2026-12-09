import { describe, expect, it } from 'vitest'
import { familyFromFontData, familyFromNameTable, parseRegFontValues } from './fonts'

function utf16be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2)
  for (let index = 0; index < text.length; index += 1) {
    out.writeUInt16BE(text.charCodeAt(index), index * 2)
  }
  return out
}

function buildNameTable(records: Array<{ nameId: number; value: string; language?: number }>): Buffer {
  const strings = records.map((record) => utf16be(record.value))
  const stringOffset = 6 + records.length * 12
  const table = Buffer.alloc(stringOffset + strings.reduce((sum, item) => sum + item.length, 0))
  table.writeUInt16BE(0, 0)
  table.writeUInt16BE(records.length, 2)
  table.writeUInt16BE(stringOffset, 4)
  let cursor = stringOffset
  records.forEach((record, index) => {
    const entry = 6 + index * 12
    const value = strings[index] ?? Buffer.alloc(0)
    table.writeUInt16BE(3, entry)
    table.writeUInt16BE(1, entry + 2)
    table.writeUInt16BE(record.language ?? 0x0409, entry + 4)
    table.writeUInt16BE(record.nameId, entry + 6)
    table.writeUInt16BE(value.length, entry + 8)
    table.writeUInt16BE(cursor - stringOffset, entry + 10)
    value.copy(table, cursor)
    cursor += value.length
  })
  return table
}

function buildSfnt(nameTable: Buffer): Buffer {
  const nameOffset = 12 + 16
  const table = Buffer.alloc(nameOffset + nameTable.length)
  table.writeUInt32BE(0x00010000, 0)
  table.writeUInt16BE(1, 4)
  table.write('name', 12, 'latin1')
  table.writeUInt32BE(nameOffset, 20)
  table.writeUInt32BE(nameTable.length, 24)
  nameTable.copy(table, nameOffset)
  return table
}

function buildTtc(sfnt: Buffer): Buffer {
  const collection = Buffer.alloc(16 + sfnt.length)
  collection.write('ttcf', 0, 'latin1')
  collection.writeUInt32BE(0x00010000, 4)
  collection.writeUInt32BE(1, 8)
  collection.writeUInt32BE(16, 12)
  sfnt.copy(collection, 16)
  // TTC 中 table 偏移相对整个文件，需要把内嵌 face 的 name 表偏移后移 16 字节
  collection.writeUInt32BE(16 + sfnt.readUInt32BE(20), 16 + 20)
  return collection
}

describe('系统字体解析', () => {
  it('解析 TTF 的 font family', () => {
    const sfnt = buildSfnt(buildNameTable([{ nameId: 1, value: 'Meow Test' }]))
    expect(familyFromFontData(sfnt)).toBe('Meow Test')
  })

  it('优先使用排版族名，避免把风格后缀当成字体族', () => {
    const table = buildNameTable([
      { nameId: 1, value: 'Meow Test Bold' },
      { nameId: 16, value: 'Meow Test' }
    ])
    expect(familyFromNameTable(table)).toBe('Meow Test')
  })

  it('TTC 取第一张 face 的族名', () => {
    const ttc = buildTtc(buildSfnt(buildNameTable([{ nameId: 1, value: 'Collection Face' }])))
    expect(familyFromFontData(ttc)).toBe('Collection Face')
  })

  it('坏数据返回 null 而不是抛错', () => {
    expect(familyFromFontData(Buffer.alloc(4))).toBeNull()
    expect(familyFromFontData(Buffer.from('not-a-font-at-all'))).toBeNull()
    expect(familyFromNameTable(Buffer.alloc(0))).toBeNull()
  })

  it('解析 reg query 的字体注册表值', () => {
    const stdout = [
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
      '    Meow Test (TrueType)    REG_SZ    C:\\Users\\me\\AppData\\Local\\Microsoft\\Windows\\Fonts\\Meow Test.ttf',
      '    SimSun & NSimSun (TrueType)    REG_SZ    simsun.ttc',
      ''
    ].join('\r\n')
    expect(parseRegFontValues(stdout)).toEqual([
      'C:\\Users\\me\\AppData\\Local\\Microsoft\\Windows\\Fonts\\Meow Test.ttf',
      'simsun.ttc'
    ])
  })
})
