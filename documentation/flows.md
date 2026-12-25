# Flows

The journeys where access is checked or data changes hands.

## A guest joins

1. Opens `/join/<link token>`. The server checks the token and answers with the title and the host's name. **Denied:** unknown or replaced link, 404. Limited to 60 requests in 15 minutes per address.
2. Gives a name and agrees to be recorded. **Denied:** no consent, 400; the host changed the words while the page was open, 409, and the page shows the new ones. The server stores the words and the time and returns a participant token.
3. Green room. The browser opens the devices and makes a one-second test recording that is thrown away. Nothing is sent.
4. Enters. The WebSocket must come from the studio's own address and give a valid token within ten seconds. **Denied:** removed, 4003; full, 4008.

## Recording a take

1. The host presses Start. The server checks the role and the free space, stores the take and tells everyone a start time 3.5 seconds ahead. **Denied:** a guest's message is ignored.
2. Each browser starts by the server's clock and writes chunks to IndexedDB.
3. For each track the browser registers it, sends chunks with their SHA-256, then says how many there were. The server checks that the take is in the participant's session, the track is theirs, the start time is within the take, the hash matches, and the size limits hold. It answers only after the chunk is flushed to disk.
4. The server lists any missing chunks. The browser sends those, then deletes its copy.
5. The host presses Stop, or stops the take from the session page.

A removed guest can still finish uploading what was recorded. They cannot enter the studio again.

## Knowing when to pause

Each browser reports once a second or so what it is really doing: whether sound has been heard, when it last saved, how much space is left and whether its devices still work. `server/risks.ts` holds the list of what can cost a recording. The server adds the risks only it can see, such as a tab that closed. The host's page shows them, `get_session` returns them, and each becomes a marked moment. A weak call and a slow upload are shown but are not risks.

## Coming back after a crash

On any page of the studio the browser looks for unfinished tracks. A Web Lock shows whether another tab is still recording one. If not, it registers the track again, asks what is missing and sends it.

## Building the pack

Runs when a take has stopped and every track has arrived, failed, or been closed off by the host. A track that arrives later rebuilds the pack. A track closed off by the host keeps its pieces, so its guest can still send the rest, and then it is made again in full. After a restart, unfinished work is picked up again.

## Writing the transcript

Runs after a pack is ready, if a speech model or server is set. Each voice is transcribed on its own. A failure is shown with a way to try again, and does not affect the pack.

## Downloading, then deleting

1. The host downloads `pack.tar`, which holds the pack, the edit and any episodes. When the last byte has gone, the take is marked with the time. Making new files clears the mark.
2. The host deletes the take. **Denied:** still recording, or being worked on, 409; the disk is away, 503. Files go before the row.

The mark shows that the studio sent everything. It cannot show that the file was saved, so the page asks the host to check their copy.

## Giving someone an account

1. The owner makes an invitation. The link holds a random token after the `#`, so it is never sent in a web address. The database keeps its hash for seven days.
2. The person opens it and chooses a name, email and password. **Denied:** used, cancelled or expired, 404; an email already in use, 409.
3. A new password link works the same way, for one day. Using it ends that person's sign-ins, studio places and AI connections.
4. Removing someone locks them out first, then deletes their files, then their account. **Denied:** while they record, 409; the owner, 400.

## Connecting an AI tool

Only when the owner has turned it on in Settings, or `AI_TOOLS=true`. **Denied otherwise:** 404, checked on every request, so turning it off works at once.

1. The tool calls `/mcp` without a key and is told where to register and ask.
2. It registers a name and where to send the answer. **Denied:** anywhere but https, the host's own computer or a known editor.
3. The host signs in and approves on `/connect`, which shows where the answer goes. The answer is a code that works once, within five minutes, and only for the tool that asked (PKCE).
4. The tool swaps the code for a key. **If an old key turns up again,** the connection is ended for everyone holding it.
5. The host can disconnect the tool at any time, which works at once.

## Editing with an AI tool

`save_edit` checks the edit against the manifest and keeps only the fields it knows, so no file name or ffmpeg filter can come in. `render_edit` makes the episode in the take's `edits/` folder. **Denied:** while anyone is recording.

## Editing with files

1. The host selects "Get an editing link". The server checks that the take is theirs and signs a link for seven days.
2. `tools/studio.ts pull` downloads the pack. **Denied:** expired, altered or deleted, 404.
3. Everything after that happens on the editor's computer.

## Deleting

The host deletes a session. Everyone in it is disconnected, its records go, and then its files. Browsers with chunks left are told, and offer to save or delete them.
