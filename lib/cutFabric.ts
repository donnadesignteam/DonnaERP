// ── ยอดตัดผ้า (สูตรใหม่ 8 ธ.ค. 69): เมตรผ้าที่ตัดจริง ตามสูตรเว็บ donna-fabric ─────────────
// ‼️ แยกจากยอดเย็บ: ยอดเย็บยังใช้สูตรตัวคูณของร้าน (lib/fabricUsage.ts) · ยอดตัดใช้ไฟล์นี้
// กติกา (ต่อ 1 รายการ, คิดเป็น ซม.) — ไม่รวมผ้าสายรวบ (user สั่ง) · งานเคลมคิดเหมือนงานใหม่
//   ตาไก่/ลอนตะขอ/คอกระเช้า/ซ่อนหู/สอด: กว้าง + 15 ต่อผืน · ม่านพับ: กว้าง + 30
//   ม่านจีบ: กว้าง × 2.2 (1 จีบ) / × 2.3 (2–3 จีบ)
//   ลอนเทป: กระดุม × 15 + 15 (ตารางกระดุมสไลด์เดี่ยว/แยกกลาง) · แยกกลาง = 2 ผืนต่อชุด
//   สูงเกินหน้าผ้า (ไม่ใช่ม่านพับ): ผ้าต่อผืน = สูง + 30 · ลอนเทป = ⌈ผ้าต่อผืน ÷ หน้าผ้า⌉ ชิ้น × (สูง + 30)
//   หน้าผ้า 2.80 ที่ไม่สูงเกิน: ผ้าต่อผืน = ความสูง
//   รวม = ผ้าต่อผืน × ผืน (ม่านพับสูงเกินหน้าผ้า × 2) + ม่านพับ 30 (สายสอดเหล็ก) + ลอนเทป/จีบสูงเกิน 20
//   เบาะ/หมอน/พรม: ยังใช้สูตรเดิม (×0.5) ไปก่อน
// หน้าผ้า: แคตตาล็อก (รหัส → รหัสร้าน) → ไฟล์ที่ user กรอก (lib/fabricWidths.ts) → เดาจากชื่อ → ไม่รู้ = 3.20 (ขึ้นเตือน)
import { cutMeters, num, round2, type CutCalc, type CutLine, type FabricItem } from '@/lib/fabricUsage'
import { FABRIC_LOOKUP, fabricMeta, codeFromName } from '@/lib/fabrics'
import { WIDTH_BY_CODE, WIDTH_BY_NAME } from '@/lib/fabricWidths'

const ROLLER_SINGLE = [[0.50,10],[0.55,12],[0.65,14],[0.75,16],[0.95,18],[1.05,20],[1.25,22],[1.35,24],[1.45,26],[1.65,28],[1.75,30],[1.95,32],[2.05,34],[2.15,36],[2.35,38],[2.45,40],[2.65,42],[2.75,44],[2.85,46],[3.05,48],[3.15,50],[3.25,52],[3.45,54],[3.55,56],[3.65,58],[3.85,60],[3.95,62],[4.05,64],[4.15,66],[4.35,68],[4.45,70],[4.55,72],[4.75,74],[4.85,76],[4.95,78],[5.05,80],[5.25,82],[5.35,84],[5.55,86],[5.65,88],[5.75,90],[6.10,92],[6.21,94]]
const ROLLER_CENTER = [[0.50,6],[0.63,8],[0.91,10],[1.19,12],[1.47,14],[1.75,16],[2.03,18],[2.24,20],[2.52,22],[2.80,24],[3.08,26],[3.33,28],[3.59,30],[3.87,32],[4.15,34],[4.43,36],[4.71,38],[4.99,40],[5.27,42],[5.55,44],[5.83,46],[6.10,48],[6.38,50],[6.65,52]]
const buttons = (t: number[][], w: number) => { let r = t[0][1]; for (const [x, n] of t) if (x <= w + 1e-9) r = n; return r }

