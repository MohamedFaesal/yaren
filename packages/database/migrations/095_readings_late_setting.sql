-- How many minutes after readings are due the alarm sounds, for all clinics and per clinic.
-- A clinic row left empty uses the value for all clinics.
ALTER TABLE app_settings
  ADD COLUMN readings_late_minutes integer NOT NULL DEFAULT 15
    CHECK (readings_late_minutes BETWEEN 1 AND 720);

ALTER TABLE clinic_wait_settings
  ADD COLUMN readings_late_minutes integer
    CHECK (readings_late_minutes IS NULL OR readings_late_minutes BETWEEN 1 AND 720);
