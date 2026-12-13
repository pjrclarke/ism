BEGIN;
CREATE TABLE IF NOT EXISTS station_media (
  id uuid PRIMARY KEY,
  station_id text NOT NULL REFERENCES stations(id),
  extension text NOT NULL CHECK (extension IN ('svg','png','webp')),
  bytes bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
