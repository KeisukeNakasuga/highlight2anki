import { sqliteTable, integer, text, unique } from "drizzle-orm/sqlite-core";

export const sources = sqliteTable("sources", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceName: text("source_name").notNull().unique(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const archive = sqliteTable(
  "archive",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id),
    externalId: text("external_id").notNull(),
    payload: text("payload").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    /** When a full sync last found the item gone from its source; null while it still exists there. */
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    sourceExternalUnique: unique().on(table.sourceId, table.externalId),
  }),
);

/** One CardCandidate per archived item that has ever qualified. Rows are withdrawn, never removed. */
export const cardCandidates = sqliteTable("card_candidates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  archiveId: integer("archive_id")
    .notNull()
    .unique()
    .references(() => archive.id),
  text: text("text").notNull(),
  note: text("note"),
  title: text("title").notNull(),
  authors: text("authors").notNull(),
  location: integer("location"),
  /** When the archived item stopped qualifying; null while it still does. */
  withdrawnAt: text("withdrawn_at"),
  createdAt: text("created_at").notNull(),
  /** Moves whenever the content changes or the candidate is withdrawn or comes back. */
  updatedAt: text("updated_at").notNull(),
});
