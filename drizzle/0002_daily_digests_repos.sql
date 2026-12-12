DROP TABLE IF EXISTS entries;
--> statement-breakpoint
DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
CREATE TABLE digests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL UNIQUE,
  fetched_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE digest_repos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  digest_id INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  stars INTEGER NOT NULL,
  forks INTEGER NOT NULL DEFAULT 0,
  language TEXT,
  topics TEXT NOT NULL DEFAULT '[]',
  repo_created_at TEXT NOT NULL DEFAULT '',
  blurb TEXT
);
