-- A single statement gives all lists the same MVCC snapshot.
WITH costs AS (
  SELECT sale_id, sum(amount) AS total,
         json_agg(json_build_object('typeId', type_id, 'amount', amount) ORDER BY type_id) AS items
  FROM sale_expenses GROUP BY sale_id
)
SELECT
  (SELECT json_agg(json_build_object('id', id, 'name', name) ORDER BY id) FROM expense_types) AS "expenseTypes",
  (SELECT json_agg(name ORDER BY name) FROM marketplaces) AS markets,
  COALESCE((SELECT json_agg(p ORDER BY p.id) FROM products p), '[]') AS products,
  COALESCE((SELECT json_agg(r ORDER BY r.date, r.id) FROM (
    SELECT id, 'receipt' AS kind, product_id AS "productId", received_on AS date,
           quantity, unit_cost AS price
    FROM receipts
  ) r), '[]') AS receipts,
  COALESCE((SELECT json_agg(s ORDER BY s.date, s.id) FROM (
    SELECT id, 'sale' AS kind, product_id AS "productId", sold_on AS date,
           quantity, unit_price AS price, marketplace, COALESCE(costs.items, '[]') AS items,
           quantity::bigint * unit_price AS revenue,
           COALESCE(costs.total, 0) AS expenses
    FROM sales LEFT JOIN costs ON costs.sale_id = sales.id
  ) s), '[]') AS sales;
