BEGIN;
CREATE TABLE IF NOT EXISTS station_documents (
  id uuid PRIMARY KEY,
  filename text NOT NULL,
  pdf bytea NOT NULL,
  extraction jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS stations (
  id text PRIMARY KEY,
  published_version integer
);
CREATE TABLE IF NOT EXISTS station_versions (
  station_id text NOT NULL REFERENCES stations(id),
  version integer NOT NULL CHECK (version > 0),
  phase text NOT NULL CHECK (phase IN ('draft','review','approved','published')),
  model jsonb NOT NULL,
  document_id uuid REFERENCES station_documents(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (station_id,version)
);
CREATE TABLE IF NOT EXISTS station_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  station_id text NOT NULL REFERENCES stations(id),
  version integer NOT NULL,
  action text NOT NULL,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
