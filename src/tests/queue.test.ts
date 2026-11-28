// src/tests/queue.test.ts
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QueueFileManager } from "../queue.ts";
import EventEmitter from "node:events";
import { readFileSync } from "node:fs";
import type { QueueEntry } from "../types/queueEntry.types.ts";

describe("QueueFileManager", () => {
    let tempDir: string;
    let queueFilePath: string;
    let queue: QueueFileManager;
    const bus = new EventEmitter();

    beforeEach(async () => {
        tempDir = await mkdtemp(join(tmpdir(), "recipe-queue-test-"));
        queueFilePath = join(tempDir, "queue.json");

        // QueueFileManager expects the queue file to exist when it starts.
        await writeFile(queueFilePath, "[]", "utf8");
        queue = new QueueFileManager(bus, queueFilePath);
    });

    afterEach(async () => {
        await rm(tempDir, { recursive: true, force: true });
    });

    it("saves a new entry and does not add the same URL twice", async () => {
        const url = "https://www.facebook.com/share/r/example/";

        const first = await queue.enqueue(url);

        expect(first.duplicate).toBe(false);
        expect(first.entry.status).toBe("pending");
        expect(queue.queueContent).toHaveLength(1);

        const saved = JSON.parse(await readFile(queueFilePath, "utf8"));
        expect(saved).toHaveLength(1);

        const second = await queue.enqueue(url);

        expect(second.duplicate).toBe(true);
        expect(queue.queueContent).toHaveLength(1);
    });

    it("serializes concurrent enqueues without losing entries or adding duplicates", async () => {
        const duplicateUrl = "https://www.facebook.com/share/r/duplicate/";
        const urls = [
            duplicateUrl,
            "https://www.facebook.com/share/r/first/",
            duplicateUrl,
            "https://www.facebook.com/share/r/second/",
            duplicateUrl,
        ];

        const results = await Promise.all(urls.map((url) => queue.enqueue(url)));
        const saved = JSON.parse(await readFile(queueFilePath, "utf8"));

        expect(results.filter((result) => !result.duplicate)).toHaveLength(3);
        expect(results.filter((result) => result.duplicate)).toHaveLength(2);
        expect(queue.queueContent).toHaveLength(3);
        expect(saved).toHaveLength(3);
        expect(new Set(saved.map((entry: { url: string }) => entry.url)).size).toBe(3);
    });

    it("emits the changed entry after enqueueing and marking it", async () => {
        type SavedEntry = { id: string; status: string; mealieSlug?: string };
        const events: Array<{
            name: string;
            entry: QueueEntry;
            saved: SavedEntry[];
        }> = [];
        const recordEvent = (name: string) => (entry: QueueEntry) => {
            events.push({
                name,
                entry: { ...entry },
                saved: JSON.parse(readFileSync(queueFilePath, "utf8")) as SavedEntry[],
            });
        };
        const onEnqueue = recordEvent("enqueue");
        const onMarkEntry = recordEvent("markEntry");
        bus.on("enqueue", onEnqueue);
        bus.on("markEntry", onMarkEntry);

        try {
            const url = "https://www.facebook.com/share/r/callback/";
            const { entry } = await queue.enqueue(url);
            await queue.enqueue(url);
            await queue.markEntry(entry.id, "done", { mealieSlug: "callback-recipe" });

            expect(events.map(({ name }) => name)).toEqual(["enqueue", "markEntry"]);
            expect(events[0]?.entry).toMatchObject({ id: entry.id, url, status: "pending" });
            expect(events[0]?.saved).toHaveLength(1);
            expect(events[0]?.saved[0]?.status).toBe("pending");
            expect(events[1]?.entry).toMatchObject({
                id: entry.id,
                status: "done",
                mealieSlug: "callback-recipe",
            });
            expect(events[1]?.saved[0]).toMatchObject({
                id: entry.id,
                status: "done",
                mealieSlug: "callback-recipe",
            });
        } finally {
            bus.off("enqueue", onEnqueue);
            bus.off("markEntry", onMarkEntry);
        }
    });
});