-- Owner-scoped catalog of individually imported supplier CAD files. Existing Studies and libraries remain unchanged.
CREATE TABLE mcmaster_parts (
 owner_id TEXT NOT NULL,
 id TEXT NOT NULL,
 part_number TEXT NOT NULL,
 name TEXT NOT NULL,
 collection_id TEXT,
 filename TEXT NOT NULL,
 format TEXT NOT NULL,
 asset_hash TEXT NOT NULL,
 asset_bytes INTEGER NOT NULL,
 notes TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,id),
 UNIQUE(owner_id,part_number),
 FOREIGN KEY(owner_id,collection_id) REFERENCES library_collections(owner_id,id)
);
--> statement-breakpoint
CREATE INDEX mcmaster_parts_collection ON mcmaster_parts(owner_id,collection_id);
