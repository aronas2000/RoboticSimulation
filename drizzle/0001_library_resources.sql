CREATE TABLE library_resources (
 owner_id TEXT NOT NULL,
 id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 name TEXT NOT NULL,
 asset_ref TEXT NOT NULL,
 definition_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY(owner_id, id, version),
 FOREIGN KEY(owner_id, asset_ref) REFERENCES geometry_assets(owner_id, content_hash)
);
--> statement-breakpoint
CREATE INDEX library_resources_owner_created ON library_resources(owner_id, created_at DESC);
