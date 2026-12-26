// รายชื่อช่างที่รับผิดชอบงาน — ใช้ร่วมกันระหว่างหมวดออเดอร์กับหน้าเคลม
// ‼️ คนละชุดกับ TECHS ในปฏิทินติดตั้ง (นั่นเป็น "ชนิดช่าง" ช่างร้าน/ช่างนอก ที่ผูกกับการคิดโบนัสหน้ายอดติดตั้ง)
export const TECH_OPTIONS = ['ช่างดอนน่า', 'ช่างพี่ฟอง', 'ช่างเชียงใหม่', 'ช่างกทม', 'ช่างซัพพลาย']

// สีประจำช่าง (ป้ายในคอลัมน์ช่าง) — ค่าสีจริงอยู่ที่ --tech-* ใน app/globals.css มีทั้งโหมดสว่าง/มืด
const TECH_KEY: Record<string, string> = {
  'ช่างดอนน่า': 'donna', 'ช่างพี่ฟอง': 'fong', 'ช่างเชียงใหม่': 'cnx', 'ช่างกทม': 'bkk', 'ช่างซัพพลาย': 'supply',
}
export const techClass = (name?: string | null) => TECH_KEY[name ?? ''] ? ` tech-cell tech-tag tech-${TECH_KEY[name ?? '']}` : ' tech-cell'
export const techColor = (name?: string | null) => TECH_KEY[name ?? ''] ? `var(--tech-${TECH_KEY[name ?? '']})` : undefined
