CREATE TABLE studies (
 id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL,
 name TEXT NOT NULL,
 units TEXT NOT NULL DEFAULT 'mm',
 revision INTEGER NOT NULL DEFAULT 1,
 document_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 last_opened_at TEXT,
 favorite INTEGER NOT NULL DEFAULT 0,
 client_key TEXT,
 UNIQUE(owner_id, client_key)
);
--> statement-breakpoint
CREATE INDEX studies_owner_updated ON studies(owner_id, updated_at DESC);
--> statement-breakpoint
CREATE TABLE study_revisions (
 study_id TEXT NOT NULL REFERENCES studies(id),
 revision INTEGER NOT NULL,
 document_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY(study_id, revision)
);
--> statement-breakpoint
CREATE TABLE study_drafts (
 study_id TEXT NOT NULL REFERENCES studies(id),
 session_id TEXT NOT NULL,
 base_revision INTEGER NOT NULL,
 edit_sequence INTEGER NOT NULL,
 document_json TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(study_id, session_id)
);
--> statement-breakpoint
CREATE TABLE geometry_assets (
 owner_id TEXT NOT NULL,
 content_hash TEXT NOT NULL,
 object_key TEXT NOT NULL,
 byte_length INTEGER NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY(owner_id, content_hash)
);
