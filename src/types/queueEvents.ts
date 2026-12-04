import { QueueEntry } from "./queueEntry.types";

export type QueueEvents = {
    enqueue: [entry: QueueEntry];
    markEntry: [entry: QueueEntry];
    remove: [id: string];
    connected: [id: string];
};    
