import { describe, expect, test } from "bun:test";
import { Result } from "effect";
import { archiveSnapshot, diffSnapshot, type ArchivedItem, type ArchiveItem } from "../../src/domain/archive";
import { failedWith } from "../effect";

const item = (
  externalId: string,
  payload = `p-${externalId}`,
): ArchiveItem => ({ externalId, payload });
const archived = (externalId: string, payload = `p-${externalId}`, deletedAt: string | null = null): ArchivedItem => ({
  externalId,
  payload,
  deletedAt,
});
const snapshot = (...items: ArchiveItem[]) => Result.getOrThrow(archiveSnapshot("kindle", items));

describe("archiveSnapshot", () => {
  test("refuses an empty fetch, which would otherwise mark every archived item deleted", () => {
    expect(archiveSnapshot("kindle", [])).toEqual(failedWith("empty kindle"));
  });
});

describe("diffSnapshot", () => {
  test("sorts each item into added, changed, unchanged or deleted", () => {
    const changes = diffSnapshot(
      [archived("same"), archived("edited", "old"), archived("gone")],
      snapshot(item("same"), item("edited", "new"), item("new")),
    );

    expect(changes).toEqual({
      source: "kindle",
      added: [item("new")],
      changed: [item("edited", "new")],
      unchanged: ["same"],
      deleted: ["gone"],
    });
  });

  test("an item marked deleted that shows up again counts as changed, even with the same payload", () => {
    const changes = diffSnapshot([archived("back", "p", "t1")], snapshot(item("back", "p")));

    expect(changes).toMatchObject({ changed: [item("back", "p")], unchanged: [], deleted: [] });
  });

  test("an item already marked deleted is not deleted again", () => {
    const changes = diffSnapshot([archived("gone", "p", "t1"), archived("here")], snapshot(item("here")));

    expect(changes.deleted).toEqual([]);
  });
});
