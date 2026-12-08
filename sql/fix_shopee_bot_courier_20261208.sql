-- ใบที่บอท Shopee ลงไว้ด้วยชื่อขนส่งแบบย่อ → เปลี่ยนเป็นชื่อเต็มแบบที่แอดมินนำเข้า (8 ธ.ค. 69)
update order_entries set courier = case courier
    when 'SPX Express' then 'Standard Delivery - ส่งธรรมดาในประเทศ-SPX Express'
    when 'Flash Express' then 'Standard Delivery - ส่งธรรมดาในประเทศ-Flash Express'
    when 'Flash Express Bulky' then 'Standard Delivery Bulky - ส่งสินค้าขนาดใหญ่-Flash Express Bulky'
  end
where (status_history->0->>'by') = 'บอท Shopee'
  and courier in ('SPX Express', 'Flash Express', 'Flash Express Bulky')
returning order_number, courier;
