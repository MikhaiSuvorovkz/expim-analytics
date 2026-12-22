-- A single statement gives all lists the same MVCC snapshot.
WITH costs AS (
  SELECT sale_id, sum(amount) AS total,
         json_agg(json_build_object('typeId', type_id, 'amount', amount) ORDER BY type_id) AS items
  FROM sale_expenses GROUP BY sale_id
), return_costs AS (
  SELECT return_id, sum(amount) AS total,
         json_agg(json_build_object('typeId', type_id, 'amount', amount) ORDER BY type_id) AS items
  FROM return_expenses GROUP BY return_id
)
SELECT
  (SELECT json_agg(json_build_object('id', id, 'name', name, 'key', legacy_key) ORDER BY id) FROM expense_types) AS "expenseTypes",
  (SELECT json_agg(name ORDER BY name) FROM marketplaces) AS markets,
  COALESCE((SELECT json_agg(p ORDER BY p.id) FROM products p), '[]') AS products,
  COALESCE((SELECT json_agg(r ORDER BY r.date, r.id) FROM (
    SELECT id, 'receipt' AS kind, product_id AS "productId", received_on AS date,
           quantity, unit_cost AS price
    FROM receipts
  ) r), '[]') AS receipts,
  COALESCE((SELECT json_agg(s ORDER BY s.date, s.id) FROM (
    SELECT id, 'sale' AS kind, product_id AS "productId", sold_on AS date,
           quantity, unit_price AS price, sales.marketplace, COALESCE(costs.items, '[]') AS items,
           quantity::bigint * unit_price AS revenue,
           COALESCE(costs.total, 0) AS expenses, source.external_id AS "externalId"
    FROM sales LEFT JOIN costs ON costs.sale_id = sales.id
    LEFT JOIN source_operations source ON source.kind = 'sale' AND source.operation_id = sales.id
  ) s), '[]') AS sales,
  -- Товар, цена и площадка возврата всегда берутся из продажи.
  COALESCE((SELECT json_agg(b ORDER BY b.date, b.id) FROM (
    SELECT r.id, 'return' AS kind, r.sale_id AS "saleId", s.product_id AS "productId", r.returned_on AS date,
           r.quantity, s.unit_price AS price, s.marketplace, r.good, COALESCE(c.items, '[]') AS items,
           -r.quantity::bigint * s.unit_price AS revenue,
           COALESCE(c.total, 0) AS expenses, source.external_id AS "externalId"
    FROM returns r JOIN sales s ON s.id = r.sale_id LEFT JOIN return_costs c ON c.return_id = r.id
    LEFT JOIN source_operations source ON source.kind = 'return' AND source.operation_id = r.id
  ) b), '[]') AS returns,
  (SELECT count(*)::int FROM source_operations WHERE status NOT IN ('applied', 'kept')) AS pending;
