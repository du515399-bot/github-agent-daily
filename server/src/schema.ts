// Drizzle schema for this space: one digest per day and its candidate repos.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const digests = sqliteTable("digests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // Asia/Shanghai calendar day, "YYYY-MM-DD".
  day: text("day").notNull().unique(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const digestRepos = sqliteTable("digest_repos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  digestId: integer("digest_id").notNull(),
  fullName: text("full_name").notNull(),
  url: text("url").notNull(),
  description: text("description").notNull().default(""),
  stars: integer("stars").notNull(),
  forks: integer("forks").notNull().default(0),
  language: text("language"),
  topics: text("topics").notNull().default("[]"),
  repoCreatedAt: text("repo_created_at").notNull().default(""),
  // Position in the day's pick order (agent picks first, then star velocity).
  rank: integer("rank").notNull().default(0),
  // 1 when the repo was picked as an Agent/智能体 project.
  isAgent: integer("is_agent").notNull().default(0),
  // One-line Chinese intro written by the model from the repo's real fields.
  blurb: text("blurb"),
});
