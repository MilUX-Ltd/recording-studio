# 10. One owner, and other hosts with their own recordings

Status: accepted. Version 0.1.0.

## Decision

The first account owns the studio. The owner gives accounts to others with a link that works once. Each host sees, downloads and deletes only their own sessions. The owner sees names, emails and space used, and can reset or remove an account, but has no way in the studio to open someone else's recordings.

The owner can turn AI tools on in Settings. Where recordings are kept, how they are transcribed and the web address are shown there but changed only where the studio is installed.

## Why

A studio at home is worth sharing, and its disk is small. People need to take their recordings away and clear up after themselves, without the owner's help and without seeing each other's.

A web page that could change the recordings folder or the speech server would let anyone who stole a password write to any folder on the machine, or send every voice to an address of theirs. Turning on AI tools gives nothing by itself, because each host must still approve each tool.

## Consequences

- Whoever runs the machine can still open the files. The invitation page says so.
- There is one owner, and no way to hand that over except in the database.
- There is no limit on how much space one person uses.

## An idea for later

The Mac app could connect to a studio on a server, and give the host more choice over where downloads go and what an AI tool can reach. For now the Mac app and the server are two separate ways to run a studio.
