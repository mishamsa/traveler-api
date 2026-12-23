CREATE TABLE IF NOT EXISTS travel_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(200) NOT NULL CHECK (length(trim(title)) > 0),
    description TEXT,
    start_date DATE,
    end_date DATE,
    budget DECIMAL(10, 2) CHECK (budget >= 0),
    currency VARCHAR(3) NOT NULL DEFAULT 'USD' CHECK (length(currency) = 3),
    is_public BOOLEAN NOT NULL DEFAULT FALSE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT plan_dates_order CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    travel_plan_id UUID NOT NULL REFERENCES travel_plans (id) ON DELETE CASCADE,
    name VARCHAR(200) NOT NULL CHECK (length(trim(name)) > 0),
    address TEXT,
    latitude DECIMAL(10, 6) CHECK (latitude BETWEEN -90 AND 90),
    longitude DECIMAL(11, 6) CHECK (longitude BETWEEN -180 AND 180),
    visit_order INTEGER NOT NULL CHECK (visit_order > 0),
    arrival_date TIMESTAMPTZ,
    departure_date TIMESTAMPTZ,
    budget DECIMAL(10, 2) CHECK (budget >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT location_dates_order CHECK (departure_date >= arrival_date),
    -- DEFERRABLE дозволяє зсувати номери всередині транзакції, перевірка виконується під час COMMIT
    CONSTRAINT unique_visit_order UNIQUE (travel_plan_id, visit_order) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_plans_created_at ON travel_plans (created_at DESC, id);

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER travel_plans_updated_at
    BEFORE UPDATE ON travel_plans
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
