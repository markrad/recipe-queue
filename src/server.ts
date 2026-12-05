import express, { type Request, type Response } from "express";
import morgan from "morgan";
import favicon from 'serve-favicon';
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";

import { QueueFileManager } from "./queue.ts";
import { QueueEntry } from "./types/queueEntry.types.ts";
import { QueueEvents } from "./types/queueEvents.ts";
import { uniqueNamesGenerator, adjectives, animals  } from "unique-names-generator";

const DEFAULT_PORT = 3010;

const app = express();
const port = Number(process.env.PORT ?? DEFAULT_PORT);
const queueToken = process.env.QUEUE_TOKEN ?? "";
const bus = new EventEmitter<QueueEvents>();
const queue = new QueueFileManager(bus);

app.set("view engine", "pug");
app.set("views", join(dirname(fileURLToPath(import.meta.url)), "views"));
app.use("/styles", express.static(join(dirname(fileURLToPath(import.meta.url)), "styles")));
app.use("/scripts", express.static(join(dirname(fileURLToPath(import.meta.url)), "scripts")));
app.use(favicon(join(dirname(fileURLToPath(import.meta.url)), 'media/recipeq.png')));
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

function requireQueueToken(req: Request, res: Response): boolean {
    if (!queueToken) return true;
    const supplied = req.header("x-queue-token") ?? req.query.token;
    if (supplied === queueToken) return true;
    res.status(401).json({ error: "Unauthorized" });
    return false;
}
app.use(morgan('dev', {
    stream: {
        write: message => {
            console.debug(`Morgan: ${message.trim()}`);
        }
    }
}));

app.get("/", async (_req: Request, res: Response) => {
    res.render("index", { error: null, duplicate: false });
});

app.post("/submit", async (req: Request, res: Response) => {
    const url = String(req.body.url ?? "").trim();
    if (!url) {
        res.status(400).json({ success: false, error: 'Please paste a Facebook link' });
        return;
    }
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" || (parsed.hostname !== "facebook.com" && !parsed.hostname.endsWith(".facebook.com"))) {
            throw new Error("Not a Facebook link");
        }
    } 
    catch {
        res.status(400).json({ success: false, error: 'That does not look like a Facebook link. Please paste a facebook.com link' });
        return;
    }
    const { duplicate } = await queue.enqueue(url);
    if (duplicate) {
        res.status(409).json({ success: false, error: 'Specified entry already exists in the queue'});
        return;
    }
 
    res.status(200).json({ success: true });
});

app.get('/events', (req: Request, res: Response) => {
    const clientId = uniqueNamesGenerator({ dictionaries: [ adjectives, animals ] }) ;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    res.write('event: connected\ndata: ' + clientId + '\n\n');
    console.log(`Client ${clientId} connected`);
    
    const onMarkEntry = (payload: QueueEntry) => {
        console.log(`markEntry: ${payload.id} -> ${clientId}`);
        res.write(`event: markEntry\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const onEnqueue = (payload: QueueEntry) => {
        console.log(`enqueue: ${payload.id} -> ${clientId}`);
        res.write(`event: enqueue\ndata: ${JSON.stringify(payload)}\n\n`);
    }

    const onRemoveEntry = (id: string) => {
        console.log(`remove: ${id} -> ${clientId}`);
        res.write(`event: remove\ndata: ${id}\n\n`);
    }

    bus.on('markEntry', onMarkEntry);
    bus.on('enqueue', onEnqueue);
    bus.on('remove', onRemoveEntry);

    res.write(`event: snapshot\ndata: ${JSON.stringify(queue.queueContent)}\n\n`);

    const keepAlive = setInterval(() => {
        res.write(": keepalive\n\n");
    }, 25000);

    req.on('close', () => {
        clearInterval(keepAlive);
        bus.off('markEntry', onMarkEntry);
        bus.off('enqueue', onEnqueue);
        bus.off('remove', onRemoveEntry);
    });
});

// Read-only queue feed for the scheduled Muse processor.
// If QUEUE_TOKEN is set, callers must send it as x-queue-token.
app.get("/queue", async (req: Request, res: Response) => {
    if (!requireQueueToken(req, res)) return;
    res.json({ entries: queue.queueContent });
});

// Optional status update, also guarded by QUEUE_TOKEN when set.
// The Muse processor can also simply keep its own processed list
// and leave this endpoint unused.
app.post("/queue/:id/complete", async (req: Request, res: Response) => {
    if (!requireQueueToken(req, res)) return;
    const status = req.body.status;
    if (status !== "done" && status !== "failed") {
        res.status(400).json({ error: 'status must be "done" or "failed"' });
        return;
    }
    const entry = await queue.markEntry(req.params.id, status, {
        mealieSlug: typeof req.body.mealieSlug === "string" ? req.body.mealieSlug : undefined,
        error: typeof req.body.error === "string" ? req.body.error : undefined,
    });
    if (!entry) {
        res.status(404).json({ error: "Entry not found" });
        return;
    }
    res.json({ entry });
});

app.get("/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
});

app.listen(port, () => {
    console.log(`Recipe queue listening on port ${port}`);
});
