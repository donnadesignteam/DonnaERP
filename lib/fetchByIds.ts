// ดึงแถวตามรายการ id ทีละก้อน (ขอทุกก้อนพร้อมกัน)
// ‼️ .in('id', [...]) ก้อนเดียว = id ทั้งหมดอยู่ใน URL (uuid ละ ~37 ตัวอักษร) — งานสะสมหลายร้อยใบ URL ยาวเกินที่เซิร์ฟเวอร์รับ
//    คำขอพังเงียบ (data = null) + ได้ไม่เกิน 1,000 แถวต่อคำขออยู่แล้ว → รายการสินค้า/ยอดเงินในตารางหายทั้งหน้า
//    ขนาดก้อนเดียวกับ lib/rowCache.ts (150)
type Res = { data: unknown[] | null; error: { message: string } | null }

export async function fetchByIds<T>(
  ids: (string | null | undefined)[],
  query: (chunk: string[]) => PromiseLike<Res>,
  size = 150,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const uniq = [...new Set(ids.filter((v): v is string => !!v))]
  const chunks: string[][] = []
  for (let i = 0; i < uniq.length; i += size) chunks.push(uniq.slice(i, i + size))
  const results = await Promise.all(chunks.map(c => query(c)))
  const out: T[] = []
  for (const r of results) {
    if (r.error) return { data: out, error: r.error }
    out.push(...((r.data ?? []) as T[]))
  }
  return { data: out, error: null }
}
