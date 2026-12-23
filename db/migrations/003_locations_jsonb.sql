-- Локації як JSONB-масив у рядку плану. Таблиця locations лишається для порівняння та відкату.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'travel_plans' AND column_name = 'locations') THEN
        ALTER TABLE travel_plans ADD COLUMN locations JSONB NOT NULL DEFAULT '[]'
            CONSTRAINT locations_is_array CHECK (jsonb_typeof(locations) = 'array');

        -- Переносимо наявні дані. Тригер вимкнено, щоб не змінити updated_at
        ALTER TABLE travel_plans DISABLE TRIGGER travel_plans_updated_at;
        UPDATE travel_plans p SET locations = l.items
        FROM (SELECT travel_plan_id, jsonb_agg(jsonb_strip_nulls(to_jsonb(locations) - 'travel_plan_id') ORDER BY visit_order) AS items
              FROM locations GROUP BY travel_plan_id) l
        WHERE l.travel_plan_id = p.id;
        ALTER TABLE travel_plans ENABLE TRIGGER travel_plans_updated_at;
    END IF;
END $$;

-- Пошук плану за id локації: locations @> '[{"id": "..."}]'
CREATE INDEX IF NOT EXISTS idx_plans_locations ON travel_plans USING GIN (locations jsonb_path_ops);
