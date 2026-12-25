# Flows

The journeys where access is checked or data changes hands.

## A guest joins

1. Opens `/join/<link token>`. The server checks the token and answers with the title and the host's name. **Denied:** unknown or replaced link, 404. Limited to 60 requests in 15 minutes per address.
2. Gives a name and agrees to be recorded. **Denied:** no consent, 400. The server stores the time of consent and returns a participant token.
3. Green room. The browser opens the devices and makes a one-second test recording that is thrown away. Nothing is sent.
4. Enters. The WebSocket must come from the studio's own address and give a valid token within ten seconds. **Denied:** removed, 4003; full, 4008.

## Recording a take

1. The host presses Start. The server checks the role and the free space, stores the take and tells everyone a start time 3.5 seconds ahead. **Denied:** a guest's message is ignored.
2. Each browser starts by the server's clock and writes chunks to IndexedDB.
3. For each track the browser registers it, sends chunks with their SHA-256, then says how many there were. The server checks that the take is in the participant's session, the track is theirs, the start time is within the take, the hash matches, and the size limits hold. It answers only after the chunk is flushed to disk.
4. The server lists any missing chunks. The browser sends those, then deletes its copy.
5. The host presses Stop, or stops the take from the session page.

A removed guest can still finish uploading what was recorded. They cannot enter the studio again.

## Coming back after a crash

On any page of the studio the browser looks for unfinished tracks. A Web Lock shows whether another tab is still recording one. If not, it registers the track again, asks what is missing and sends it.

## Building the pack

Runs when a take has stopped and every track has arrived, failed, or been closed off by the host. A track that arrives later rebuilds the pack. After a restart, unfinished work is picked up again.

## Editing

1. The host presses "Edit with Claude". The server checks that the take is theirs and signs a link for seven days.
2. `tools/studio.ts pull` downloads the pack. **Denied:** expired, altered or deleted, 404.
3. Everything after that happens on the editor's computer.

## Deleting

The host deletes a session. Everyone in it is disconnected, its records go, and then its files. Browsers with chunks left are told, and offer to save or delete them.
