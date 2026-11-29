$(function () {
    var eventSource = null;

    function createEntryElement(payload) {
        const $li = $("<li>").addClass("queue-entry").attr("id", "entry-" + payload.id);
        const $status = $("<span>").addClass("entry-status").text(payload.status);
        if (payload.status === "failed") {
            $status.addClass("error");
        }
        $li.append($status);
        $li.append($("<span>").addClass("entry-name").text(" — "));
        $li.append($("<a>").addClass("entry-name")
            .attr("href", payload.url)
            .attr("target", "_blank")
            .text(payload.url));
        $li.append($("<div>").addClass("entry-submitted-at").text(`Submitted: ${new Date(payload.submittedAt).toString()}`));
        if (payload.mealieSlug) {
            $li.append($("<div>").text(`Mealie: ${payload.mealieSlug}`));
        }
        if (payload.error) {
            $li.append($("<div>").addClass("error").text(payload.error));
        }
        return $li;
    }

    function createNewEntry(payload) {
        $("#queue-container").prepend(createEntryElement(payload));
        $("#empty-queue").hide();
    }

    $("#submit-form").on("submit", async function (event) {
        event.preventDefault();

        var form = this;
        var button = $(form).find("button[type=submit]");
        button.prop("disabled", true);

        try {
            var response = await fetch(form.action, {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                    "Accept": "application/json"
                },
                body: new URLSearchParams(new FormData(form))
            });
            var result = await response.json();

            if (result.success === true) {
                form.reset();
                // status.text("Recipe queued. Refreshing the queue...");
                // window.setTimeout(function () {
                //     window.location.reload();
                // }, 700);
            } else {
                status.addClass("error").text(result.error || "Unable to queue recipe.");   // TODO: Add an error dialog message
            }
        } catch (error) {
            console.error("Failed to submit recipe:", error);
            status.addClass("error").text("Could not submit the recipe. Please try again.");
        } finally {
            button.prop("disabled", false);
        }
    });

    function setConnectionState(isConnected,label) {
        $('#status-dot').toggleClass('connected', isConnected).toggleClass('disconnected', !isConnected);
        $('#status-dot').toggleClass('disconnected', !isConnected);
        $('#status-dot').attr('title', label);
        $('#status-dot').attr('aria-label', label);
    }

    function handleQueueSnapshot(rawData) {
        var entries;
        try {
            entries = JSON.parse(rawData);
        } catch (err) {
            console.error("Failed to parse SSE queue snapshot:", err, rawData);
            return;
        }
        if (!Array.isArray(entries)) {
            console.error("Invalid SSE queue snapshot:", rawData);
            return;
        }

        const $queue = $("#queue-container").empty();
        entries.forEach(function (entry) {
            $queue.append(createEntryElement(entry));
        });
        $("#empty-queue")
            .text(entries.length === 0 ? "No links queued yet." : "")
            .toggle(entries.length === 0);
    }

    function handleMarkEntryEvent(rawData) {
        var payload;
        try {
            payload = JSON.parse(rawData);
            $li = $("#entry-" + payload.id);
            if ($li.length > 0) {
                $li.find(".entry-status").text(payload.status).addClass(payload.status === 'failed' ? 'error' : '');
                if (payload.error) {
                    $li.append($("<div>").addClass("error").text(payload.error));
                }
            } else {
                console.warn("Received markEntry event for unknown entry ID:", payload.id);
            }   
        } catch (err) {
            console.error("Failed to parse SSE JSON payload:", err, rawData);
            return;
        }
    }

    function handleEnqueueEvent(rawData) {
        var payload;
        try {
            payload = JSON.parse(rawData);
            createNewEntry(payload);
        } catch (err) {
            console.error("Failed to parse SSE JSON payload:", err, rawData);
            return;
        }
    }

    function handleRemoveEntryEvent(rawData) {
        var payload;
        try {
            payload = JSON.parse(rawData);
        } catch (err) {
            console.error("Failed to parse SSE JSON payload:", err, rawData);
            return;
        }

        // appendLogEntry(payload);
    }
    function connectEventStream() {
        if (!window.EventSource) {
            setConnectionState(false,"SSE not supported in this browser");
            return;
        }

        eventSource = new EventSource("/events");

        eventSource.onopen = function () {
            setConnectionState(true, "Connected to server");
        };

        eventSource.onmessage = function (event) {
            handleServerPayload(event.data);
        };

        // Optional: handle named events if your server sends `event: status\n`
        eventSource.addEventListener("markEntry", function (event) {
            handleMarkEntryEvent(event.data);
        });

        eventSource.addEventListener("snapshot", function (event) {
            handleQueueSnapshot(event.data);
        });

        eventSource.addEventListener('enqueue', function (event) {
            handleEnqueueEvent(event.data);
        });

        eventSource.addEventListener('removeEntry', function (event) {
            handleRemoveEntryEvent(event.data);
        });

        eventSource.onerror = function () {
            // EventSource automatically retries; reflect transient state in the UI
            if (eventSource.readyState === EventSource.CLOSED) {
                setConnectionState(false,"Disconnected");
            } else {
                setConnectionState(false, "Reconnecting...");
            }
        };
    }

    connectEventStream();

    // Close the stream cleanly on navigation or page unload
    $(window).on("beforeunload", function () {
        if (eventSource) {
            eventSource.close();
            eventSource = null;
        }
    });
});