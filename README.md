# GymScan for Hevy

Photograph a gym machine, check the match, and add the right exercise to your Hevy routine.

GymScan is an independent add-on, entered in Hevy Labs. Hevy does not make, sponsor or endorse it.

## The problem

You sit down at a machine with a name like "Super High Row" and have no idea what Hevy calls it. You scroll through the library, guess, and end up logging the same machine under different names.

## How it works

1. **Photo.** The AI model reads the machine's label if there is one, and otherwise goes by its shape. It can only answer with exercises from the built-in Hevy library, and it says how sure it is and why.
   **Or scan its QR code.** Many machines already carry one from the manufacturer. GymScan opens the link, usually a technique video, and works out the machine from the page. Panatta product codes are recognised directly, and when a code only opens a general page, GymScan reads the name on the placard instead.
2. **Check.** You see the match, other likely exercises and setup tips. If it's wrong, pick another or search by name.
3. **Add.** Choose a routine, sets, reps and rest. The machine's real name is pinned as a note, so you recognise it next time.

**Build a full routine.** Walk around the gym and scan one machine after another. Put them in order, set sets, reps and rest, and save them to Hevy as one routine. Free-weight and bodyweight exercises can be added by name.

## Built to be safe with your routines

Hevy replaces a whole routine on every update, so GymScan:

- reads the latest version just before writing, and keeps every set, note and superset
- reads it again afterwards and tells you if anything else changed
- offers Undo, which refuses to run if the routine has been edited since
- never changes anything until you press the button

## Permissions and data

- One scope: `modify-routine`. Workouts and body measurements stay out of reach.
- The AI provider (Anthropic) receives only the photo, plus the QR link with its page title and description if there is one. It gets no Hevy data.
- QR links are opened with limits: public addresses only, few redirects, little time and data.
- There is no database. Tokens live in an encrypted, HttpOnly cookie.
- The client secret stays on the server, and `state` is checked on every login.

See `public/privacy.html` for the full notice.

## Try it without any keys

Needs Node 22 or later. There is nothing to install.

```
npm run demo
```

Open http://localhost:3000. It uses a pretend Hevy account, and every photo gets the same example answer.

## Run it for real

1. In the [Hevy developer portal](https://developers.hevy.com/apps), create an OAuth app with the scope `modify-routine` and these redirect URIs:
   - `https://YOUR-PROJECT.vercel.app/api/callback`
   - `http://localhost:3000/api/callback`
2. Copy `.env.example` to `.env` and fill it in.
3. Run `npm run dev`.

To deploy, import the repository in Vercel with the "Other" preset, no build command, and add the same variables under Environment Variables.

## Tests

```
npm test
```

They cover login, token refresh, adding, undo, new routines, privacy of the AI request and refused input.

## Structure

- `api/` server endpoints
- `lib/` Hevy client, session, routine editing, photo identification
- `public/` the app
- `test/` tests and the pretend Hevy server

Includes [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (MIT, built on ZXing-C++, Apache 2.0) and the Barlow typeface (SIL Open Font License).
