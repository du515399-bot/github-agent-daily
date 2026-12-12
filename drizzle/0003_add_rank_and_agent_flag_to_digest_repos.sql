ALTER TABLE `digest_repos` ADD COLUMN `rank` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `digest_repos` ADD COLUMN `is_agent` integer DEFAULT 0 NOT NULL;
