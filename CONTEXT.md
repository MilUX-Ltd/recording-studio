# Context

## What this is

A self-hosted studio for recording conversations between people in different places. It is for someone who records now and then, wants the quality of a paid service, and wants to keep the recordings to themselves. It runs on their Mac, a home server or a rented one.

## Who it serves

- **The host** runs the server, invites people, records, and then edits, with any program, or by chatting with an AI tool they connected.
- **The guest** is often not technical, may be nervous, and will use this once. They get one link, one form and one obvious button at each step. If something fails, it must fail in a way that loses nothing and tells them what to do.

## Words we use

| Word | Means |
|---|---|
| Session | One planned conversation, with one invitation link |
| Take | One press of Start to one press of Stop. Shown to people as "Recording 1" |
| Participant | A host or guest inside a session |
| Track | One camera, microphone or screen, from one participant, in one take. Someone who reloads makes a second set |
| Chunk | About two seconds of a track. The unit of saving and uploading |
| Edit pack | The folder made from a take: aligned voices, original video and a manifest |
| Edit | A list of what to keep, in order. It never changes the recording |
| Episode | The finished video or sound made from an edit |
| At risk | Something is happening that could cost someone's recording. A weak call is not |
| Stem | One person's voice for the whole take, aligned with everyone else's |

## Principles

1. **The recording comes first.** The call, the upload and the interface may all fail. The recording on the participant's computer may not.
2. **Never lose sound.** Where sound and video compete, sound wins.
3. **Keep the original.** Camera files are never compressed again on the server.
4. **Few moving parts.** One process, one database file, one folder of recordings. An occasional user should be able to forget it for three months and find it working.
5. **Whoever installs it chooses.** Where it runs, where recordings go, how they are transcribed and whether AI tools may connect. Each has a sensible default, and none ties them to one company.
6. **Say what is happening** in plain words, above all what the person must do next.

## Public interface

Semantic versioning covers:

- the settings in `documentation/variables.md`
- the edit pack: file layout and `manifest.json` (which has its own `version`)
- `edit.json` and the commands in `tools/studio.ts`
- the data folder, which a newer version must be able to upgrade in place

- the names and meaning of the AI tools at `/mcp`

The HTTP and WebSocket interfaces are private to the web app and may change at any time.

## Decisions

In [docs/adr](docs/adr).
