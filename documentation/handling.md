# Personal data

Recordings of people are personal data. If you run a studio in the UK or EU, you are the controller.

| Data | Why | Where | Kept until |
|---|---|---|---|
| Video, sound and shared screens | To make the episode | Server's data folder, and the guest's browser until uploaded | The host deletes the session. The browser's copy goes when the upload completes |
| Name, and time of consent | To label tracks and show that the person agreed | `studio.db` | The host deletes the session |
| Host's name and email | To sign in | `studio.db` | Removed by hand |
| IP addresses | Limiting repeated attempts | Memory only. Caddy and coturn may keep their own logs | Restart |

- Nothing is sent to any outside service. There are no analytics and no outside fonts or scripts.
- Pulling a pack copies the recording to another computer. Deleting the session does not delete that copy.
- An editing assistant that reads a transcript sends its text to that assistant's provider. Tell guests if you do this.
- Nothing is deleted automatically. Decide how long you keep recordings, and tell your guests.
- Do not use this for classified or similarly sensitive conversations. It has had no independent assurance.
