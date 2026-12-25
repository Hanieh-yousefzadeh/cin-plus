CREATE TABLE "ConsumptionSession" (
  id UUID PRIMARY KEY, account_id UUID NOT NULL, item_id UUID NOT NULL,
  release_id UUID NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('watch', 'download')),
  expected BIGINT NOT NULL CHECK (expected > 0),
  started_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  transferred BOOLEAN NOT NULL DEFAULT FALSE,
  evidence JSONB NOT NULL DEFAULT '{}',
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  credited BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX "ConsumptionSession_started_at_idx" ON "ConsumptionSession" (started_at);
CREATE TABLE "CatalogConsumption" (
  item_id UUID NOT NULL, account_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('watch', 'download')),
  day DATE NOT NULL, completed_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (item_id, account_id, kind, day)
);
CREATE INDEX "CatalogConsumption_completed_at_idx" ON "CatalogConsumption" (completed_at);
