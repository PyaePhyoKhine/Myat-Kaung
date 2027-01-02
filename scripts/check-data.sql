-- Myat-Kaung: ရှိပြီးသားဒေတာ စစ်ဆေးရန် (#9 - #13)။ ဖတ်ရုံသာ၊ ဘာမှ မပြင်ပါ။
BEGIN TRANSACTION READ ONLY;

WITH
lines(src, id, item_id, unit_id) AS (
  SELECT 'sale_lines', id, item_id, unit_id FROM sale_lines
  UNION ALL SELECT 'purchase_lines', id, item_id, unit_id FROM purchase_lines
  UNION ALL SELECT 'sales_return_lines', id, item_id, unit_id FROM sales_return_lines
  UNION ALL SELECT 'purchase_return_lines', id, item_id, unit_id FROM purchase_return_lines
  UNION ALL SELECT 'loan_lines', id, item_id, unit_id FROM loan_lines
  UNION ALL SELECT 'stock_adjustments', id, item_id, unit_id FROM stock_adjustments
  UNION ALL SELECT 'stock_transfer_lines', id, item_id, unit_id FROM stock_transfer_lines
  UNION ALL SELECT 'opening_stock_lines', id, item_id, unit_id FROM opening_stock_lines
),
expected(code, role, type) AS (
  VALUES ('1000','CASH','ASSET'), ('1100','AR','ASSET'), ('1200','INVENTORY','ASSET'),
    ('2000','AP','LIABILITY'), ('3000','EQUITY','EQUITY'), ('3100','OPENING_EQUITY','EQUITY'),
    ('4000','SALES','INCOME'), ('4200','STOCK_GAIN','INCOME'), ('5000','PURCHASES','EXPENSE'),
    ('5100','COGS','EXPENSE'), ('5200','INVENTORY_LOSS','EXPENSE'),
    ('5300','PURCHASE_RETURN_VARIANCE','EXPENSE')
),
checks(name) AS (
  VALUES ('journal_lines_debit_credit_exclusive'), ('purchase_lines_discount_percent_range'),
    ('purchase_lines_quantity_positive'), ('purchase_lines_unit_price_nonnegative'),
    ('purchase_payments_amount_positive'), ('sale_lines_discount_percent_range'),
    ('sale_lines_quantity_positive'), ('sale_lines_unit_price_nonnegative'),
    ('sale_payments_amount_positive')
),
problems(issue, ref, detail) AS (
  SELECT '#9 unbalanced journal', e.id::text,
         'debit=' || COALESCE(SUM(l.debit),0) || ' credit=' || COALESCE(SUM(l.credit),0) || ' lines=' || COUNT(l.id)
  FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id = e.id
  GROUP BY e.id
  HAVING COUNT(l.id) < 2 OR SUM(l.debit) IS DISTINCT FROM SUM(l.credit)
  UNION ALL
  SELECT '#10 unit of another item', x.id::text, x.src
  FROM lines x JOIN item_units u ON u.id = x.unit_id
  WHERE u.item_id <> x.item_id
  UNION ALL
  SELECT '#11 loan party mismatch', v.id::text, 'party_type=' || v.party_type::text
  FROM loan_vouchers v
  WHERE NOT COALESCE(
       (v.party_type::text = 'CUSTOMER' AND v.customer_id IS NOT NULL AND v.supplier_id IS NULL)
    OR (v.party_type::text = 'SUPPLIER' AND v.supplier_id IS NOT NULL AND v.customer_id IS NULL), false)
  UNION ALL
  SELECT '#12 missing CHECK', c.name, 'not in this database'
  FROM checks c
  WHERE NOT EXISTS (SELECT 1 FROM pg_constraint p WHERE p.conname = c.name AND p.contype = 'c')
  UNION ALL
  SELECT '#13 system account', x.code, 'expected ' || x.role || '/' || x.type || ', found ' ||
         COALESCE((SELECT string_agg(a.code || ':' || COALESCE(a.system_role::text,'-') || '/' || a.type::text, ', ')
                   FROM accounts a WHERE a.code = x.code OR a.system_role::text = x.role), 'nothing')
  FROM expected x
  WHERE NOT EXISTS (SELECT 1 FROM accounts a
                    WHERE a.code = x.code AND a.system_role::text = x.role AND a.type::text = x.type AND a.active)
)
SELECT issue, ref, detail FROM problems ORDER BY issue, ref;

ROLLBACK;