// สายรวบ (เหมือนเว็บ donna-fabric): ไซส์ดูจากผ้าต่อผืนตามสูตรความกว้าง · ลอนเทป/จีบดูจากความกว้างที่กรอก · 1 เส้นต่อผืน
const TIE: [string, number][] = [['S', 0], ['M', 141], ['L', 171], ['XL', 251], ['2XL', 461]]
const tieSize = (cm: number) => TIE.filter(r => r[1] <= cm + 1e-9).pop()![0]

const DEFAULT_FW = 3.2
const THAI_FLOAT = /[ัิ-ฺ็-๎]/g
export const normKey = (v: unknown) => String(v ?? '').replace(THAI_FLOAT, '').toUpperCase().replace(/[^A-Z0-9ก-๙]/g, '')

const SHOP_WIDTH = new Map<string, number>()
for (const m of Object.values(FABRIC_LOOKUP)) if (m.shop_code && m.fabric_width) SHOP_WIDTH.set(normKey(m.shop_code), m.fabric_width)
const CAT_WIDTH = new Map<string, number>()
for (const [k, m] of Object.entries(FABRIC_LOOKUP)) if (m.fabric_width) CAT_WIDTH.set(normKey(k), m.fabric_width)

type It = FabricItem & { color_code?: string | null }

// หน้าผ้า (ม.) ของรายการ — guess = ไม่รู้จริง ใช้ค่ากลาง
export function fabricWidthOf(it: It): { fw: number; guess: boolean } {
  const code = String(it.color_code ?? '').trim()
  if (code) {
    const w = fabricMeta(code)?.fabric_width || CAT_WIDTH.get(normKey(code)) || WIDTH_BY_CODE[normKey(code)] || SHOP_WIDTH.get(normKey(code))
    if (w) return { fw: w, guess: false }
  }
  const name = String(it.color_name ?? '').trim()
  if (name) {
    const w = WIDTH_BY_NAME[normKey(name).toLowerCase()] || WIDTH_BY_NAME[normKey(name)]
    if (w) return { fw: w, guess: false }
    const c = codeFromName(it as Record<string, unknown>)
    const m = c ? fabricMeta(c) : null
    if (m?.fabric_width) return { fw: m.fabric_width, guess: false }
  }
  // ไม่มีรหัส/ชื่อสีตรงๆ → หาชื่อรุ่นผ้าที่แอดมินเขียนปนในชื่อรายการ (user ส่งใบออเดอร์ให้ดู 8 ธ.ค. 69)
  //   ช่องรุ่น (model) "mid-modern" + ประเภท "ผ้าโปร่ง" ไม่มีรหัสสี = AB21 (หน้า 3.20) · richy = AB22 · linen pie = AB41 · โปร่งลายเรียบขาวนวล/ขาวสว่าง = DS13/DS14
  const text = [it.type, (it as Record<string, unknown>).model, (it as Record<string, unknown>).fabric_type, it.color_name, it.color_desc, it.note].map(v => String(v ?? '')).join(' ').toLowerCase().replace(/[\s\-_]+/g, '')
  for (const [re, w] of TEXT_WIDTH) if (re.test(text)) return { fw: w, guess: false }
  // รหัสผ้าที่พิมพ์ปนในชื่อรายการ เช่น "ม่านจีบ 1จีบ ตะขอยาว HB24 White Cream"
  for (const tok of String(it.type ?? '').toUpperCase().match(/[A-Z]{1,4}-?\d{1,4}(-\d+)?/g) ?? []) {
    const w = CAT_WIDTH.get(normKey(tok)) || WIDTH_BY_CODE[normKey(tok)]
    if (w) return { fw: w, guess: false }
  }
  return { fw: DEFAULT_FW, guess: true }
}
const TEXT_WIDTH: [RegExp, number][] = [
  [/midmodern/, 3.2],   // user 8 ธ.ค. 69: mid-modern หน้า 3.20
  [/richy/, 3.2],
  [/โปร่งหนา/, 3.2],   // โปร่งหนารุ่นใหม่ (user 8 ธ.ค. 69)
  [/linenpie|ลินินพาย/, 3.2],
  [/เรียบ(ขาว)?(นวล|สว่าง)/, 3.2],
  [/ลินิน|linen/, 2.8],  // ลินินร้าน (01/02/03/05 ไม้อ่อน/ครีม) หน้า 2.80 — ไว้ท้ายสุด (Linen Pie/HB87/SHB97 เจอก่อนจากรหัส/กฎบน)
]

