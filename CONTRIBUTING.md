# Contributing

Thank you for helping. This is a small project looked after in spare time, so replies may take a while.

## Report a problem

Open an issue and say what you did, what you expected and what happened, with your version, how you run it and your browser. **Never attach a recording, an invitation or editing link, a token, or your `.env`.** Report security problems privately, as [SECURITY.md](SECURITY.md) explains.

## Suggest something

Open an issue before you write a large change, so that no work is wasted. The studio aims to do one job well: record people in different places without losing anything, and hand the result over. We say no to most additions. Things we do not plan: an editing screen, live streaming, phone apps, user roles.

## Make a change

You need Node 22.18 or later and `ffmpeg`.

```sh
npm install
npx playwright install chromium
npm run build && npm start
```

Open <http://localhost:3000> and enter the setup code from the terminal. Open the invitation link in another Chrome profile to be your own guest. [Building the Mac app](documentation/building-the-mac-app.md) is separate.

1. Read [CONTEXT.md](CONTEXT.md), and [LESSONS.md](LESSONS.md) for what has gone wrong before.
2. Write a test that fails without your change.
3. Run the checks:

   | Command | Checks |
   |---|---|
   | `npm run check` | Types |
   | `npm test` | The server, alignment, editing tools and AI connection |
   | `npm run e2e` | Several simulated people recording together in Chromium |
   | `npm test` in `mac/` | The Mac app's window and what it starts. After `npm ci`, `npm run programs` and `npm run stage` there |

4. Add a line to [CHANGELOG.md](CHANGELOG.md), and update the guide and `documentation/` page your change affects.
5. Open a pull request.

[CLAUDE.md](CLAUDE.md) has the house rules for code and writing. They apply to people and AI assistants alike. You may use an AI assistant. You are still responsible for what you send.

By contributing, you agree that your work is shared under the [MIT licence](LICENSE).

## Be kind

[Our code of conduct](CODE_OF_CONDUCT.md) is short.
