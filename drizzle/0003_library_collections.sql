CREATE TABLE library_collections (
 owner_id TEXT NOT NULL,
 id TEXT NOT NULL,
 parent_id TEXT,
 name TEXT NOT NULL COLLATE NOCASE,
 PRIMARY KEY (owner_id, id),
 FOREIGN KEY (owner_id, parent_id) REFERENCES library_collections(owner_id, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX library_collection_sibling_names
 ON library_collections(owner_id, COALESCE(parent_id,''), name COLLATE NOCASE);