// ขนาดในออเดอร์เป็นเมตร (1.50) — กันพิมพ์เป็น ซม. (150) มา
const toCm = (v: unknown) => { const n = num(v as string); return n > 20 ? n : n * 100 }

type Style = 'plain' | 'roman' | 'pleat' | 'wave' | 'old'
function styleOf(rule: string): Style | null {
  if (/^(ตาไก่|ซ่อนหู|คอกระเช้า|ม่านสอด|ลอนตะขอ)/.test(rule)) return 'plain'
  if (/^ม่านพับ/.test(rule)) return 'roman'
  if (/^ม่านจีบ/.test(rule)) return 'pleat'
  if (/^ลอนเทป/.test(rule)) return 'wave'
  if (/^เบาะ/.test(rule)) return 'old'
  return null
}

// sibFw = หน้าผ้าของรายการอื่นในใบเดียวกัน — รายการที่ไม่ได้ใส่สีใช้ตามนี้ (user สั่ง 8 ธ.ค. 69: "ไม่มีสีม่านดูของชุดอื่น")
function realLine(it: It, base: CutLine, sibFw?: number): CutLine {
  if (base.skip || base.warn) return base
  const style = styleOf(base.rule)
  if (!style) return { ...base, meters: 0, warn: 'ไม่รู้ว่าเป็นม่านแบบไหน — ยังไม่นับเมตร' }
  if (style === 'old') return base
  const text = [it.type, it.pleat, it.hook_type, it.rail_head, it.note, it.color_name, it.color_desc].map(v => String(v ?? '')).join(' ')
  const wc = toCm(it.width), hc = toCm(it.height), q = base.qty
  const own = fabricWidthOf(it)
  const sib = own.guess && !!sibFw
  const fw = sib ? sibFw! : own.fw, guess = own.guess && !sib
  const fwc = Math.round(fw * 100)
  if (wc <= 0) return { ...base, meters: 0, warn: 'ไม่มีขนาดกว้าง — ยังไม่นับเมตร' }

  let per: number, panels = q, how: string
  if (style === 'plain') { per = wc + 15; how = 'กว้าง+15' }
  else if (style === 'roman') { per = wc + 30; how = 'กว้าง+30' }
  else if (style === 'pleat') {
    const m = /[23]\s*จีบ/.test(text) ? 2.3 : 2.2
    per = wc * m; how = `กว้าง×${m}`
  } else {
    const center = /แยกกลาง|แยก\s*2|เปิดกลาง/.test(text)
    const n = buttons(center ? ROLLER_CENTER : ROLLER_SINGLE, Math.max(0.5, wc / 100))
    per = n * 15 + 15; panels = q * (center ? 2 : 1); how = `${n} กระดุม${center ? ' แยกกลาง' : ''}`
  }
  const tie = style === 'roman' ? null : { size: tieSize(style === 'plain' ? per : wc), n: panels }
  const tall = style !== 'roman' && hc > fwc
  if (tall && style === 'wave') { const pcs = Math.ceil(per / fwc); per = pcs * (hc + 30); how += ` สูงเกิน→${pcs}ชิ้น` }
  else if (tall) { per = hc + 30; how = 'สูงเกินหน้าผ้า สูง+30' }
  else if (fwc === 280) {
    if (hc <= 0) return { ...base, meters: 0, warn: 'หน้าผ้า 2.80 แต่ไม่มีความสูง — ยังไม่นับเมตร' }
    per = hc; how = 'หน้าผ้า 280 ใช้ความสูง'
  }
  const romanTall = style === 'roman' && hc > fwc
  const extra = (style === 'roman' ? 30 : 0) + ((style === 'wave' || style === 'pleat') && tall ? 20 : 0)
  const cm = per * panels * (romanTall ? 2 : 1) + extra
  return {
    ...base,
    rule: `${base.rule.split(' ')[0]} หน้าผ้า ${fwc}${guess ? '?' : ''}${sib ? ' (ตามรายการอื่นในใบ)' : ''} · ${how}`,
    meters: round2(cm / 100),
    tie,
    ...(guess ? { warn: `ไม่รู้หน้าผ้าสีนี้ — คิดเป็น ${fwc} ไปก่อน` } : {}),
  }
}

