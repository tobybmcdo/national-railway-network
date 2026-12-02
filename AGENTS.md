# Project instructions

- Build the game as a standalone desktop application that runs locally without requiring a web browser.
- Update the user-testing package only after a commit has been pushed to GitHub, and build it from that commit. Keep the existing package unchanged for local commits and uncommitted changes.
- An explicit user request for a UI change authorizes that change. Ask for permission before making UI design changes outside the requested scope.
- Use two consistent corner radius values across the UI: one shared by all buttons and one shared by all tool windows.
- Unless otherwise specified, buttons should have no outline in their default state and show subtle visual emphasis on hover.
- Verify each change with the smallest relevant test or smoke check. Run broader suites only when the change affects shared behavior or targeted checks leave a meaningful risk unverified. Keep test output concise.
- Group related tweaks into one focused change and share a verification check where it covers all of them.
- Read the files relevant to the request, keep tool output short, and summarize routine changes and verification in two sentences when practical.
- Always make buttons and dropdowns functional. If a control has no specified purpose yet, make it easy to add behavior later and ask the user what it should do.
- Use the shared `switchToggle` switch for on/off controls for Advanced features.
- Use TypeScript and JavaScript as the primary languages for this project. Ask questions when clarification is necessary.
- Once the in-game tutorial is implemented, update it to reflect the current game whenever you prepare a commit to push to GitHub. Include any needed tutorial changes in that commit.
