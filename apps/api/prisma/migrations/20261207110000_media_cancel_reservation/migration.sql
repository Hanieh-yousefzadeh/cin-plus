BEGIN;
ALTER TABLE "ProcessingJob" DROP CONSTRAINT "MediaJob_shape";
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "MediaJob_shape" CHECK (
  status IN ('queued','running','succeeded','failed','cancelled') AND scope IN ('hls','download')
  AND (resolution IS NULL OR resolution IN (480,720,1080))
  AND (status <> 'running' OR lease_token IS NOT NULL)
  AND (status IN ('running','cancelled') OR lease_token IS NULL)
  AND (lease_token IS NULL) = (lease_until IS NULL)
);
COMMIT;