// ยอดตัดทั้งออเดอร์ — แบบม่านอ่านด้วยตัวจำแนกเดิม (fabricUsage) แล้วคิดเมตรใหม่ตามผ้าจริง
// งานเคลม: คิดเหมือนงานใหม่ (ตัดคำ แก้/เคลม ออกก่อนจำแนก)
// ลูกค้าส่งผ้ามาเอง = ไม่นับยอดตัด (ยอดเย็บยังนับ) — user สั่ง 8 ธ.ค. 69
// เคสจริง 2609140H6T2MK8 หมายเหตุ "ลูกค้าต้องการส่งผ้าทึบและผ้าโปร่งมา"
export const isCustomerFabric = (s: unknown) =>
  /ลูกค้า.{0,20}ส่งผ้า|ผ้า(ของ)?ลูกค้า|ลูกค้า.{0,10}(มี|เอา)ผ้า/.test(String(s ?? '').replace(/\s+/g, ''))

export function realCutMeters(items: unknown, opts?: { isClaim?: boolean; notes?: string | null }): CutCalc {
  const list: It[] = Array.isArray(items) ? (items as It[]) : []
  const forStyle = list.map(it => ({ ...it, type: String(it.type ?? '').replace(/งานแก้|งานเคลม|แก้ไข|เคลม/g, '').trim() || it.type }))
  const base = cutMeters(forStyle)
  // หน้าผ้าที่รู้จริงของรายการผ้าในใบนี้ → ใช้กับรายการที่ไม่ได้ใส่สี (เลือกค่าที่เจอบ่อยสุด)
  const cnt = new Map<number, number>()
  for (const l of base.lines) {
    if (l.skip || /^เบาะ/.test(l.rule)) continue
    const w = fabricWidthOf(list[l.i] ?? {})
    if (!w.guess) cnt.set(w.fw, (cnt.get(w.fw) ?? 0) + 1)
  }
  const sibFw = [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0]
  const allCustomer = isCustomerFabric(opts?.notes)
  const lines = base.lines.map(l => {
    const it = list[l.i] ?? {}
    if (!l.skip && (allCustomer || isCustomerFabric([it.note, it.color_name, it.color_desc].join(' '))))
      return { ...l, skip: true, warn: undefined, meters: 0, rule: 'ผ้าลูกค้าส่งมาเอง — ไม่นับยอดตัด' }
    return realLine(it, { ...l, type: String(it.type ?? l.type) }, sibFw)
  })
  const total = round2(lines.filter(l => !l.warn || /หน้าผ้า/.test(l.warn)).reduce((s, l) => s + l.meters, 0))
  const warns: string[] = []
  if (!list.length) warns.push('ออเดอร์นี้ไม่มีรายการสินค้า — ยังนับเมตรไม่ได้')
  for (const l of lines) if (l.warn) warns.push(`${l.type}: ${l.warn}`)
  void opts
  return { total, lines, warns }
}
