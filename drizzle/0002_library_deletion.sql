-- Retain published definitions for Studies that pin a deleted catalog resource.
ALTER TABLE library_resources ADD COLUMN deleted_at TEXT;
