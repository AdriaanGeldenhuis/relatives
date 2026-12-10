-- =============================================
-- SCHEDULE: REPEATING EVENTS KEEP GOING
-- Additive and safe to run more than once. The deploy applies it through
-- maintenance/release-check.php (RELATIVES_SCHEDULE_SERIES_SQL).
-- =============================================
--
-- A repeating event is stored as its original event (holding the repeat rule)
-- plus one row per later occurrence (recurrence_parent_id = the original).
-- Occurrences are now created ahead on a rolling horizon, so a series no
-- longer stops after ten occurrences (schedule/series.php).
--
--   recurrence_slot: the date and time a repeating event's occurrence was
--                    planned for. It is set when that one occurrence is moved
--                    to another day, so the series neither creates it again
--                    nor shifts the rest of the series. On the original event
--                    it then holds the series' first slot. NULL means the
--                    event's starts_at is its slot (every row before this
--                    migration, and every occurrence that was never moved
--                    on its own).

ALTER TABLE events
    ADD COLUMN IF NOT EXISTS recurrence_slot DATETIME NULL DEFAULT NULL AFTER recurrence_parent_id;
