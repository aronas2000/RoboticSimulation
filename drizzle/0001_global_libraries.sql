CREATE TABLE library_resources (
 owner_id TEXT NOT NULL,
 id TEXT NOT NULL,
 archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
 PRIMARY KEY (owner_id, id)
);
--> statement-breakpoint
CREATE TABLE library_versions (
 owner_id TEXT NOT NULL,
 resource_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK (version > 0),
 definition_json TEXT NOT NULL,
 published_at TEXT NOT NULL,
 PRIMARY KEY (owner_id, resource_id, version),
 FOREIGN KEY (owner_id, resource_id) REFERENCES library_resources(owner_id, id)
);
