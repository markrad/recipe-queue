import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { QueueEntriesSchema, QueueEntry, QueueEntrySchema, QueueStatus, QueueStatusSchema } from "./types/queueEntry";
import z from "zod";
import EventEmitter from "node:events";
import { QueueEvents } from "./types/queueEvents";

// Compare queue URLs ignoring hostname case, trailing slashes and
// query/fragment differences, so the same link pasted in a slightly
// different form still counts as a duplicate. The stored URL is left
// untouched.
function normalizeUrl(raw: string): string {
    try {
        const parsed = new URL(raw);
        const path = parsed.pathname.replace(/\/+$/, "") || "/";
        return `${parsed.protocol}//${parsed.hostname.toLowerCase()}${path}`;
    }
    catch {
        return raw;
    }
}

export class QueueFileManager {
    #queueFilePath: string;
    #queueContent: QueueEntry[];
    #pendingUpdates: Promise<void> = Promise.resolve();
    #bus: EventEmitter<QueueEvents>;

    constructor(bus: EventEmitter<QueueEvents>, queueFilePath: string = process.env.QUEUE_FILE ?? "./data/queue.json") {
        if (!bus) {
            throw new Error('Event Emitter is missing or invalid');
        }

        this.#bus = bus;
        this.#queueFilePath = queueFilePath;

        // Create the queue directory on first run instead of failing to start.
        mkdirSync(dirname(this.queueFilePath), { recursive: true });

        if (existsSync(this.queueFilePath)) {
            try {
                const raw = readFileSync(this.queueFilePath, 'utf-8');
                const result = QueueEntriesSchema.safeParse(JSON.parse(raw));
                if (!result.success) {
                    throw new Error('Queue file format is not valid');
                }
                this.#queueContent = result.data;
            }
            catch (err) {
                // A corrupt queue file must not prevent startup: keep a copy
                // for inspection and start with an empty queue.
                const backup = `${this.queueFilePath}.corrupt-${Date.now()}`;
                try {
                    renameSync(this.queueFilePath, backup);
                }
                catch {
                    // If the backup fails, fall through and overwrite below.
                }
                console.error(`Queue file ${this.queueFilePath} is not valid (${err}); moved to ${backup} and starting with an empty queue.`);
                writeFileSync(this.queueFilePath, '[]', 'utf8');
                this.#queueContent = [];
            }
        }
        else {
            writeFileSync(this.queueFilePath, '[]', 'utf8');
            this.#queueContent = [];
        }
    }

    get queueFilePath(): string {
        return this.#queueFilePath;
    }

    get queueContent(): QueueEntry[] {
        return Array.isArray(this.#queueContent) ? this.#queueContent : [];
    }

    async enqueue(url: string): Promise<{ entry: QueueEntry; duplicate: boolean }> {
        return this.#serialize(async () => {
            const existing = this.#queueContent.find((entry) => normalizeUrl(entry.url) === normalizeUrl(url));
            if (existing) {
                return { entry: existing, duplicate: true };
            }
            const entry: QueueEntry = {
                id: randomUUID(),
                url,
                status: "pending",
                submittedAt: new Date(),
            };
            try {
                QueueEntrySchema.parse(entry);
            }
            catch (err) {
                console.error(`Internal error - format of generated QueueEntry failed validation: ${err}`);
                throw err;
            }
            this.#queueContent.unshift(entry);
            await this.#saveQueue();
            this.#bus.emit('enqueue', entry);
            return { entry, duplicate: false };
        });
    }

    async markEntry(id: string, status: QueueStatus, extra?: Partial<QueueEntry>): Promise<QueueEntry | null> {
        return this.#serialize(async () => {
            const entry: QueueEntry | undefined = this.#queueContent.find((item) => item.id == id);
            if (!entry) {
                console.error(`Specified id is not present ${id}`);
                return null;
            }

            const statusCheck = QueueStatusSchema.safeParse(status);
            if (!statusCheck.success) {
                console.error(`Invalid status passed: ${status}`);
                return null;
            }

            entry.status = status;
            Object.assign(entry, extra);
            await this.#saveQueue();
            this.#bus.emit('markEntry', entry);
            return entry;
        });
    }

    async removeEntryById(id: string): Promise<boolean> {
        return (await this.#removeEntries((item) => item.id === id)) > 0;
    }

    async removeEntryByDate(older: Date): Promise<boolean> {
        await this.#removeEntries((item) => this.#isOnOrBefore(item.submittedAt, older));
        return true;
    }

    async removeEntryByStatus(status: QueueStatus | QueueStatus[]): Promise<boolean> {
        const statusArr = Array.isArray(status) ? status : [status];
        await this.#removeEntries((item) => statusArr.includes(item.status));
        return true;
    }

    #serialize<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.#pendingUpdates.then(operation);
        this.#pendingUpdates = result.then(() => undefined, () => undefined);
        return result;
    }

    #removeEntries(predicate: (entry: QueueEntry) => boolean): Promise<number> {
        return this.#serialize(async () => {
            const entries = this.#queueContent.filter(predicate);
            for (const entry of entries) {
                const index = this.#queueContent.findIndex((item) => item.id === entry.id);
                this.#queueContent.splice(index, 1);
                this.#bus.emit("remove", entry.id);
            }
            await this.#saveQueue();
            return entries.length;
        });
    }

    #isOnOrBefore(a: Date, b: Date) {
        const dateA = new Date(a.getFullYear(), a.getMonth(), a.getDate());
        const dateB = new Date(b.getFullYear(), b.getMonth(), b.getDate());
        return dateA.getTime() <= dateB.getTime();
    }
    async #saveQueue() {
        const file = this.#queueFilePath;
        await mkdir(dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(this.queueContent, null, 2) + "\n", "utf8");
        await rename(tmp, file);
    }
}
