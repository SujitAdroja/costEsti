-- Hosting Cost Advisor schema. The six tables from the build guide (slide 14),
-- plus documents (uploaded text), settings (company form, self-hosting inputs) and jobs (background worker queue).

CREATE TABLE IF NOT EXISTS projects (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  repo_url      TEXT,
  local_path    TEXT,
  branch        TEXT DEFAULT 'main',
  owner         TEXT,
  workdir       TEXT,
  last_commit   TEXT,
  scan_status   TEXT DEFAULT 'new',      -- new | scanning | ready | error
  scan_error    TEXT,
  growth_suggestion JSONB,
  created_at    TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS needs (
  id            SERIAL PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,
  label         TEXT,
  must_have     BOOLEAN NOT NULL DEFAULT true,
  status        TEXT NOT NULL DEFAULT 'built',   -- built | planned
  evidence      TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT 'scanner', -- scanner | rules | document | manual
  detail        JSONB DEFAULT '{}'::jsonb,
  approved      BOOLEAN NOT NULL DEFAULT false,  -- counts in estimates only once approved
  pending       TEXT,                            -- null | add | remove (proposed by a push)
  origin_commit TEXT,
  created_at    TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS needs_project ON needs(project_id);

CREATE TABLE IF NOT EXISTS growth (
  project_id    INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  stages        JSONB NOT NULL,
  assumptions   JSONB NOT NULL,
  preset        TEXT,
  scenario      TEXT DEFAULT 'expected',
  weights       JSONB,
  updated_at    TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS prices (
  id            SERIAL PRIMARY KEY,
  provider      TEXT NOT NULL,
  item          TEXT NOT NULL,
  region        TEXT NOT NULL,
  unit          TEXT NOT NULL,
  unit_price    DOUBLE PRECISION NOT NULL,
  currency      TEXT NOT NULL DEFAULT 'USD',
  sku           TEXT,
  source        TEXT,
  effective_date DATE NOT NULL,
  loaded_at     TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS prices_lookup ON prices(provider, item, effective_date);

CREATE TABLE IF NOT EXISTS host_features (
  id            SERIAL PRIMARY KEY,
  host          TEXT NOT NULL,
  feature       TEXT NOT NULL,
  value         TEXT NOT NULL,     -- yes | no | partial
  note          TEXT,
  checked_at    DATE NOT NULL,
  UNIQUE(host, feature)
);

CREATE TABLE IF NOT EXISTS estimates (
  id            SERIAL PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  commit_sha    TEXT,
  trigger       TEXT NOT NULL,      -- approval | push | manual
  status        TEXT NOT NULL DEFAULT 'current', -- current | pending | approved | rejected | skipped
  inputs        JSONB NOT NULL,     -- exact needs, growth, prices and settings used
  result        JSONB NOT NULL,
  diff          JSONB,              -- for pushes: needs added/removed + cost change
  price_date    DATE,
  message       TEXT,
  created_at    TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS estimates_project ON estimates(project_id, created_at);

CREATE TABLE IF NOT EXISTS documents (
  id            SERIAL PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  filename      TEXT NOT NULL,
  text          TEXT NOT NULL,
  reader        TEXT,               -- claude | rules
  created_at    TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  key           TEXT PRIMARY KEY,
  value         JSONB NOT NULL,
  updated_at    TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id            SERIAL PRIMARY KEY,
  type          TEXT NOT NULL,
  payload       JSONB NOT NULL,
  status        TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | failed
  result        JSONB,
  error         TEXT,
  created_at    TIMESTAMPTZ DEFAULT now(),
  started_at    TIMESTAMPTZ,
  finished_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, id);
