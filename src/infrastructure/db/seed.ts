import { mapSequential } from "../../shared/sequential";
import { db } from "./client";
import { sources } from "./schema";

const sourceNames = ["kindle", "readwise"];

await mapSequential(sourceNames, (sourceName) => {
  const now = new Date().toISOString();
  return db.insert(sources).values({ sourceName, createdAt: now, updatedAt: now }).onConflictDoNothing();
});
